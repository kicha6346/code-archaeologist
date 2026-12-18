import { analyzeImpact } from "./impact.js";
import {
  createFinding,
  readCodeEvidenceSnippet,
  verifyAnalysisInvariants,
  type CreateFindingInput,
  type InvariantCheckResult
} from "./invariants.js";
import { compareStringsDeterministic } from "./scanner.js";
import type {
  CoChangePair,
  CycleRecord,
  DependencyEdge,
  DependencyGraph,
  FileExportRecord,
  FileGitStats,
  FileNode,
  FileRole,
  Finding,
  FindingImpactSummary,
  FindingRelation,
  GitEvidence,
  MetricEvidence,
  NonEmptyEvidence
} from "./types.js";

export {
  createFinding,
  verifyAnalysisInvariants,
  type CreateFindingInput,
  type InvariantCheckResult
};

export const TOP_PERCENT_FRACTION = 0.1;
export const MIN_HIDDEN_COUPLING_SHARED_COMMITS = 3;
export const MIN_HIDDEN_COUPLING_JACCARD = 0.15;
export const MIN_HIDDEN_COUPLING_FOLDER_DISTANCE = 1;
export const MAX_HIDDEN_COUPLING_FINDINGS = 25;

function buildCycleFindings(cycles: readonly CycleRecord[]): {
  findings: Finding[];
  runtimeCycleSccs: number;
  typeOnlyCycleSccs: number;
} {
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

    // Claim states only the verified fact that the import cycle exists.
    const claim = isRuntime
      ? `Runtime import cycle exists across ${fileCount} source ${
          fileCount === 1 ? "file" : "files"
        } (${cycleCount} ${cycleCount === 1 ? "cycle" : "cycles"} in SCC): ${chain}`
      : `Type-only import cycle exists across ${fileCount} source ${
          fileCount === 1 ? "file" : "files"
        } (${cycleCount} ${cycleCount === 1 ? "cycle" : "cycles"} in SCC, [type-only]): ${chain}`;

    const confidenceReason = isRuntime
      ? "Confirmed by static import resolution across runtime import/require edges. Whether this cycle causes initialization-order bugs or tight coupling is a possible architectural concern depending on runtime evaluation order."
      : "Confirmed static cycle using import type / export type on at least one edge. Because TypeScript erases type-only imports at compile time, runtime impact is absent and maintainability risk is possible only if switched to value imports.";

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

  const refsByTarget = new Map<string, typeof graph.importReferences>();
  for (const ref of graph.importReferences) {
    const list = refsByTarget.get(ref.toFile) ?? [];
    list.push(ref);
    refsByTarget.set(ref.toFile, list);
  }

  type UsageScope = "production" | "test-example-only" | "none";

  function classifyExportUsage(exp: FileExportRecord): UsageScope {
    const refs = refsByTarget.get(exp.file) ?? [];
    let usedInProdOrConfig = false;
    let usedInTestOrExample = false;

    for (const ref of refs) {
      const matchesExport =
        ref.importedNames.includes(exp.name) ||
        ref.accessedProperties.includes(exp.name) ||
        ((exp.style === "cjs-module-exports" || exp.style === "esm-default") &&
          (ref.importedNames.includes("default") ||
            ref.importedNames.includes("*") ||
            ref.isNamespaceLike)) ||
        ((ref.isNamespaceLike || ref.importedNames.includes("*")) &&
          ref.accessedProperties.length === 0);

      if (!matchesExport) {
        continue;
      }

      const callerRole: FileRole = fileByPath.get(ref.fromFile)?.role ?? "source";
      if (callerRole === "test" || callerRole === "example") {
        usedInTestOrExample = true;
      } else {
        usedInProdOrConfig = true;
      }
    }

    if (usedInProdOrConfig) {
      return "production";
    }
    if (usedInTestOrExample) {
      return "test-example-only";
    }
    return "none";
  }

  const findings: Finding[] = [];
  const seenExportKeys = new Set<string>();
  let excludedPackageEntryExportsCount = 0;

  for (const exp of graph.exports) {
    const fileNode = fileByPath.get(exp.file);
    if (!fileNode || fileNode.role !== "source") {
      continue;
    }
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

    const scope = classifyExportUsage(exp);
    if (scope === "production") {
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

    const isTestOnly = scope === "test-example-only";
    const claim = isTestOnly
      ? `Export '${exp.name}' in ${exp.file} is referenced only by test/example files (no production source references)`
      : exp.usedInDefiningFile
        ? `Export '${exp.name}' in ${exp.file} is exported but only used inside its own file (over-exported)`
        : `Export '${exp.name}' in ${exp.file} is not referenced anywhere in the repo`;

    const confidenceReason = isTestOnly
      ? "Static analysis found imports only from test or example files and no references from source files or package.json entry points; external callers or dynamic consumers cannot be ruled out."
      : exp.usedInDefiningFile
        ? "Static analysis found internal references within the defining file only and no imports from other modules or package.json entry points; external callers or dynamic consumers cannot be ruled out."
        : "Static analysis found no references in its defining file or any other repo file, and it is not reachable from package.json main/module/exports; external callers, reflection, or dynamic property access cannot be ruled out.";

    findings.push(
      createFinding({
        id: `unused-export:${exp.file}#${exp.name}@${exp.line}`,
        kind: "unused-export",
        claim,
        confidence: "possible",
        confidenceReason,
        evidence
      })
    );
  }

  return { findings, excludedPackageEntryExportsCount };
}

function buildHighComplexityFindings(graph: DependencyGraph): Finding[] {
  const sourceFiles = graph.files.filter((f) => f.role === "source" && f.complexity > 1);
  if (sourceFiles.length === 0) {
    return [];
  }

  const ranked = [...sourceFiles].sort(
    (a, b) =>
      b.complexity - a.complexity || compareStringsDeterministic(a.path, b.path)
  );
  const topCount = Math.max(1, Math.ceil(ranked.length * TOP_PERCENT_FRACTION));
  const selected = ranked.slice(0, topCount);
  const cutoffComplexity = selected[selected.length - 1]!.complexity;

  return selected.map((file) => {
    const { evidence: codeEv, detailText } = readCodeEvidenceSnippet(
      graph.repoPath,
      file,
      graph.symbols
    );
    const metricEv: MetricEvidence = {
      source: "metric",
      file: file.path,
      name: "branch-complexity-top-10pct",
      value: file.complexity,
      threshold: cutoffComplexity
    };

    return createFinding({
      id: `high-complexity:${file.path}`,
      kind: "high-complexity",
      claim: `${file.path} ranks in the top 10% of source files by branch complexity (${file.complexity}, cutoff ${cutoffComplexity}; ${detailText})`,
      confidence: "confirmed",
      confidenceReason:
        "Confirmed static branch-complexity ranking across all source files; whether high branching indicates maintenance risk or well-factored dispatch logic is a possible interpretation.",
      evidence: [metricEv, codeEv]
    });
  });
}

function buildHotspotFindings(
  graph: DependencyGraph,
  gitStats: Record<string, FileGitStats>
): Finding[] {
  const scored: Array<{
    file: FileNode;
    stats: FileGitStats;
    score: number;
  }> = [];

  for (const file of graph.files) {
    if (file.role !== "source") {
      continue;
    }
    const stats = gitStats[file.path];
    if (!stats || stats.commitCount === 0 || stats.churn === 0 || file.complexity <= 0) {
      continue;
    }
    scored.push({
      file,
      stats,
      score: stats.churn * file.complexity
    });
  }

  if (scored.length === 0) {
    return [];
  }

  scored.sort(
    (a, b) =>
      b.score - a.score || compareStringsDeterministic(a.file.path, b.file.path)
  );
  const topCount = Math.max(1, Math.ceil(scored.length * TOP_PERCENT_FRACTION));
  const selected = scored.slice(0, topCount);
  const cutoffScore = selected[selected.length - 1]!.score;

  return selected.map(({ file, stats, score }) => {
    const metricEv: MetricEvidence = {
      source: "metric",
      file: file.path,
      name: "churn-x-complexity-top-10pct",
      value: score,
      threshold: cutoffScore
    };
    const gitEv: GitEvidence = {
      source: "git",
      file: file.path,
      commits: stats.recentCommits,
      summary: `${stats.commitCount} commits, churn=${stats.churn} (+${stats.linesAdded}/-${stats.linesDeleted}), ${stats.authors.length} authors`
    };
    const { evidence: codeEv, detailText } = readCodeEvidenceSnippet(
      graph.repoPath,
      file,
      graph.symbols
    );

    return createFinding({
      id: `hotspot:${file.path}`,
      kind: "hotspot",
      claim: `Hotspot: ${file.path} ranks in the top 10% by churn x complexity (score=${score}, churn=${stats.churn}, complexity=${file.complexity}, commits=${stats.commitCount}; ${detailText})`,
      confidence: "confirmed",
      confidenceReason: `Confirmed static branch complexity and Git churn across ${stats.commitCount} commits (top-10% cutoff=${cutoffScore}); whether this concentration causes active defect risk or reflects stable core code is a possible interpretation.`,
      evidence: [metricEv, gitEv, codeEv],
      history: {
        commits: stats.commitCount,
        authors: stats.authors,
        lastChangedAt: stats.lastChangedAt,
        churn: stats.churn
      }
    });
  });
}

function buildHiddenCouplingFindings(
  graph: DependencyGraph,
  coChanges: readonly CoChangePair[]
): Finding[] {
  const importPairs = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.kind === "import") {
      importPairs.add(`${edge.fromFile}|${edge.toFile}`);
      importPairs.add(`${edge.toFile}|${edge.fromFile}`);
    }
  }

  const qualifying = coChanges
    .filter(
      (pair) =>
        pair.sharedCommits >= MIN_HIDDEN_COUPLING_SHARED_COMMITS &&
        pair.jaccard >= MIN_HIDDEN_COUPLING_JACCARD &&
        pair.folderDistance >= MIN_HIDDEN_COUPLING_FOLDER_DISTANCE &&
        pair.sharedCommitHashes.length > 0 &&
        !importPairs.has(`${pair.fileA}|${pair.fileB}`)
    )
    .sort(
      (a, b) =>
        Number(a.siblingPattern) - Number(b.siblingPattern) ||
        b.sharedCommits - a.sharedCommits ||
        b.jaccard - a.jaccard ||
        compareStringsDeterministic(a.fileA, b.fileA) ||
        compareStringsDeterministic(a.fileB, b.fileB)
    )
    .slice(0, MAX_HIDDEN_COUPLING_FINDINGS);

  return qualifying.map((pair) => {
    const gitEv: GitEvidence = {
      source: "git",
      commits: pair.sharedCommitHashes,
      summary: `${pair.sharedCommits} shared non-bulk commits between ${pair.fileA} (${pair.totalCommitsA} commits) and ${pair.fileB} (${pair.totalCommitsB} commits)`
    };
    const metricEv: MetricEvidence = {
      source: "metric",
      name: "co-change-jaccard",
      value: pair.jaccard,
      threshold: MIN_HIDDEN_COUPLING_JACCARD
    };

    const siblingTag = pair.siblingPattern ? " [sibling-pattern]" : "";
    const siblingNote = pair.siblingPattern
      ? " Tagged sibling-pattern because both files share the same filename in parallel sibling folders."
      : "";

    return createFinding({
      id: `hidden-coupling:${pair.fileA}|${pair.fileB}`,
      kind: "hidden-coupling",
      claim: `Co-change pair without import edge${siblingTag}: ${pair.fileA} and ${pair.fileB} changed together in ${pair.sharedCommits} commits (Jaccard=${pair.jaccard}, folderDistance=${pair.folderDistance})`,
      confidence: "confirmed",
      confidenceReason: `Confirmed from Git commit history and verified absence of a static import edge in either direction; whether this reflects hidden architectural coupling or coincidental feature edits is a possible interpretation.${siblingNote}`,
      evidence: [gitEv, metricEv],
      relations: [
        {
          fromFile: pair.fileA,
          toFile: pair.fileB,
          kind: "co-changes"
        }
      ]
    });
  });
}

