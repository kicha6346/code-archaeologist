import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { countLines } from "./scanner.js";
import type {
  AnalysisResult,
  CodeEvidence,
  Confidence,
  DependencyGraph,
  FileNode,
  Finding,
  FindingImpactSummary,
  FindingKind,
  FindingRelation,
  NonEmptyEvidence
} from "./types.js";

export interface CreateFindingInput {
  id: string;
  kind: FindingKind;
  claim: string;
  confidence: Confidence;
  confidenceReason: string;
  evidence: NonEmptyEvidence;
  relations?: FindingRelation[];
  history?: Finding["history"];
  impact?: FindingImpactSummary | null;
}

/**
 * Guarded factory for all Findings. Makes it impossible at both compile time
 * and runtime to construct a Finding without valid, non-empty evidence and a
 * single confidence label ('confirmed' or 'possible').
 */
export function createFinding(input: CreateFindingInput): Finding {
  if (!input.id || input.id.trim().length === 0) {
    throw new Error("Finding requires a non-empty id");
  }
  if (!input.claim || input.claim.trim().length === 0) {
    throw new Error(`Finding ${input.id} requires a non-empty claim`);
  }
  if (input.confidence !== "confirmed" && input.confidence !== "possible") {
    throw new Error(
      `Finding ${input.id} must have a single confidence ('confirmed' or 'possible')`
    );
  }
  if (!input.confidenceReason || input.confidenceReason.trim().length === 0) {
    throw new Error(
      `Finding ${input.id} requires a non-empty confidenceReason`
    );
  }
  if (!Array.isArray(input.evidence) || input.evidence.length === 0) {
    throw new Error(
      `Finding ${input.id} must include at least one Evidence item`
    );
  }

  for (const ev of input.evidence) {
    if (ev.source === "code") {
      if (!ev.file || ev.file.trim().length === 0) {
        throw new Error(`Finding ${input.id} has code evidence with empty file`);
      }
      if (!Number.isInteger(ev.startLine) || ev.startLine < 1) {
        throw new Error(
          `Finding ${input.id} has code evidence with invalid startLine (${ev.startLine})`
        );
      }
      if (!Number.isInteger(ev.endLine) || ev.endLine < ev.startLine) {
        throw new Error(
          `Finding ${input.id} has code evidence with invalid endLine (${ev.endLine} < ${ev.startLine})`
        );
      }
      if (typeof ev.snippet !== "string" || ev.snippet.trim().length === 0) {
        throw new Error(
          `Finding ${input.id} has code evidence for ${ev.file}:${ev.startLine} with empty snippet`
        );
      }
    } else if (ev.source === "git") {
      if (typeof ev.summary !== "string" || ev.summary.trim().length === 0) {
        throw new Error(
          `Finding ${input.id} has git evidence with empty summary`
        );
      }
      if (!Array.isArray(ev.commits) || ev.commits.length === 0) {
        throw new Error(
          `Finding ${input.id} has git evidence without any commit hashes`
        );
      }
    } else if (ev.source === "metric") {
      if (
        !ev.name ||
        !Number.isFinite(ev.value) ||
        !Number.isFinite(ev.threshold)
      ) {
        throw new Error(`Finding ${input.id} has invalid metric evidence`);
      }
    } else {
      throw new Error(`Finding ${input.id} has unknown evidence source`);
    }
  }

  return {
    id: input.id,
    kind: input.kind,
    claim: input.claim,
    confidence: input.confidence,
    confidenceReason: input.confidenceReason,
    evidence: input.evidence,
    relations: input.relations ?? [],
    history: input.history ?? null,
    impact: input.impact ?? null
  };
}

export interface InvariantCheckResult {
  valid: boolean;
  errors: string[];
  checkedFindings: number;
  checkedCodeEvidences: number;
  checkedGitCommits: number;
}

/**
 * Verifies the evidence invariants across an AnalysisResult:
 * 1. Every finding has at least one Evidence entry and a single valid confidence.
 * 2. Every CodeEvidence file exists on disk under repoRoot and 1 <= startLine <= endLine <= lineCount.
 * 3. When gitAvailable is true, every commit hash in GitEvidence exists in the repo.
 */
