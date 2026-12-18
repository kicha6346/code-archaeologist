import { compareStringsDeterministic } from "./scanner.js";
import type {
  AnalysisResult,
  CodeEvidence,
  DependencyEdge,
  FileNode,
  FileRole,
  ImpactDependent,
  ImpactResult,
  SymbolNode
} from "./types.js";

export interface ImpactOptions {
  mode?: "auto" | "file" | "symbol";
  maxDepth?: number;
  maxResults?: number;
}

const DEFAULT_MAX_DEPTH = 20;
const DEFAULT_MAX_RESULTS = 200;

function resolveTargetSymbol(
  symbols: readonly SymbolNode[],
  target: string
): SymbolNode | null {
  const exactId = symbols.find((s) => s.id === target);
  if (exactId) {
    return exactId;
  }

  const hashIdx = target.indexOf("#");
  if (hashIdx !== -1) {
    const file = target.slice(0, hashIdx);
    const symName = target.slice(hashIdx + 1);
    const match = symbols.find((s) => s.file === file && s.name === symName);
    if (match) {
      return match;
    }
  }

  const byName = symbols.filter((s) => s.name === target);
  if (byName.length === 1 && byName[0]) {
    return byName[0];
  }
  return null;
}

/**
 * Computes reverse dependency impact for a file (via import edges, including
 * tests and examples as tagged dependents) or for a symbol (via static call edges).
 */
export function analyzeImpact(
  analysis: Pick<AnalysisResult, "files" | "symbols" | "edges" | "callResolutionNote">,
  target: string,
  options: ImpactOptions = {}
): ImpactResult {
  const mode = options.mode ?? "auto";
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxResults = options.maxResults ?? DEFAULT_MAX_RESULTS;
  const normalizedTarget = target.replace(/\\/g, "/").replace(/^\.\//, "");

  const fileByPath = new Map<string, FileNode>(analysis.files.map((f) => [f.path, f]));
  const isFileMatch = fileByPath.has(normalizedTarget);

  let rootKind: "file" | "symbol";
  if (mode === "file") {
    if (!isFileMatch) {
      throw new Error(`Impact target file not found in analysis: ${normalizedTarget}`);
    }
    rootKind = "file";
  } else if (mode === "symbol") {
    rootKind = "symbol";
  } else {
    rootKind = isFileMatch ? "file" : "symbol";
  }

  if (rootKind === "file") {
    return traverseFileImpact(
      normalizedTarget,
      fileByPath,
      analysis.edges,
      maxDepth,
      maxResults
    );
  }

  const sym = resolveTargetSymbol(analysis.symbols, normalizedTarget);
  if (!sym) {
    throw new Error(
      `Impact target symbol not found (or ambiguous; use 'file#symbol'): ${target}`
    );
  }

  return traverseSymbolImpact(
    sym,
    fileByPath,
    analysis.edges,
    analysis.callResolutionNote,
    maxDepth,
    maxResults
  );
}

function traverseFileImpact(
  rootFile: string,
  fileByPath: ReadonlyMap<string, FileNode>,
  edges: readonly DependencyEdge[],
  maxDepth: number,
  maxResults: number
): ImpactResult {
  // Reverse edges: toFile -> [{ fromFile, line, snippet }]
  const reverseAdj = new Map<string, DependencyEdge[]>();
  for (const edge of edges) {
    if (edge.kind !== "import") {
      continue;
    }
    const list = reverseAdj.get(edge.toFile) ?? [];
    list.push(edge);
    reverseAdj.set(edge.toFile, list);
  }
  for (const list of reverseAdj.values()) {
    list.sort(
      (a, b) =>
        compareStringsDeterministic(a.fromFile, b.fromFile) || a.line - b.line
    );
  }

  const visited = new Set<string>([rootFile]);
  const dependents: ImpactDependent[] = [];
  let truncated = false;

  const queue: Array<{
    node: string;
    distance: number;
    path: string[];
    evidence: CodeEvidence[];
  }> = [{ node: rootFile, distance: 0, path: [rootFile], evidence: [] }];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.distance >= maxDepth) {
      if ((reverseAdj.get(current.node)?.length ?? 0) > 0) {
        truncated = true;
      }
      continue;
    }

    for (const edge of reverseAdj.get(current.node) ?? []) {
      if (visited.has(edge.fromFile)) {
        continue;
      }
      if (dependents.length >= maxResults) {
        truncated = true;
        break;
      }

      visited.add(edge.fromFile);
      const nextDistance = current.distance + 1;
      const nextPath = [...current.path, edge.fromFile];
      const nextEvidence: CodeEvidence[] = [
        ...current.evidence,
        {
          source: "code",
          file: edge.fromFile,
          startLine: edge.line,
          endLine: edge.line,
          snippet: edge.snippet
        }
      ];

      const role: FileRole = fileByPath.get(edge.fromFile)?.role ?? "source";
      dependents.push({
        target: edge.fromFile,
        kind: "file",
        role,
        distance: nextDistance,
        path: nextPath,
        edgeEvidence: nextEvidence
      });

      queue.push({
        node: edge.fromFile,
        distance: nextDistance,
        path: nextPath,
        evidence: nextEvidence
      });
    }
    if (truncated && dependents.length >= maxResults) {
      break;
    }
  }

  dependents.sort(
    (a, b) => a.distance - b.distance || compareStringsDeterministic(a.target, b.target)
  );

  return {
    root: rootFile,
    rootKind: "file",
    dependents,
    truncated
  };
}

