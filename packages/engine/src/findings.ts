import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { compareStringsDeterministic, countLines } from "./scanner.js";
import type {
  AnalysisResult,
  CodeEvidence,
  Confidence,
  CycleRecord,
  DependencyGraph,
  Evidence,
  FileExportRecord,
  FileNode,
  Finding,
  FindingImpactSummary,
  FindingKind,
  FindingRelation,
  NonEmptyEvidence
} from "./types.js";

export const COMPLEXITY_THRESHOLD = 20;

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
 * and runtime to construct a Finding without valid, non-empty evidence.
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
    throw new Error(`Finding ${input.id} requires a non-empty confidenceReason`);
  }
  if (!Array.isArray(input.evidence) || input.evidence.length === 0) {
    throw new Error(`Finding ${input.id} must include at least one Evidence item`);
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
        throw new Error(`Finding ${input.id} has git evidence with empty summary`);
      }
      if (!Array.isArray(ev.commits)) {
        throw new Error(`Finding ${input.id} has git evidence without commits array`);
      }
    } else if (ev.source === "metric") {
      if (!ev.name || !Number.isFinite(ev.value) || !Number.isFinite(ev.threshold)) {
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
}

/**
 * Verifies the two non-negotiable evidence invariants across an AnalysisResult:
 * 1. Every finding has at least one Evidence entry (and single confidence).
 * 2. Every CodeEvidence file exists on disk under repoRoot and 1 <= startLine <= endLine <= lineCount.
 */
export function verifyAnalysisInvariants(
  result: AnalysisResult,
  repoRoot: string = result.repoPath
): InvariantCheckResult {
  const errors: string[] = [];
  const lineCountCache = new Map<string, number>();
  let checkedCodeEvidences = 0;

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

  for (const finding of result.findings) {
    if (!Array.isArray(finding.evidence) || finding.evidence.length === 0) {
      errors.push(`Finding ${finding.id} has no evidence`);
      continue;
    }
    if (finding.confidence !== "confirmed" && finding.confidence !== "possible") {
      errors.push(`Finding ${finding.id} has invalid confidence: ${String(finding.confidence)}`);
    }
    for (const ev of finding.evidence) {
      if (ev.source === "code") {
        checkedCodeEvidences += 1;
        const maxLines = getFileLineCount(ev.file);
        if (maxLines === null) {
          errors.push(
            `Finding ${finding.id} cites missing file ${ev.file}:${ev.startLine}-${ev.endLine}`
          );
        } else if (ev.startLine < 1 || ev.endLine < ev.startLine || ev.endLine > maxLines) {
          errors.push(
            `Finding ${finding.id} cites out-of-range lines ${ev.file}:${ev.startLine}-${ev.endLine} (file has ${maxLines} lines)`
          );
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    checkedFindings: result.findings.length,
    checkedCodeEvidences
  };
}

function buildCycleFindings(cycles: readonly CycleRecord[]): {
  findings: Finding[];
  runtimeCycleSccs: number;
  typeOnlyCycleSccs: number;
} {
  // Group cycles by (cycleKind, sccId), picking the shortest representative cycle per SCC.
  const groups = new Map<string, CycleRecord[]>();
  for (const cycle of cycles) {
    const list = groups.get(cycle.sccId) ?? [];
    list.push(cycle);
    groups.set(cycle.sccId, list);
  }

  const findings: Finding[] = [];
  let runtimeCycleSccs = 0;
  let typeOnlyCycleSccs = 0;

  const sortedSccIds = [...groups.keys()].sort(compareStringsDeterministic);
  for (const sccId of sortedSccIds) {
    const groupCycles = groups.get(sccId)!;
    const sorted = [...groupCycles].sort(
      (a, b) =>
        a.files.length - b.files.length ||
        compareStringsDeterministic(a.files.join("->"), b.files.join("->"))
    );
    const rep = sorted[0];
    if (!rep || rep.edgeEvidence.length === 0) {
      continue;
    }

    const isRuntime = rep.cycleKind === "runtime";
    if (isRuntime) {
      runtimeCycleSccs += 1;
    } else {
      typeOnlyCycleSccs += 1;
    }

    const relations: FindingRelation[] = [];
    for (let i = 0; i < rep.files.length - 1; i += 1) {
      relations.push({
        fromFile: rep.files[i]!,
        toFile: rep.files[i + 1]!,
        kind: "imports"
      });
    }

    const evidence: NonEmptyEvidence = [
      rep.edgeEvidence[0]!,
      ...rep.edgeEvidence.slice(1)
    ];

    const chain = rep.files.join(" -> ");
    const fileCount = rep.sccFiles.length;
    const cycleCount = groupCycles.length;

    const claim = isRuntime
      ? `Runtime circular dependency across ${fileCount} source ${
          fileCount === 1 ? "file" : "files"
        } (${cycleCount} ${cycleCount === 1 ? "cycle" : "cycles"} in SCC): ${chain}`
      : `Type-only circular import across ${fileCount} source ${
          fileCount === 1 ? "file" : "files"
        } (${cycleCount} ${cycleCount === 1 ? "cycle" : "cycles"} in SCC, [type-only]): ${chain}`;

    const confidenceReason = isRuntime
      ? "Confirmed by static import resolution: every hop in this cycle uses a runtime import or require()."
      : "Confirmed static type-import cycle: at least one hop uses import type / export type, so TypeScript erases it at compile time with no runtime require/ESM cycle.";

    findings.push(
      createFinding({
        id: `cycle:${sccId}`,
        kind: "circular-dependency",
        claim,
        confidence: "confirmed",
        confidenceReason,
        evidence,
        relations
      })
    );
  }

  return { findings, runtimeCycleSccs, typeOnlyCycleSccs };
}

function buildUnusedExportFindings(graph: DependencyGraph): {
  findings: Finding[];
  excludedPackageEntryExportsCount: number;
} {
  const fileByPath = new Map<string, FileNode>(graph.files.map((f) => [f.path, f]));

  // 1. Compute export-level reachability from package.json main/module/exports/bin.
  const reachableAll = new Set<string>(graph.packageEntryPoints);
  const reachableSpecific = new Map<string, Set<string>>();
  const exportsByFile = new Map<string, FileExportRecord[]>();

  for (const exp of graph.exports) {
    const list = exportsByFile.get(exp.file) ?? [];
    list.push(exp);
    exportsByFile.set(exp.file, list);
  }

  const workQueue: Array<{ file: string; name: string }> = graph.packageEntryPoints.map(
    (file) => ({ file, name: "*" })
  );
  const visitedWork = new Set<string>(workQueue.map((w) => `${w.file}#${w.name}`));

  function enqueue(file: string, name: string): void {
    if (reachableAll.has(file)) {
      return;
    }
    const key = `${file}#${name}`;
    if (visitedWork.has(key)) {
      return;
    }
    visitedWork.add(key);
    if (name === "*") {
      reachableAll.add(file);
    } else {
      const set = reachableSpecific.get(file) ?? new Set<string>();
      set.add(name);
      reachableSpecific.set(file, set);
    }
    workQueue.push({ file, name });
  }

  while (workQueue.length > 0) {
    const item = workQueue.shift()!;
    for (const exp of exportsByFile.get(item.file) ?? []) {
      if (!exp.resolvedTargetFile) {
        continue;
      }
      if (exp.style === "esm-reexport-all" || exp.style === "cjs-reexport") {
        if (item.name === "*") {
          enqueue(exp.resolvedTargetFile, "*");
        }
      } else if (exp.style === "esm-reexport") {
        if (item.name === "*" || item.name === exp.name) {
          // Match original exported symbol in target file when re-exported.
          enqueue(exp.resolvedTargetFile, exp.name);
        }
      }
    }
  }

  function isReachableFromPackageEntry(file: string, exportName: string): boolean {
    if (reachableAll.has(file)) {
      return true;
    }
    return reachableSpecific.get(file)?.has(exportName) ?? false;
  }

  // 2. Index internal import references per target file.
  const refsByTarget = new Map<string, typeof graph.importReferences>();
  for (const ref of graph.importReferences) {
    const list = refsByTarget.get(ref.toFile) ?? [];
    list.push(ref);
    refsByTarget.set(ref.toFile, list);
  }

  function isExportReferencedInternally(exp: FileExportRecord): boolean {
    const refs = refsByTarget.get(exp.file) ?? [];
    for (const ref of refs) {
      if (ref.importedNames.includes(exp.name)) {
        return true;
      }
      if (ref.accessedProperties.includes(exp.name)) {
        return true;
      }
      if (exp.style === "cjs-module-exports" || exp.style === "esm-default") {
        if (
          ref.importedNames.includes("default") ||
          ref.importedNames.includes("*") ||
          ref.isNamespaceLike
        ) {
          return true;
        }
      }
      if (
        (ref.isNamespaceLike || ref.importedNames.includes("*")) &&
        ref.accessedProperties.length === 0
      ) {
        // Opaque namespace/CJS object import (`const proto = require('./application')` or `export *`)
        return true;
      }
    }
    return false;
  }

  const findings: Finding[] = [];
  const seenExportKeys = new Set<string>();
  let excludedPackageEntryExportsCount = 0;

  for (const exp of graph.exports) {
    const fileNode = fileByPath.get(exp.file);
    if (!fileNode || fileNode.role !== "source") {
      continue;
    }
    // Wildcard forwarding directives (`export *`, `module.exports = require(...)`) are not symbol declarations.
    if (exp.name === "*") {
      continue;
    }

    const dedupeKey = `${exp.file}#${exp.name}@${exp.line}`;
    if (seenExportKeys.has(dedupeKey)) {
      continue;
    }
    seenExportKeys.add(dedupeKey);

    if (isReachableFromPackageEntry(exp.file, exp.name)) {
      excludedPackageEntryExportsCount += 1;
      continue;
    }

    if (isExportReferencedInternally(exp)) {
      continue;
    }

    const snippet = exp.snippet.trim().length > 0 ? exp.snippet : `export ${exp.name}`;
    const evidence: NonEmptyEvidence = [
      {
        source: "code",
        file: exp.file,
        startLine: exp.line,
        endLine: exp.line,
        snippet
      }
    ];

    findings.push(
      createFinding({
        id: `unused-export:${exp.file}#${exp.name}@${exp.line}`,
        kind: "unused-export",
        claim: `Export '${exp.name}' in ${exp.file} has no detected internal references`,
        confidence: "possible",
        confidenceReason:
          "Static analysis found no internal imports referencing this export, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.",
        evidence
      })
    );
  }

  return { findings, excludedPackageEntryExportsCount };
}

function buildHighComplexityFindings(graph: DependencyGraph): Finding[] {
  const symbolsByFile = new Map<string, typeof graph.symbols>();
  for (const sym of graph.symbols) {
    const list = symbolsByFile.get(sym.file) ?? [];
    list.push(sym);
    symbolsByFile.set(sym.file, list);
  }

  const findings: Finding[] = [];
  for (const file of graph.files) {
    if (file.role !== "source" || file.complexity < COMPLEXITY_THRESHOLD) {
      continue;
    }

    const absPath = resolve(graph.repoPath, file.path);
    const rawLines = existsSync(absPath)
      ? readFileSync(absPath, "utf8").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")
      : [];

    const syms = symbolsByFile.get(file.path) ?? [];
    const longestSym = [...syms].sort(
      (a, b) =>
        b.endLine - b.startLine - (a.endLine - a.startLine) ||
        a.startLine - b.startLine
    )[0];

    const startLine = longestSym ? longestSym.startLine : 1;
    const endLine = longestSym
      ? Math.min(file.lineCount, Math.max(startLine, Math.min(longestSym.endLine, startLine + 4)))
      : Math.min(file.lineCount, 5);

    const snippet =
      rawLines.length > 0
        ? rawLines.slice(startLine - 1, endLine).join("\n").trimEnd() || file.path
        : file.path;

    const codeEv: CodeEvidence = {
      source: "code",
      file: file.path,
      startLine,
      endLine: Math.max(startLine, endLine),
      snippet
    };

    const metricEv: Evidence = {
      source: "metric",
      file: file.path,
      name: "branch-complexity",
      value: file.complexity,
      threshold: COMPLEXITY_THRESHOLD
    };

    findings.push(
      createFinding({
        id: `high-complexity:${file.path}`,
        kind: "high-complexity",
        claim: `${file.path} has branch complexity ${file.complexity} (threshold ${COMPLEXITY_THRESHOLD})`,
        confidence: "possible",
        confidenceReason:
          "Branch complexity is a confirmed static AST metric, while whether it represents maintenance risk depends on Git churn (Phase D) and runtime criticality.",
        evidence: [metricEv, codeEv]
      })
    );
  }

  return findings;
}

export interface StaticFindingsResult {
  findings: Finding[];
  excludedPackageEntryExportsCount: number;
  runtimeCycleSccs: number;
  typeOnlyCycleSccs: number;
}

export function buildStaticFindings(graph: DependencyGraph): StaticFindingsResult {
  const cycleRes = buildCycleFindings(graph.cycles);
  const unusedRes = buildUnusedExportFindings(graph);
  const complexityFindings = buildHighComplexityFindings(graph);

  const findings = [
    ...cycleRes.findings,
    ...unusedRes.findings,
    ...complexityFindings
  ].sort(
    (a, b) =>
      compareStringsDeterministic(a.kind, b.kind) ||
      compareStringsDeterministic(a.id, b.id)
  );

  return {
    findings,
    excludedPackageEntryExportsCount: unusedRes.excludedPackageEntryExportsCount,
    runtimeCycleSccs: cycleRes.runtimeCycleSccs,
    typeOnlyCycleSccs: cycleRes.typeOnlyCycleSccs
  };
}
