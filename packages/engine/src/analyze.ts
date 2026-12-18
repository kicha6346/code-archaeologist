import { basename, resolve } from "node:path";
import { buildAllFindings, buildStaticFindings } from "./findings.js";
import { GIT_MERGE_POLICY_NOTE, mineGitHistory } from "./git-miner.js";
import { buildDependencyGraph } from "./graph.js";
import { compareStringsDeterministic } from "./scanner.js";
import type { AnalysisResult, FindingKind } from "./types.js";

export interface AnalyzeOptions {
  /** Override timestamp for deterministic golden snapshot comparisons. */
  analyzedAt?: string;
  /** Skip Git mining (static-only mode). */
  skipGit?: boolean;
}

export function countFindingsByKind(
  findings: readonly { kind: FindingKind }[]
): Record<FindingKind, number> {
  const counts: Record<FindingKind, number> = {
    "circular-dependency": 0,
    "unused-export": 0,
    "high-complexity": 0,
    hotspot: 0,
    "hidden-coupling": 0
  };
  for (const f of findings) {
    counts[f.kind] += 1;
  }
  return counts;
}

/**
 * Runs the Phase C static-only analysis pipeline (no Git mining).
 */
export function analyzeRepositoryStatic(
  repoRoot: string,
  options: AnalyzeOptions = {}
): AnalysisResult {
  const resolvedRoot = resolve(repoRoot);
  const graph = buildDependencyGraph(resolvedRoot);
  const staticFindings = buildStaticFindings(graph);

  const totalImportEdges = graph.edges.filter((e) => e.kind === "import").length;
  const totalCallEdges = graph.edges.filter((e) => e.kind === "call").length;

  return {
    schemaVersion: "1.0",
    repoName: basename(resolvedRoot),
    repoPath: resolvedRoot,
    analyzedAt: options.analyzedAt ?? new Date().toISOString(),
    gitAvailable: false,
    gitNote: "Git mining skipped (static analysis mode).",
    callResolutionNote: graph.callResolutionNote,
    stats: {
      totalFiles: graph.files.length,
      totalSymbols: graph.symbols.length,
      totalImportEdges,
      totalCallEdges,
      totalUnresolvedImports: graph.unresolvedImports.length,
      externalOrBuiltinCallsCount: graph.externalOrBuiltinCallsCount,
      dynamicOrUnresolvedCallsCount: graph.dynamicOrUnresolvedCallsCount,
      excludedPackageEntryExportsCount: staticFindings.excludedPackageEntryExportsCount,
      runtimeCycleSccs: staticFindings.runtimeCycleSccs,
      typeOnlyCycleSccs: staticFindings.typeOnlyCycleSccs,
      totalFindings: staticFindings.findings.length,
      findingsByKind: countFindingsByKind(staticFindings.findings),
      totalWarnings: graph.warnings.length
    },
    files: graph.files,
    symbols: graph.symbols,
    edges: graph.edges,
    unresolvedImports: graph.unresolvedImports,
    cycles: graph.cycles,
    gitStats: {},
    coChanges: [],
    findings: staticFindings.findings,
    warnings: graph.warnings
  };
}

/**
 * Runs the full analysis pipeline: scanner, parser, resolver, dependency graph,
 * Git CLI history miner, evidence-enforced findings (cycles, unused exports,
 * top-10% complexity, hotspots, hidden coupling), and impact/history summaries.
 */
export function analyzeRepository(
  repoRoot: string,
  options: AnalyzeOptions = {}
): AnalysisResult {
  if (options.skipGit) {
    return analyzeRepositoryStatic(repoRoot, options);
  }

  const resolvedRoot = resolve(repoRoot);
  const graph = buildDependencyGraph(resolvedRoot);
  const git = mineGitHistory(resolvedRoot, graph.files);
  const allFindings = buildAllFindings(graph, git.gitStats, git.coChanges);

  const warnings = [...graph.warnings, ...git.warnings].sort(
    (a, b) =>
      compareStringsDeterministic(a.file ?? "", b.file ?? "") ||
      compareStringsDeterministic(a.code, b.code) ||
      compareStringsDeterministic(a.message, b.message)
  );

  const totalImportEdges = graph.edges.filter((e) => e.kind === "import").length;
  const totalCallEdges = graph.edges.filter((e) => e.kind === "call").length;

  return {
    schemaVersion: "1.0",
    repoName: basename(resolvedRoot),
    repoPath: resolvedRoot,
    analyzedAt: options.analyzedAt ?? new Date().toISOString(),
    gitAvailable: git.gitAvailable,
    gitNote: git.gitAvailable
      ? `${GIT_MERGE_POLICY_NOTE} (skipped bulk commits: ${git.skippedBulkCommitsCount})`
      : "Git repository unavailable; history, hotspot, and hidden-coupling detectors skipped.",
    callResolutionNote: graph.callResolutionNote,
    stats: {
      totalFiles: graph.files.length,
      totalSymbols: graph.symbols.length,
      totalImportEdges,
      totalCallEdges,
      totalUnresolvedImports: graph.unresolvedImports.length,
      externalOrBuiltinCallsCount: graph.externalOrBuiltinCallsCount,
      dynamicOrUnresolvedCallsCount: graph.dynamicOrUnresolvedCallsCount,
      excludedPackageEntryExportsCount: allFindings.excludedPackageEntryExportsCount,
      runtimeCycleSccs: allFindings.runtimeCycleSccs,
      typeOnlyCycleSccs: allFindings.typeOnlyCycleSccs,
      totalFindings: allFindings.findings.length,
      findingsByKind: countFindingsByKind(allFindings.findings),
      totalWarnings: warnings.length
    },
    files: graph.files,
    symbols: graph.symbols,
    edges: graph.edges,
    unresolvedImports: graph.unresolvedImports,
    cycles: graph.cycles,
    gitStats: git.gitStats,
    coChanges: git.coChanges,
    findings: allFindings.findings,
    warnings
  };
}