function attachImpactAndHistoryToFindings(
  findings: readonly Finding[],
  graph: DependencyGraph,
  gitStats: Record<string, FileGitStats>
): Finding[] {
  const edgeView = {
    files: graph.files,
    symbols: graph.symbols,
    edges: graph.edges,
    callResolutionNote: graph.callResolutionNote
  };
  const impactCache = new Map<string, FindingImpactSummary>();

  function getFileImpactSummary(file: string): FindingImpactSummary | null {
    const cached = impactCache.get(file);
    if (cached) {
      return cached;
    }
    try {
      const res = analyzeImpact(edgeView, file, { mode: "file", maxResults: 50 });
      const summary: FindingImpactSummary = {
        dependentFilesCount: res.dependents.length,
        samplePaths: res.dependents.slice(0, 3).map((d) => d.path)
      };
      impactCache.set(file, summary);
      return summary;
    } catch {
      return null;
    }
  }

  return findings.map((f) => {
    const primaryFile = f.evidence.find((e) => e.file)?.file;
    if (!primaryFile) {
      return f;
    }
    const stats = gitStats[primaryFile];
    const history =
      f.history ??
      (stats && stats.commitCount > 0
        ? {
            commits: stats.commitCount,
            authors: stats.authors,
            lastChangedAt: stats.lastChangedAt,
            churn: stats.churn
          }
        : null);
    const impact = f.impact ?? getFileImpactSummary(primaryFile);

    return {
      ...f,
      history,
      impact
    };
  });
}

export interface BuildFindingsResult {
  findings: Finding[];
  excludedPackageEntryExportsCount: number;
  runtimeCycleSccs: number;
  typeOnlyCycleSccs: number;
}

export function buildStaticFindings(graph: DependencyGraph): BuildFindingsResult {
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

export function buildAllFindings(
  graph: DependencyGraph,
  gitStats: Record<string, FileGitStats>,
  coChanges: readonly CoChangePair[]
): BuildFindingsResult {
  const staticRes = buildStaticFindings(graph);
  const hotspotFindings = buildHotspotFindings(graph, gitStats);
  const couplingFindings = buildHiddenCouplingFindings(graph, coChanges);

  // Preserve score-desc order for hotspots and non-sibling-first rank for hidden-coupling.
  const combined = [
    ...staticRes.findings,
    ...hotspotFindings,
    ...couplingFindings
  ];

  return {
    findings: attachImpactAndHistoryToFindings(combined, graph, gitStats),
    excludedPackageEntryExportsCount: staticRes.excludedPackageEntryExportsCount,
    runtimeCycleSccs: staticRes.runtimeCycleSccs,
    typeOnlyCycleSccs: staticRes.typeOnlyCycleSccs
  };
}
