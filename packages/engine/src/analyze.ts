import { basename, resolve } from "node:path";
import { buildStaticFindings } from "./findings.js";
import { buildDependencyGraph } from "./graph.js";
import type { AnalysisResult, FindingKind } from "./types.js";

export interface AnalyzeOptions {
  /** Override timestamp for deterministic golden snapshot comparisons. */
  analyzedAt?: string;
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
 * Runs the Phase C static analysis pipeline (scanner, parser, resolver,
 * dependency graph, and evidence-enforced static findings).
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
