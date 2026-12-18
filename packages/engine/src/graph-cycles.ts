import { compareStringsDeterministic } from "./scanner.js";
import type {
  CodeEvidence,
  CycleKind,
  CycleRecord,
  DependencyEdge,
  FileNode,
  FileRole
} from "./types.js";

function computeTarjanSccs(
  nodes: readonly string[],
  adj: ReadonlyMap<string, readonly string[]>
): string[][] {
  let indexCounter = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  function strongConnect(v: string): void {
    indices.set(v, indexCounter);
    lowlink.set(v, indexCounter);
    indexCounter += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc: string[] = [];
      let w: string | undefined;
      do {
        w = stack.pop();
        if (w !== undefined) {
          onStack.delete(w);
          scc.push(w);
        }
      } while (w !== v && w !== undefined);
      scc.sort(compareStringsDeterministic);
      sccs.push(scc);
    }
  }

  for (const node of nodes) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }

  return sccs;
}

/**
 * Finds elementary cycles on the resolved source-file import graph, separated into:
 * - "runtime": every hop has at least one non-type-only import/require edge
 * - "type-only": at least one hop exists solely via `import type` / `export type`
 */
export function findImportCycles(
  fileNodes: readonly FileNode[],
  importEdges: readonly DependencyEdge[]
): {
  cycles: CycleRecord[];
  runtimeCycleCount: number;
  typeOnlyCycleCount: number;
} {
  const roleByFile = new Map<string, FileRole>(
    fileNodes.map((f) => [f.path, f.role])
  );
  const sourceFiles = fileNodes
    .filter((f) => f.role === "source")
    .map((f) => f.path)
    .sort(compareStringsDeterministic);

  const runtimeAdj = new Map<string, string[]>();
  const fullAdj = new Map<string, string[]>();
  const runtimeEdgeLookup = new Map<string, DependencyEdge>();
  const anyEdgeLookup = new Map<string, DependencyEdge>();

  for (const file of sourceFiles) {
    runtimeAdj.set(file, []);
    fullAdj.set(file, []);
  }

  for (const edge of importEdges) {
    if (
      roleByFile.get(edge.fromFile) !== "source" ||
      roleByFile.get(edge.toFile) !== "source"
    ) {
      continue;
    }
    const key = `${edge.fromFile}->${edge.toFile}`;

    const fullList = fullAdj.get(edge.fromFile);
    if (fullList && !fullList.includes(edge.toFile)) {
      fullList.push(edge.toFile);
    }
    if (
      !anyEdgeLookup.has(key) ||
      (!edge.isTypeOnly && anyEdgeLookup.get(key)?.isTypeOnly)
    ) {
      anyEdgeLookup.set(key, edge);
    }

    if (!edge.isTypeOnly) {
      const rtList = runtimeAdj.get(edge.fromFile);
      if (rtList && !rtList.includes(edge.toFile)) {
        rtList.push(edge.toFile);
      }
      if (!runtimeEdgeLookup.has(key)) {
        runtimeEdgeLookup.set(key, edge);
      }
    }
  }

  for (const list of runtimeAdj.values()) {
    list.sort(compareStringsDeterministic);
  }
  for (const list of fullAdj.values()) {
    list.sort(compareStringsDeterministic);
  }

  const cycles: CycleRecord[] = [];
  const MAX_CYCLES_PER_SCC = 50;

  function extractCyclesFromSccs(
    sccs: string[][],
    adj: ReadonlyMap<string, readonly string[]>,
    kind: CycleKind,
    requireTypeOnlyHop: boolean
  ): void {
    const seenCycles = new Set<string>();

    for (const scc of sccs) {
      const sccSet = new Set(scc);
      const sccId = `${kind}:${scc.join("|")}`;

      if (scc.length === 1) {
        const single = scc[0]!;
        if ((adj.get(single) ?? []).includes(single)) {
          const hopKey = `${single}->${single}`;
          const hasRuntime = runtimeEdgeLookup.has(hopKey);
          if (requireTypeOnlyHop && hasRuntime) {
            continue;
          }
          const edge = hasRuntime
            ? runtimeEdgeLookup.get(hopKey)
            : anyEdgeLookup.get(hopKey);
          const evidence: CodeEvidence[] = edge
            ? [
                {
                  source: "code",
                  file: edge.fromFile,
                  startLine: edge.line,
                  endLine: edge.line,
                  snippet: edge.snippet
                }
              ]
            : [];
          cycles.push({
            sccId,
            sccFiles: scc,
            cycleKind: kind,
            files: [single, single],
            roles: ["source", "source"],
            edgeEvidence: evidence
          });
        }
        continue;
      }

      let foundInScc = 0;
      for (
        let startIdx = 0;
        startIdx < scc.length && foundInScc < MAX_CYCLES_PER_SCC;
        startIdx += 1
      ) {
        const start = scc[startIdx]!;
        const allowed = new Set(scc.slice(startIdx));
        const path: string[] = [start];
        const inPath = new Set<string>([start]);

        function dfs(current: string): void {
          if (foundInScc >= MAX_CYCLES_PER_SCC) {
            return;
          }
          for (const next of adj.get(current) ?? []) {
            if (!sccSet.has(next) || !allowed.has(next)) {
              continue;
            }
            if (next === start) {
              const cycleFiles = [...path, start];
              const key = cycleFiles.join("->");
              if (!seenCycles.has(key)) {
                seenCycles.add(key);

                let usesTypeOnlyOnlyHop = false;
                const evidence: CodeEvidence[] = [];
                for (let i = 0; i < cycleFiles.length - 1; i += 1) {
                  const hopKey = `${cycleFiles[i]}->${cycleFiles[i + 1]}`;
                  const rtEdge = runtimeEdgeLookup.get(hopKey);
                  if (!rtEdge) {
                    usesTypeOnlyOnlyHop = true;
                  }
                  const chosen = rtEdge ?? anyEdgeLookup.get(hopKey);
                  if (chosen) {
                    evidence.push({
                      source: "code",
                      file: chosen.fromFile,
                      startLine: chosen.line,
                      endLine: chosen.line,
                      snippet: chosen.snippet
                    });
                  }
                }

                if (requireTypeOnlyHop && !usesTypeOnlyOnlyHop) {
                  continue;
                }

                cycles.push({
                  sccId,
                  sccFiles: scc,
                  cycleKind: kind,
                  files: cycleFiles,
                  roles: cycleFiles.map((f) => roleByFile.get(f) ?? "source"),
                  edgeEvidence: evidence
                });
                foundInScc += 1;
              }
            } else if (!inPath.has(next)) {
              inPath.add(next);
              path.push(next);
              dfs(next);
              path.pop();
              inPath.delete(next);
            }
          }
        }

        dfs(start);
      }
    }
  }

  const runtimeSccs = computeTarjanSccs(sourceFiles, runtimeAdj);
  extractCyclesFromSccs(runtimeSccs, runtimeAdj, "runtime", false);

  const fullSccs = computeTarjanSccs(sourceFiles, fullAdj);
  extractCyclesFromSccs(fullSccs, fullAdj, "type-only", true);

  cycles.sort(
    (a, b) =>
      compareStringsDeterministic(a.cycleKind, b.cycleKind) ||
      compareStringsDeterministic(a.files.join("->"), b.files.join("->"))
  );

  const runtimeCycleCount = cycles.filter(
    (c) => c.cycleKind === "runtime"
  ).length;
  const typeOnlyCycleCount = cycles.filter(
    (c) => c.cycleKind === "type-only"
  ).length;

  return { cycles, runtimeCycleCount, typeOnlyCycleCount };
}
