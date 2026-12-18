import { resolve } from "node:path";
import { buildDependencyGraph } from "./graph.js";

const targetArg = process.argv[2] ?? "demo-targets/express";
const targetPath = resolve(process.cwd(), targetArg);

const start = performance.now();
const graph = buildDependencyGraph(targetPath);
const elapsedMs = Math.round(performance.now() - start);

const roleCounts = new Map<string, number>();
for (const f of graph.files) {
  roleCounts.set(f.role, (roleCounts.get(f.role) ?? 0) + 1);
}

const importEdges = graph.edges.filter((e) => e.kind === "import");
const callEdges = graph.edges.filter((e) => e.kind === "call");

const unresolvedByReason = new Map<string, number>();
for (const u of graph.unresolvedImports) {
  unresolvedByReason.set(u.reason, (unresolvedByReason.get(u.reason) ?? 0) + 1);
}

console.log(`=== Graph Report: ${targetPath} ===`);
console.log(`Files (total)            : ${graph.files.length}`);
console.log(
  `Files by role            : ${JSON.stringify(Object.fromEntries(roleCounts))}`
);
console.log(`Symbols                  : ${graph.symbols.length}`);
console.log(`Import edges             : ${importEdges.length}`);
console.log(`Call edges (resolved)    : ${callEdges.length}`);
console.log(`Unresolved calls (omitted): ${graph.unresolvedCallsCount}`);
console.log(
  `Unresolved imports       : ${graph.unresolvedImports.length} ${JSON.stringify(
    Object.fromEntries(unresolvedByReason)
  )}`
);
console.log(`Source import cycles     : ${graph.cycles.length}`);
console.log(
  `Cross-role import edges  : ${graph.crossRoleImportEdges} ${JSON.stringify(
    graph.crossRoleBreakdown
  )}`
);
console.log(`Warnings                 : ${graph.warnings.length}`);
console.log(`Elapsed                  : ${elapsedMs} ms`);
console.log(`Call resolution note     : ${graph.callResolutionNote}`);

if (graph.cycles.length > 0) {
  console.log("Sample cycles:");
  for (const c of graph.cycles.slice(0, 5)) {
    console.log(`  - ${c.files.join(" -> ")}`);
  }
}

const missing = graph.unresolvedImports.filter((u) => u.reason === "missing-file");
if (missing.length > 0) {
  console.log(`Sample missing-file imports (${missing.length} total):`);
  for (const m of missing.slice(0, 10)) {
    console.log(`  - ${m.fromFile}:${m.line} -> ${m.specifier}`);
  }
}