function traverseSymbolImpact(
  rootSym: SymbolNode,
  fileByPath: ReadonlyMap<string, FileNode>,
  edges: readonly DependencyEdge[],
  callResolutionNote: string,
  maxDepth: number,
  maxResults: number
): ImpactResult {
  const rootKey = `${rootSym.file}#${rootSym.name}`;
  const reverseAdj = new Map<string, DependencyEdge[]>();

  for (const edge of edges) {
    if (edge.kind !== "call" || !edge.toSymbol || !edge.fromSymbol) {
      continue;
    }
    const targetKey = `${edge.toFile}#${edge.toSymbol}`;
    const list = reverseAdj.get(targetKey) ?? [];
    list.push(edge);
    reverseAdj.set(targetKey, list);
  }

  for (const list of reverseAdj.values()) {
    list.sort(
      (a, b) =>
        compareStringsDeterministic(
          `${a.fromFile}#${a.fromSymbol}`,
          `${b.fromFile}#${b.fromSymbol}`
        ) || a.line - b.line
    );
  }

  const visited = new Set<string>([rootKey]);
  const dependents: ImpactDependent[] = [];
  let truncated = false;

  const queue: Array<{
    key: string;
    distance: number;
    path: string[];
    evidence: CodeEvidence[];
  }> = [{ key: rootKey, distance: 0, path: [rootKey], evidence: [] }];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.distance >= maxDepth) {
      if ((reverseAdj.get(current.key)?.length ?? 0) > 0) {
        truncated = true;
      }
      continue;
    }

    for (const edge of reverseAdj.get(current.key) ?? []) {
      const callerKey = `${edge.fromFile}#${edge.fromSymbol}`;
      if (visited.has(callerKey)) {
        continue;
      }
      if (dependents.length >= maxResults) {
        truncated = true;
        break;
      }

      visited.add(callerKey);
      const nextDistance = current.distance + 1;
      const nextPath = [...current.path, callerKey];
      const nextEvidence: CodeEvidence[] = [
        ...current.evidence,
        {
          source: "code",
          file: edge.fromFile,
          startLine: edge.line,
          endLine: edge.line,
          snippet: edge.snippet
        }
      ];

      dependents.push({
        target: callerKey,
        kind: "symbol",
        role: fileByPath.get(edge.fromFile)?.role ?? "source",
        distance: nextDistance,
        path: nextPath,
        edgeEvidence: nextEvidence
      });

      queue.push({
        key: callerKey,
        distance: nextDistance,
        path: nextPath,
        evidence: nextEvidence
      });
    }
    if (truncated && dependents.length >= maxResults) {
      break;
    }
  }

  dependents.sort(
    (a, b) => a.distance - b.distance || compareStringsDeterministic(a.target, b.target)
  );

  const result: ImpactResult = {
    root: rootKey,
    rootKind: "symbol",
    dependents,
    truncated
  };

  if (dependents.length === 0) {
    result.note = `No resolved static call edges target ${rootKey}. ${callResolutionNote}`;
  }

  return result;
}