export function verifyAnalysisInvariants(
  result: AnalysisResult,
  repoRoot: string = result.repoPath
): InvariantCheckResult {
  const errors: string[] = [];
  const lineCountCache = new Map<string, number>();
  const verifiedCommits = new Set<string>();
  const failedCommits = new Set<string>();
  let checkedCodeEvidences = 0;
  let checkedGitCommits = 0;

  function getFileLineCount(relFile: string): number | null {
    const cached = lineCountCache.get(relFile);
    if (cached !== undefined) {
      return cached;
    }
    const abs = resolve(repoRoot, relFile);
    if (!existsSync(abs)) {
      return null;
    }
    try {
      const stat = statSync(abs);
      if (!stat.isFile()) {
        return null;
      }
      const lines = countLines(readFileSync(abs, "utf8"));
      lineCountCache.set(relFile, lines);
      return lines;
    } catch {
      return null;
    }
  }

  function verifyCommitHash(hash: string): boolean {
    if (verifiedCommits.has(hash)) {
      return true;
    }
    if (failedCommits.has(hash)) {
      return false;
    }
    if (!/^[0-9a-f]{7,40}$/i.test(hash)) {
      failedCommits.add(hash);
      return false;
    }
    try {
      execFileSync(
        "git",
        ["-C", repoRoot, "cat-file", "-e", `${hash}^{commit}`],
        {
          stdio: ["ignore", "ignore", "ignore"]
        }
      );
      verifiedCommits.add(hash);
      return true;
    } catch {
      failedCommits.add(hash);
      return false;
    }
  }

  for (const finding of result.findings) {
    if (!Array.isArray(finding.evidence) || finding.evidence.length === 0) {
      errors.push(`Finding ${finding.id} has no evidence`);
      continue;
    }
    if (
      finding.confidence !== "confirmed" &&
      finding.confidence !== "possible"
    ) {
      errors.push(
        `Finding ${finding.id} has invalid confidence: ${String(finding.confidence)}`
      );
    }
    for (const ev of finding.evidence) {
      if (ev.source === "code") {
        checkedCodeEvidences += 1;
        const maxLines = getFileLineCount(ev.file);
        if (maxLines === null) {
          errors.push(
            `Finding ${finding.id} cites missing file ${ev.file}:${ev.startLine}-${ev.endLine}`
          );
        } else if (
          ev.startLine < 1 ||
          ev.endLine < ev.startLine ||
          ev.endLine > maxLines
        ) {
          errors.push(
            `Finding ${finding.id} cites out-of-range lines ${ev.file}:${ev.startLine}-${ev.endLine} (file has ${maxLines} lines)`
          );
        }
      } else if (ev.source === "git") {
        if (ev.commits.length === 0) {
          errors.push(
            `Finding ${finding.id} has git evidence with zero commit hashes`
          );
        }
        if (result.gitAvailable) {
          for (const hash of ev.commits) {
            checkedGitCommits += 1;
            if (!verifyCommitHash(hash)) {
              errors.push(
                `Finding ${finding.id} cites non-existent git commit ${hash}`
              );
            }
          }
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    checkedFindings: result.findings.length,
    checkedCodeEvidences,
    checkedGitCommits
  };
}

export function readCodeEvidenceSnippet(
  repoPath: string,
  file: FileNode,
  symbols: readonly DependencyGraph["symbols"][number][]
): { evidence: CodeEvidence; detailText: string } {
  const absPath = resolve(repoPath, file.path);
  const rawLines = existsSync(absPath)
    ? readFileSync(absPath, "utf8")
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .split("\n")
    : [];

  const fileSyms = symbols.filter(
    (s) => s.file === file.path && (s.kind === "function" || s.kind === "method")
  );
  const fallbackSyms =
    fileSyms.length > 0
      ? fileSyms
      : symbols.filter((s) => s.file === file.path);
  const mostComplexSym = [...fallbackSyms].sort(
    (a, b) =>
      b.complexity - a.complexity ||
      b.endLine - b.startLine - (a.endLine - a.startLine) ||
      a.startLine - b.startLine
  )[0];

  const startLine = mostComplexSym ? mostComplexSym.startLine : 1;
  const endLine = mostComplexSym
    ? Math.min(file.lineCount, Math.max(startLine, mostComplexSym.endLine))
    : Math.max(1, file.lineCount);

  const snippetEnd = Math.min(endLine, startLine + 11);
  const snippet =
    rawLines.length > 0
      ? rawLines.slice(startLine - 1, snippetEnd).join("\n").trimEnd() ||
        file.path
      : file.path;

  const detailText = mostComplexSym
    ? `most complex function: ${mostComplexSym.name}, lines ${startLine}-${endLine}, fnComplexity=${mostComplexSym.complexity}`
    : `top-level module code, lines ${startLine}-${endLine}`;

  return {
    evidence: {
      source: "code",
      file: file.path,
      startLine,
      endLine,
      snippet
    },
    detailText
  };
}
