import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, posix } from "node:path";
import { compareStringsDeterministic, toPosixPath } from "./scanner.js";
import type {
  AnalysisWarning,
  CoChangePair,
  FileGitStats,
  FileNode,
  GitMineResult
} from "./types.js";

export const BULK_COMMIT_FILE_THRESHOLD = 20;

export const GIT_MERGE_POLICY_NOTE =
  "Single-pass git log (--numstat -M --no-merges --use-mailmap); merge commits are excluded so multi-branch merges do not inflate churn or co-change pairs; commits touching >20 graph files are excluded from co-change pairing.";

const MAX_RECENT_COMMITS_PER_ENTITY = 20;

export interface GitMinerOptions {
  bulkCommitThreshold?: number;
}

function runGit(repoRoot: string, args: string[]): string {
  return execFileSync("git", ["-C", repoRoot, ...args], {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function cleanPosixSegmentJoin(parts: string[]): string {
  return parts
    .join("/")
    .replace(/\/+/g, "/")
    .replace(/^\//, "")
    .replace(/\/$/, "");
}

/**
 * Parses `git log --numstat -M` path specs, handling both:
 *   `old/path.ts => new/path.ts`
 *   `prefix/{oldPart => newPart}/suffix`
 */
export function parseRenameNumstatPath(
  rawPath: string
): { oldPath: string; newPath: string } | null {
  const arrowIdx = rawPath.indexOf(" => ");
  if (arrowIdx === -1) {
    return null;
  }

  const openBrace = rawPath.indexOf("{");
  const closeBrace = rawPath.lastIndexOf("}");
  if (openBrace !== -1 && closeBrace > openBrace) {
    const before = rawPath.slice(0, openBrace);
    const inside = rawPath.slice(openBrace + 1, closeBrace);
    const after = rawPath.slice(closeBrace + 1);
    const innerArrow = inside.indexOf(" => ");
    if (innerArrow !== -1) {
      const oldPart = inside.slice(0, innerArrow);
      const newPart = inside.slice(innerArrow + 4);
      return {
        oldPath: toPosixPath(cleanPosixSegmentJoin([before, oldPart, after])),
        newPath: toPosixPath(cleanPosixSegmentJoin([before, newPart, after]))
      };
    }
  }

  const oldPath = toPosixPath(rawPath.slice(0, arrowIdx).trim());
  const newPath = toPosixPath(rawPath.slice(arrowIdx + 4).trim());
  return { oldPath, newPath };
}

export function computeFolderDistance(fileA: string, fileB: string): number {
  const dirAStr = posix.dirname(fileA);
  const dirBStr = posix.dirname(fileB);
  const dirA = dirAStr === "." ? [] : dirAStr.split("/");
  const dirB = dirBStr === "." ? [] : dirBStr.split("/");

  let common = 0;
  while (common < dirA.length && common < dirB.length && dirA[common] === dirB[common]) {
    common += 1;
  }
  return dirA.length - common + (dirB.length - common);
}

/**
 * Returns true when two files are parallel implementations with the same
 * basename in sibling subdirectories (e.g., `router/linear/router.ts` and
 * `router/pattern/router.ts`, or `middleware/a/index.ts` and `middleware/b/index.ts`).
 */
export function isSiblingParallelPair(fileA: string, fileB: string): boolean {
  if (posix.basename(fileA) !== posix.basename(fileB)) {
    return false;
  }
  const dirAStr = posix.dirname(fileA);
  const dirBStr = posix.dirname(fileB);
  const dirA = dirAStr === "." ? [] : dirAStr.split("/");
  const dirB = dirBStr === "." ? [] : dirBStr.split("/");
  if (dirA.length !== dirB.length || dirA.length < 2) {
    return false;
  }
  let diffs = 0;
  for (let i = 0; i < dirA.length; i += 1) {
    if (dirA[i] !== dirB[i]) {
      diffs += 1;
    }
  }
  return diffs === 1;
}

interface MutableFileStats {
  commitCount: number;
  authors: Set<string>;
  lastChangedAt: string | null;
  linesAdded: number;
  linesDeleted: number;
  recentCommits: string[];
}

/**
 * Mines Git history in a single `git log --numstat` pass using execFileSync
 * (no shell), respecting `.mailmap`, tracking renames into current graph files,
 * excluding merge commits, and skipping bulk commits from co-change pairing.
 */
export function mineGitHistory(
  repoRoot: string,
  graphFiles: readonly FileNode[],
  options: GitMinerOptions = {}
): GitMineResult {
  const started = performance.now();
  const bulkCommitThreshold =
    options.bulkCommitThreshold ?? BULK_COMMIT_FILE_THRESHOLD;
  const warnings: AnalysisWarning[] = [];

  const emptyResult = (isShallow = false): GitMineResult => ({
    gitAvailable: false,
    isShallow,
    mergePolicyNote: GIT_MERGE_POLICY_NOTE,
    bulkCommitThreshold,
    skippedBulkCommitsCount: 0,
    gitStats: {},
    coChanges: [],
    warnings,
    elapsedMs: Math.round(performance.now() - started)
  });

  if (!existsSync(join(repoRoot, ".git"))) {
    // Also check git rev-parse in case repoRoot is a subdirectory of a git repo.
    try {
      const inside = runGit(repoRoot, ["rev-parse", "--is-inside-work-tree"]).trim();
      if (inside !== "true") {
        warnings.push({
          code: "GIT_UNAVAILABLE",
          message: "No .git repository found; skipping commit history, churn, and co-change analysis."
        });
        return emptyResult();
      }
    } catch {
      warnings.push({
        code: "GIT_UNAVAILABLE",
        message: "Git history unavailable (not a git repository); skipping commit history, churn, and co-change analysis."
      });
      return emptyResult();
    }
  } else {
    try {
      const inside = runGit(repoRoot, ["rev-parse", "--is-inside-work-tree"]).trim();
      if (inside !== "true") {
        warnings.push({
          code: "GIT_UNAVAILABLE",
          message: "Target is not inside a git work tree; skipping Git history."
        });
        return emptyResult();
      }
    } catch {
      warnings.push({
        code: "GIT_UNAVAILABLE",
        message: "Failed to run git on repository; skipping Git history."
      });
      return emptyResult();
    }
  }

  let isShallow = false;
  try {
    isShallow =
      runGit(repoRoot, ["rev-parse", "--is-shallow-repository"]).trim() === "true";
    if (isShallow) {
      warnings.push({
        code: "GIT_SHALLOW_HISTORY",
        message:
          "Repository is a shallow Git clone; commit counts, churn, and co-change pairs reflect only the fetched history."
      });
    }
  } catch {
    // Older git versions or bare states: ignore shallow probe failure
  }

  let rawLog = "";
  try {
    rawLog = runGit(repoRoot, [
      "-c",
      "core.quotepath=false",
      "-c",
      "i18n.logOutputEncoding=utf-8",
      "log",
      "--numstat",
      "-M",
      "--no-merges",
      "--use-mailmap",
      "--format=@@@%H%x09%aN%x09%aE%x09%aI"
    ]);
  } catch (error) {
    // Empty repository with zero commits fails `git log` with exit 128.
    const msg = error instanceof Error ? error.message : String(error);
    warnings.push({
      code: "GIT_LOG_EMPTY_OR_FAILED",
      message: `Git log returned no history: ${msg.split("\n")[0] ?? msg}`
    });
    return {
      gitAvailable: true,
      isShallow,
      mergePolicyNote: GIT_MERGE_POLICY_NOTE,
      bulkCommitThreshold,
      skippedBulkCommitsCount: 0,
      gitStats: {},
      coChanges: [],
      warnings,
      elapsedMs: Math.round(performance.now() - started)
    };
  }

  const graphFileSet = new Set<string>(graphFiles.map((f) => f.path));
  const roleByPath = new Map<string, FileNode["role"]>(
    graphFiles.map((f) => [f.path, f.role])
  );
  const aliasToCurrent = new Map<string, string>();
  const statsByFile = new Map<string, MutableFileStats>();
  for (const file of graphFiles) {
    statsByFile.set(file.path, {
      commitCount: 0,
      authors: new Set<string>(),
      lastChangedAt: null,
      linesAdded: 0,
      linesDeleted: 0,
      recentCommits: []
    });
  }

  const pairCounts = new Map<
    string,
    { fileA: string; fileB: string; sharedCommits: number; hashes: string[] }
  >();
  let skippedBulkCommitsCount = 0;

  // Author equivalence tracking (Union-Find over normalized email + normalized name)
  const rawAuthorRecords: Array<{
    file: string;
    rawName: string;
    normName: string;
    normEmail: string;
  }> = [];
  const nameToFirstKey = new Map<string, number>();
  const emailToFirstKey = new Map<string, number>();
  const authorKeyDisplayCounts = new Map<string, Map<string, number>>();
  const ufParent: number[] = [];

  const findRoot = (x: number): number => {
    let cur = x;
    while (ufParent[cur] !== cur) {
      ufParent[cur] = ufParent[ufParent[cur]!]!;
      cur = ufParent[cur]!;
    }
    return cur;
  };
  const unionNodes = (a: number, b: number): void => {
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra !== rb) {
      ufParent[rb] = ra;
    }
  };
  const normalizeAuthorName = (raw: string): string =>
    raw
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLowerCase();

  let currentHash = "";
  let currentAuthor = "";
  let currentEmail = "";
  let currentDate = "";
  let currentCommitFiles = new Set<string>();

  function flushCommitForCoChange(): void {
    if (!currentHash || currentCommitFiles.size === 0) {
      return;
    }
    if (currentCommitFiles.size > bulkCommitThreshold) {
      skippedBulkCommitsCount += 1;
      return;
    }
    const sourceFilesInCommit = [...currentCommitFiles]
      .filter((f) => roleByPath.get(f) === "source")
      .sort(compareStringsDeterministic);

    if (sourceFilesInCommit.length < 2) {
      return;
    }

    for (let i = 0; i < sourceFilesInCommit.length; i += 1) {
      for (let j = i + 1; j < sourceFilesInCommit.length; j += 1) {
        const fileA = sourceFilesInCommit[i]!;
        const fileB = sourceFilesInCommit[j]!;
        const key = `${fileA}|${fileB}`;
        let entry = pairCounts.get(key);
        if (!entry) {
          entry = { fileA, fileB, sharedCommits: 0, hashes: [] };
          pairCounts.set(key, entry);
        }
        entry.sharedCommits += 1;
        if (entry.hashes.length < MAX_RECENT_COMMITS_PER_ENTITY) {
          entry.hashes.push(currentHash);
        }
      }
    }
  }

  const lines = rawLog.split(/\r?\n/);
  for (const line of lines) {
    if (line.startsWith("@@@")) {
      flushCommitForCoChange();
      currentCommitFiles = new Set<string>();
      const parts = line.slice(3).split("\t");
      currentHash = parts[0] ?? "";
      currentAuthor = (parts[1] ?? "unknown").trim() || "unknown";
      currentEmail = (parts[2] ?? "").trim().toLowerCase();
      currentDate = parts[3] ?? "";
      continue;
    }

    if (!line || !currentHash) {
      continue;
    }

    const firstTab = line.indexOf("\t");
    if (firstTab === -1) {
      continue;
    }
    const secondTab = line.indexOf("\t", firstTab + 1);
    if (secondTab === -1) {
      continue;
    }

    const addedRaw = line.slice(0, firstTab);
    const deletedRaw = line.slice(firstTab + 1, secondTab);
    const rawFilePart = toPosixPath(line.slice(secondTab + 1).trim());

    const added = addedRaw === "-" ? 0 : Number.parseInt(addedRaw, 10) || 0;
    const deleted = deletedRaw === "-" ? 0 : Number.parseInt(deletedRaw, 10) || 0;

    let resolvedPath: string | null = null;
    const rename = parseRenameNumstatPath(rawFilePart);
    if (rename) {
      const targetCurrent =
        aliasToCurrent.get(rename.newPath) ??
        (graphFileSet.has(rename.newPath) ? rename.newPath : null);
      if (targetCurrent) {
        aliasToCurrent.set(rename.oldPath, targetCurrent);
        resolvedPath = targetCurrent;
      }
    } else {
      resolvedPath =
        aliasToCurrent.get(rawFilePart) ??
        (graphFileSet.has(rawFilePart) ? rawFilePart : null);
    }

    if (!resolvedPath) {
      continue;
    }

    const stat = statsByFile.get(resolvedPath);
    if (!stat) {
      continue;
    }

    if (!currentCommitFiles.has(resolvedPath)) {
      currentCommitFiles.add(resolvedPath);
      stat.commitCount += 1;
      const normName = normalizeAuthorName(currentAuthor);
      const normEmail = currentEmail;
      const nodeIdx = ufParent.length;
      ufParent.push(nodeIdx);
      if (normName.length > 0) {
        const existingNameIdx = nameToFirstKey.get(normName);
        if (existingNameIdx !== undefined) {
          unionNodes(existingNameIdx, nodeIdx);
        } else {
          nameToFirstKey.set(normName, nodeIdx);
        }
      }
      if (normEmail.length > 0) {
        const existingEmailIdx = emailToFirstKey.get(normEmail);
        if (existingEmailIdx !== undefined) {
          unionNodes(existingEmailIdx, nodeIdx);
        } else {
          emailToFirstKey.set(normEmail, nodeIdx);
        }
      }
      const identityKey = `${normName}|${normEmail}`;
      let counts = authorKeyDisplayCounts.get(identityKey);
      if (!counts) {
        counts = new Map<string, number>();
        authorKeyDisplayCounts.set(identityKey, counts);
      }
      counts.set(currentAuthor, (counts.get(currentAuthor) ?? 0) + 1);
      rawAuthorRecords.push({
        file: resolvedPath,
        rawName: currentAuthor,
        normName,
        normEmail
      });
      if (stat.lastChangedAt === null && currentDate) {
        stat.lastChangedAt = currentDate;
      }
      if (stat.recentCommits.length < MAX_RECENT_COMMITS_PER_ENTITY) {
        stat.recentCommits.push(currentHash);
      }
    }
    stat.linesAdded += added;
    stat.linesDeleted += deleted;
  }

  flushCommitForCoChange();

  // Resolve canonical author display name per merged Union-Find component
  const componentDisplayCounts = new Map<number, Map<string, number>>();
  for (let idx = 0; idx < rawAuthorRecords.length; idx += 1) {
    const rec = rawAuthorRecords[idx]!;
    const root = findRoot(idx);
    let counts = componentDisplayCounts.get(root);
    if (!counts) {
      counts = new Map<string, number>();
      componentDisplayCounts.set(root, counts);
    }
    counts.set(rec.rawName, (counts.get(rec.rawName) ?? 0) + 1);
  }
  const canonicalByRoot = new Map<number, string>();
  for (const [root, counts] of componentDisplayCounts.entries()) {
    const best = [...counts.entries()].sort(
      (a, b) => b[1] - a[1] || compareStringsDeterministic(a[0], b[0])
    )[0];
    canonicalByRoot.set(root, best ? best[0] : "unknown");
  }
  for (let idx = 0; idx < rawAuthorRecords.length; idx += 1) {
    const rec = rawAuthorRecords[idx]!;
    const stat = statsByFile.get(rec.file);
    const canonical = canonicalByRoot.get(findRoot(idx));
    if (stat && canonical) {
      stat.authors.add(canonical);
    }
  }

  const gitStats: Record<string, FileGitStats> = {};
  for (const file of graphFiles) {
    const s = statsByFile.get(file.path)!;
    gitStats[file.path] = {
      file: file.path,
      commitCount: s.commitCount,
      authors: [...s.authors].sort(compareStringsDeterministic),
      lastChangedAt: s.lastChangedAt,
      linesAdded: s.linesAdded,
      linesDeleted: s.linesDeleted,
      churn: s.linesAdded + s.linesDeleted,
      recentCommits: s.recentCommits
    };
  }

  const coChanges: CoChangePair[] = [];
  for (const pair of pairCounts.values()) {
    const totalCommitsA = statsByFile.get(pair.fileA)?.commitCount ?? 0;
    const totalCommitsB = statsByFile.get(pair.fileB)?.commitCount ?? 0;
    const union = totalCommitsA + totalCommitsB - pair.sharedCommits;
    const jaccard =
      union > 0 ? Math.round((pair.sharedCommits / union) * 10000) / 10000 : 0;

    coChanges.push({
      fileA: pair.fileA,
      fileB: pair.fileB,
      sharedCommits: pair.sharedCommits,
      totalCommitsA,
      totalCommitsB,
      jaccard,
      folderDistance: computeFolderDistance(pair.fileA, pair.fileB),
      siblingPattern: isSiblingParallelPair(pair.fileA, pair.fileB),
      sharedCommitHashes: pair.hashes
    });
  }

  coChanges.sort(
    (a, b) =>
      b.sharedCommits - a.sharedCommits ||
      b.jaccard - a.jaccard ||
      compareStringsDeterministic(a.fileA, b.fileA) ||
      compareStringsDeterministic(a.fileB, b.fileB)
  );

  return {
    gitAvailable: true,
    isShallow,
    mergePolicyNote: GIT_MERGE_POLICY_NOTE,
    bulkCommitThreshold,
    skippedBulkCommitsCount,
    gitStats,
    coChanges,
    warnings,
    elapsedMs: Math.round(performance.now() - started)
  };
}
