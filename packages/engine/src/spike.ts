import { resolve } from "node:path";
import { analyzeRepositoryStatic } from "./analyze.js";
import { verifyAnalysisInvariants } from "./findings.js";
import { buildDependencyGraph } from "./graph.js";

const targetArg = process.argv[2] ?? "demo-targets/express";
const targetPath = resolve(process.cwd(), targetArg);

const start = performance.now();
const graph = buildDependencyGraph(targetPath);
const analysis = analyzeRepositoryStatic(targetPath, {
  analyzedAt: "2026-01-01T00:00:00.000Z"
});
const invariants = verifyAnalysisInvariants(analysis, targetPath);
const elapsedMs = Math.round(performance.now() - start);

const roleCounts = new Map<string, number>();
for (const f of graph.files) {
  roleCounts.set(f.role, (roleCounts.get(f.role) ?? 0) + 1);
}

const unresolvedByReason = new Map<string, number>();
for (const u of graph.unresolvedImports) {
  unresolvedByReason.set(u.reason, (unresolvedByReason.get(u.reason) ?? 0) + 1);
}

console.log(`=== Phase C Report: ${targetPath} ===`);
console.log(`Files (total)                   : ${analysis.stats.totalFiles}`);
console.log(
  `Files by role                   : ${JSON.stringify(Object.fromEntries(roleCounts))}`
);
console.log(`Symbols                         : ${analysis.stats.totalSymbols}`);
console.log(`Import edges                    : ${analysis.stats.totalImportEdges}`);
console.log(`Call edges (resolved)           : ${analysis.stats.totalCallEdges}`);
console.log(
  `Unresolved calls (external/std) : ${analysis.stats.externalOrBuiltinCallsCount}`
);
console.log(
  `Unresolved calls (dynamic/unres): ${analysis.stats.dynamicOrUnresolvedCallsCount}`
);
console.log(
  `Unresolved imports              : ${analysis.stats.totalUnresolvedImports} ${JSON.stringify(
    Object.fromEntries(unresolvedByReason)
  )}`
);
console.log(
  `Cycles (total / runtime / type) : ${graph.cycles.length} / ${graph.runtimeCycleCount} / ${graph.typeOnlyCycleCount}`
);
console.log(
  `Cycle SCCs (runtime / type-only): ${analysis.stats.runtimeCycleSccs} / ${analysis.stats.typeOnlyCycleSccs}`
);
console.log(
  `Cross-role import edges         : ${graph.crossRoleImportEdges} ${JSON.stringify(
    graph.crossRoleBreakdown
  )}`
);
console.log(
  `Excluded pkg-entry exports      : ${analysis.stats.excludedPackageEntryExportsCount}`
);
console.log(
  `Findings by kind                : ${JSON.stringify(analysis.stats.findingsByKind)}`
);
console.log(
  `Invariants valid                : ${invariants.valid} (findings=${invariants.checkedFindings}, codeEvidences=${invariants.checkedCodeEvidences})`
);
console.log(`Warnings                        : ${analysis.warnings.length}`);
for (const w of analysis.warnings.slice(0, 5)) {
  console.log(`  [${w.code}] ${w.message}`);
}
console.log(`Elapsed (graph + analyze)       : ${elapsedMs} ms`);

const runtimeCycles = graph.cycles.filter((c) => c.cycleKind === "runtime");
if (runtimeCycles.length > 0) {
  console.log("Runtime cycles (up to 5):");
  for (const c of runtimeCycles.slice(0, 5)) {
    const hops = c.edgeEvidence
      .map((e, idx) => `${c.files[idx]}:${e.startLine} -> ${c.files[idx + 1]}`)
      .join(" | ");
    console.log(`  - ${hops}`);
  }
}
