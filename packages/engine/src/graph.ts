import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import ts from "typescript";
import { parseSourceFile } from "./parser.js";
import {
  createModuleResolver,
  loadPackageEntryConfig,
  loadTsConfigInfo,
  type ResolveImportOutcome
} from "./resolver.js";
import { compareStringsDeterministic, scanRepository, toPosixPath } from "./scanner.js";
import type {
  AnalysisWarning,
  CodeEvidence,
  CycleRecord,
  DependencyEdge,
  DependencyGraph,
  FileNode,
  FileRole,
  ParsedFile,
  ScannedFile,
  SymbolNode,
  UnresolvedImport
} from "./types.js";

const DEFAULT_CALL_RESOLUTION_NOTE =
  "Call edges are created only when a callee resolves via the TypeScript TypeChecker or an explicit local/imported symbol binding. Dynamic dispatch (e.g., Express app[method], prototype mixins, middleware callbacks, and untyped instance methods) is excluded; prefer file-level impact for dynamic CommonJS repositories.";

// Module-level cache for TypeScript's built-in lib.*.d.ts SourceFiles so repeated
// buildDependencyGraph calls (e.g. test suites) do not re-parse lib files every time.
const LIB_SOURCE_FILE_CACHE = new Map<string, ts.SourceFile>();

interface StaticBindingMap {
  directBindings: Map<string, { targetFile: string; targetSymbol: string }>;
  namespaceBindings: Map<string, string>; // local alias -> targetFile
}

function toScriptKind(language: ScannedFile["language"]): ts.ScriptKind {
  switch (language) {
    case "ts":
      return ts.ScriptKind.TS;
    case "tsx":
      return ts.ScriptKind.TSX;
    case "js":
      return ts.ScriptKind.JS;
    case "jsx":
      return ts.ScriptKind.JSX;
  }
}

function createInMemoryProgram(
  repoPath: string,
  scannedFiles: readonly ScannedFile[],
  compilerOptions: ts.CompilerOptions
): {
  program: ts.Program;
  checker: ts.TypeChecker;
  absToRel: Map<string, string>;
  sourceFiles: Map<string, ts.SourceFile>;
} {
  const absToRel = new Map<string, string>();
  const sourceFiles = new Map<string, ts.SourceFile>();
  const rootNames: string[] = [];

  for (const file of scannedFiles) {
    const absPosix = toPosixPath(resolve(repoPath, file.path));
    absToRel.set(absPosix, file.path);
    absToRel.set(absPosix.toLowerCase(), file.path);
    rootNames.push(absPosix);
    sourceFiles.set(
      absPosix,
      ts.createSourceFile(
        absPosix,
        file.content,
        ts.ScriptTarget.Latest,
        true,
        toScriptKind(file.language)
      )
    );
  }

  const baseHost = ts.createCompilerHost(compilerOptions, true);
  const host: ts.CompilerHost = {
    ...baseHost,
    fileExists: (fileName) => {
      const normalized = toPosixPath(fileName);
      if (sourceFiles.has(normalized)) {
        return true;
      }
      return existsSync(fileName);
    },
    readFile: (fileName) => {
      const normalized = toPosixPath(fileName);
      const sf = sourceFiles.get(normalized);
      if (sf) {
        return sf.text;
      }
      try {
        return readFileSync(fileName, "utf8");
      } catch {
        return undefined;
      }
    },
    getSourceFile: (fileName, languageVersion) => {
      const normalized = toPosixPath(fileName);
      const cached = sourceFiles.get(normalized);
      if (cached) {
        return cached;
      }
      const cachedLib = LIB_SOURCE_FILE_CACHE.get(normalized);
      if (cachedLib) {
        return cachedLib;
      }
      const loaded = baseHost.getSourceFile(fileName, languageVersion);
      if (loaded && normalized.includes("/typescript/lib/")) {
        LIB_SOURCE_FILE_CACHE.set(normalized, loaded);
      }
      return loaded;
    },
    getCanonicalFileName: (fileName) => toPosixPath(fileName),
    useCaseSensitiveFileNames: () => true
  };

  const program = ts.createProgram(
    rootNames,
    {
      ...compilerOptions,
      allowJs: true,
      noEmit: true,
      skipLibCheck: true,
      types: []
    },
    host
  );

  return {
    program,
    checker: program.getTypeChecker(),
    absToRel,
    sourceFiles
  };
}

function collectStaticBindings(
  sourceFile: ts.SourceFile,
  fromFile: string,
  resolveImport: (fromFile: string, specifier: string | null) => ResolveImportOutcome,
  symbolsByFile: ReadonlyMap<string, readonly SymbolNode[]>
): StaticBindingMap {
  const directBindings = new Map<string, { targetFile: string; targetSymbol: string }>();
  const namespaceBindings = new Map<string, string>();

  const localSymbols = symbolsByFile.get(fromFile) ?? [];
  for (const sym of localSymbols) {
    if (!sym.name.includes(".") && sym.kind !== "variable") {
      directBindings.set(sym.name, { targetFile: fromFile, targetSymbol: sym.name });
    }
  }

  function findDefaultTargetSymbol(targetFile: string): string | null {
    const targetSyms = symbolsByFile.get(targetFile) ?? [];
    const exportedSyms = targetSyms.filter((s) => s.exported);
    if (exportedSyms.length === 1 && exportedSyms[0]) {
      return exportedSyms[0].name;
    }
    const defaultNamed = targetSyms.find((s) => s.name === "default");
    if (defaultNamed) {
      return defaultNamed.name;
    }
    return null;
  }

  ts.forEachChild(sourceFile, (node) => {
    // ESM imports
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const outcome = resolveImport(fromFile, node.moduleSpecifier.text);
      if (!outcome.resolved) {
        return;
      }
      const targetFile = outcome.targetFile;
      const clause = node.importClause;
      if (!clause) {
        return;
      }
      if (clause.name) {
        namespaceBindings.set(clause.name.text, targetFile);
        const defaultSym = findDefaultTargetSymbol(targetFile);
        if (defaultSym) {
          directBindings.set(clause.name.text, { targetFile, targetSymbol: defaultSym });
        }
      }
      if (clause.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          namespaceBindings.set(clause.namedBindings.name.text, targetFile);
        } else if (ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            const imported = el.propertyName?.text ?? el.name.text;
            directBindings.set(el.name.text, { targetFile, targetSymbol: imported });
          }
        }
      }
    }

    // Top-level CommonJS require bindings: const x = require('./y') | const { a, b } = require('./y')
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (!decl.initializer || !ts.isCallExpression(decl.initializer)) {
          continue;
        }
        const call = decl.initializer;
        if (
          !ts.isIdentifier(call.expression) ||
          call.expression.text !== "require" ||
          !call.arguments[0] ||
          !ts.isStringLiteralLike(call.arguments[0])
        ) {
          continue;
        }
        const outcome = resolveImport(fromFile, call.arguments[0].text);
        if (!outcome.resolved) {
          continue;
        }
        const targetFile = outcome.targetFile;

        if (ts.isIdentifier(decl.name)) {
          namespaceBindings.set(decl.name.text, targetFile);
          const defaultSym = findDefaultTargetSymbol(targetFile);
          if (defaultSym) {
            directBindings.set(decl.name.text, { targetFile, targetSymbol: defaultSym });
          }
        } else if (ts.isObjectBindingPattern(decl.name)) {
          for (const el of decl.name.elements) {
            if (ts.isIdentifier(el.name)) {
              const imported =
                el.propertyName && ts.isIdentifier(el.propertyName)
                  ? el.propertyName.text
                  : el.name.text;
              directBindings.set(el.name.text, { targetFile, targetSymbol: imported });
            }
          }
        }
      }
    }
  });

  return { directBindings, namespaceBindings };
}

function matchSymbolInFile(
  targetFile: string,
  candidateName: string,
  symbolsByFile: ReadonlyMap<string, readonly SymbolNode[]>
): SymbolNode | undefined {
  const syms = symbolsByFile.get(targetFile) ?? [];
  return (
    syms.find((s) => s.name === candidateName) ??
    syms.find((s) => s.name.endsWith(`.${candidateName}`))
  );
}

function findEnclosingSymbol(
  line: number,
  fileSymbols: readonly SymbolNode[]
): SymbolNode | undefined {
  let best: SymbolNode | undefined;
  for (const sym of fileSymbols) {
    if (line >= sym.startLine && line <= sym.endLine) {
      if (!best || sym.endLine - sym.startLine < best.endLine - best.startLine) {
        best = sym;
      }
    }
  }
  return best;
}

function resolveCallEdges(
  repoPath: string,
  scannedFiles: readonly ScannedFile[],
  compilerOptions: ts.CompilerOptions,
  resolveImport: (fromFile: string, specifier: string | null) => ResolveImportOutcome,
  symbolsByFile: ReadonlyMap<string, readonly SymbolNode[]>
): { callEdges: DependencyEdge[]; unresolvedCallsCount: number } {
  const { checker, absToRel, sourceFiles } = createInMemoryProgram(
    repoPath,
    scannedFiles,
    compilerOptions
  );

  const callEdges: DependencyEdge[] = [];
  const seenEdgeKeys = new Set<string>();
  let unresolvedCallsCount = 0;

  for (const file of scannedFiles) {
    const absPosix = toPosixPath(resolve(repoPath, file.path));
    const sf = sourceFiles.get(absPosix);
    if (!sf) {
      continue;
    }

    const fileLines = file.content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const fileSymbols = symbolsByFile.get(file.path) ?? [];
    const bindings = collectStaticBindings(sf, file.path, resolveImport, symbolsByFile);

    function tryResolveViaTypeChecker(
      expr: ts.Expression
    ): { targetFile: string; targetSymbol: string } | null {
      try {
        const symbol = checker.getSymbolAtLocation(expr);
        if (!symbol) {
          return null;
        }
        const resolvedSymbol =
          symbol.flags & ts.SymbolFlags.Alias
            ? checker.getAliasedSymbol(symbol)
            : symbol;
        const decl = resolvedSymbol.valueDeclaration ?? resolvedSymbol.declarations?.[0];
        if (!decl) {
          return null;
        }
        const declSource = toPosixPath(decl.getSourceFile().fileName);
        const targetFile =
          absToRel.get(declSource) ?? absToRel.get(declSource.toLowerCase());
        if (!targetFile) {
          return null;
        }
        const declLine = decl.getSourceFile().getLineAndCharacterOfPosition(decl.getStart()).line + 1;
        const targetSyms = symbolsByFile.get(targetFile) ?? [];
        const matched =
          targetSyms.find((s) => declLine >= s.startLine && declLine <= s.endLine) ??
          matchSymbolInFile(targetFile, resolvedSymbol.getName(), symbolsByFile);
        if (!matched) {
          return null;
        }
        return { targetFile, targetSymbol: matched.name };
      } catch {
        return null;
      }
    }

    function visitCalls(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        // Skip require() and dynamic import() because they are module edges, not symbol calls.
        const isRequire = ts.isIdentifier(expr) && expr.text === "require";
        const isDynImport = expr.kind === ts.SyntaxKind.ImportKeyword;

        if (!isRequire && !isDynImport) {
          const line = sf!.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          const snippet = (fileLines[line - 1] ?? "").trimEnd();
          let resolvedTarget: { targetFile: string; targetSymbol: string } | null = null;
          let method: "typechecker" | "static-binding" = "typechecker";

          const tcMatch = tryResolveViaTypeChecker(expr);
          if (tcMatch) {
            resolvedTarget = tcMatch;
            method = "typechecker";
          } else if (ts.isIdentifier(expr)) {
            const direct = bindings.directBindings.get(expr.text);
            if (direct) {
              const matched = matchSymbolInFile(
                direct.targetFile,
                direct.targetSymbol,
                symbolsByFile
              );
              if (matched) {
                resolvedTarget = {
                  targetFile: direct.targetFile,
                  targetSymbol: matched.name
                };
                method = "static-binding";
              }
            }
          } else if (
            ts.isPropertyAccessExpression(expr) &&
            ts.isIdentifier(expr.expression)
          ) {
            const nsFile = bindings.namespaceBindings.get(expr.expression.text);
            if (nsFile) {
              const matched = matchSymbolInFile(nsFile, expr.name.text, symbolsByFile);
              if (matched) {
                resolvedTarget = { targetFile: nsFile, targetSymbol: matched.name };
                method = "static-binding";
              }
            }
          }

          if (resolvedTarget) {
            const enclosing = findEnclosingSymbol(line, fileSymbols);
            const fromSymbol = enclosing?.name ?? "<module>";
            const edgeKey = `${file.path}#${fromSymbol}->${resolvedTarget.targetFile}#${resolvedTarget.targetSymbol}@${line}`;
            if (!seenEdgeKeys.has(edgeKey)) {
              seenEdgeKeys.add(edgeKey);
              callEdges.push({
                id: `call:${edgeKey}`,
                kind: "call",
                fromFile: file.path,
                toFile: resolvedTarget.targetFile,
                fromSymbol,
                toSymbol: resolvedTarget.targetSymbol,
                line,
                snippet,
                resolutionMethod: method
              });
            }
          } else {
            unresolvedCallsCount += 1;
          }
        }
      }

      ts.forEachChild(node, visitCalls);
    }

    ts.forEachChild(sf, visitCalls);
  }

  return { callEdges, unresolvedCallsCount };
}

/**
 * Finds elementary cycles on the resolved source-file import graph using
 * Tarjan's SCC decomposition followed by bounded DFS per SCC.
 */
function findImportCycles(
  fileNodes: readonly FileNode[],
  importEdges: readonly DependencyEdge[]
): CycleRecord[] {
  const roleByFile = new Map<string, FileRole>(fileNodes.map((f) => [f.path, f.role]));
  const sourceFiles = fileNodes
    .filter((f) => f.role === "source")
    .map((f) => f.path)
    .sort(compareStringsDeterministic);

  const adj = new Map<string, string[]>();
  const edgeLookup = new Map<string, DependencyEdge>();
  for (const file of sourceFiles) {
    adj.set(file, []);
  }

  for (const edge of importEdges) {
    if (roleByFile.get(edge.fromFile) !== "source" || roleByFile.get(edge.toFile) !== "source") {
      continue;
    }
    const list = adj.get(edge.fromFile);
    if (list && !list.includes(edge.toFile)) {
      list.push(edge.toFile);
    }
    const key = `${edge.fromFile}->${edge.toFile}`;
    if (!edgeLookup.has(key)) {
      edgeLookup.set(key, edge);
    }
  }

  for (const neighbors of adj.values()) {
    neighbors.sort(compareStringsDeterministic);
  }

  // Tarjan's Strongly Connected Components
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

  for (const node of sourceFiles) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }

  const cycles: CycleRecord[] = [];
  const seenNormalizedCycles = new Set<string>();
  const MAX_CYCLES_PER_SCC = 50;

  for (const scc of sccs) {
    const sccSet = new Set(scc);
    if (scc.length === 1) {
      const single = scc[0]!;
      if ((adj.get(single) ?? []).includes(single)) {
        const edge = edgeLookup.get(`${single}->${single}`);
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
          files: [single, single],
          roles: ["source", "source"],
          edgeEvidence: evidence
        });
      }
      continue;
    }

    let foundInScc = 0;
    for (let startIdx = 0; startIdx < scc.length && foundInScc < MAX_CYCLES_PER_SCC; startIdx += 1) {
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
            if (!seenNormalizedCycles.has(key)) {
              seenNormalizedCycles.add(key);
              const evidence: CodeEvidence[] = [];
              for (let i = 0; i < cycleFiles.length - 1; i += 1) {
                const e = edgeLookup.get(`${cycleFiles[i]}->${cycleFiles[i + 1]}`);
                if (e) {
                  evidence.push({
                    source: "code",
                    file: e.fromFile,
                    startLine: e.line,
                    endLine: e.line,
                    snippet: e.snippet
                  });
                }
              }
              cycles.push({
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

  cycles.sort((a, b) =>
    compareStringsDeterministic(a.files.join("->"), b.files.join("->"))
  );
  return cycles;
}

/**
 * Runs scanner + parser + module resolver + dependency graph builder on a repository.
 */
export function buildDependencyGraph(repoRoot: string): DependencyGraph {
  const scan = scanRepository(repoRoot);
  const warnings: AnalysisWarning[] = [...scan.warnings];

  const parsedFiles: ParsedFile[] = [];
  for (const scanned of scan.files) {
    const parsedOut = parseSourceFile(scanned);
    parsedFiles.push(parsedOut.parsed);
    warnings.push(...parsedOut.warnings);
  }

  const tsInfo = loadTsConfigInfo(scan.repoPath);
  warnings.push(...tsInfo.warnings);

  const fileSet = new Set(scan.files.map((f) => f.path));
  const pkgConfig = loadPackageEntryConfig(scan.repoPath, fileSet, tsInfo, warnings);
  const resolveImport = createModuleResolver(
    scan.repoPath,
    scan.files,
    tsInfo,
    pkgConfig
  );

  // Build symbols per file deterministically
  const symbols: SymbolNode[] = [];
  const symbolsByFile = new Map<string, SymbolNode[]>();
  for (const pf of parsedFiles) {
    const fileSyms: SymbolNode[] = pf.symbols
      .map((s) => ({
        id: `${pf.path}#${s.name}@${s.startLine}`,
        file: pf.path,
        name: s.name,
        kind: s.kind,
        startLine: s.startLine,
        endLine: s.endLine,
        exported: s.exported
      }))
      .sort(
        (a, b) =>
          a.startLine - b.startLine || compareStringsDeterministic(a.name, b.name)
      );
    symbolsByFile.set(pf.path, fileSyms);
    symbols.push(...fileSyms);
  }

  // Resolve import edges and collect unresolved imports
  const importEdges: DependencyEdge[] = [];
  const seenImportEdges = new Set<string>();
  const unresolvedImports: UnresolvedImport[] = [];

  for (const pf of parsedFiles) {
    for (const imp of pf.imports) {
      const outcome = resolveImport(pf.path, imp.specifier);
      if (outcome.resolved) {
        const edgeKey = `${pf.path}->${outcome.targetFile}@${imp.line}`;
        if (!seenImportEdges.has(edgeKey)) {
          seenImportEdges.add(edgeKey);
          importEdges.push({
            id: `import:${edgeKey}`,
            kind: "import",
            fromFile: pf.path,
            toFile: outcome.targetFile,
            line: imp.line,
            snippet: imp.snippet,
            isTypeOnly: imp.isTypeOnly,
            resolutionMethod: "import"
          });
        }
      } else if (!outcome.ignoredAsset) {
        unresolvedImports.push({
          fromFile: pf.path,
          specifier: imp.specifier ?? "<dynamic>",
          line: imp.line,
          reason: outcome.reason
        });
      }
    }
  }

  // Compute reachability from package.json entry points (following imports + forwarding re-exports)
  const forwardAdj = new Map<string, string[]>();
  for (const edge of importEdges) {
    const list = forwardAdj.get(edge.fromFile) ?? [];
    list.push(edge.toFile);
    forwardAdj.set(edge.fromFile, list);
  }

  const reachableFromPackage = new Set<string>();
  const queue = [...pkgConfig.entryPoints.keys()].sort(compareStringsDeterministic);
  for (const ep of queue) {
    reachableFromPackage.add(ep);
  }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const next of forwardAdj.get(cur) ?? []) {
      if (!reachableFromPackage.has(next)) {
        reachableFromPackage.add(next);
        queue.push(next);
      }
    }
  }

  // Source-level incoming edge count for entry-point classification
  const roleByPath = new Map<string, FileRole>(parsedFiles.map((f) => [f.path, f.role]));
  const incomingSourceImports = new Map<string, number>();
  for (const edge of importEdges) {
    if (roleByPath.get(edge.fromFile) === "source" && edge.fromFile !== edge.toFile) {
      incomingSourceImports.set(
        edge.toFile,
        (incomingSourceImports.get(edge.toFile) ?? 0) + 1
      );
    }
  }

  const files: FileNode[] = parsedFiles.map((pf) => {
    const pkgReason = pkgConfig.entryPoints.get(pf.path);
    const isZeroInSource =
      pf.role === "source" && (incomingSourceImports.get(pf.path) ?? 0) === 0;
    const isEntryPoint = Boolean(pkgReason) || isZeroInSource;
    const node: FileNode = {
      id: pf.path,
      path: pf.path,
      folder: pf.folder,
      role: pf.role,
      language: pf.language,
      lineCount: pf.lineCount,
      complexity: pf.complexity,
      isEntryPoint,
      reachableFromPackageEntry: reachableFromPackage.has(pf.path)
    };
    if (pkgReason) {
      node.entryPointReason = pkgReason;
    } else if (isZeroInSource) {
      node.entryPointReason = "no-incoming-source-imports";
    }
    return node;
  });

  // Resolve call edges via TypeChecker + explicit static bindings
  const { callEdges, unresolvedCallsCount } = resolveCallEdges(
    scan.repoPath,
    scan.files,
    tsInfo.compilerOptions,
    resolveImport,
    symbolsByFile
  );

  const edges = [...importEdges, ...callEdges].sort(
    (a, b) =>
      compareStringsDeterministic(a.kind, b.kind) ||
      compareStringsDeterministic(a.fromFile, b.fromFile) ||
      compareStringsDeterministic(a.toFile, b.toFile) ||
      a.line - b.line ||
      compareStringsDeterministic(a.id, b.id)
  );

  unresolvedImports.sort(
    (a, b) =>
      compareStringsDeterministic(a.fromFile, b.fromFile) ||
      a.line - b.line ||
      compareStringsDeterministic(a.specifier, b.specifier)
  );

  const cycles = findImportCycles(files, importEdges);

  let crossRoleImportEdges = 0;
  const crossRoleBreakdown: Record<string, number> = {};
  for (const edge of importEdges) {
    const fromRole = roleByPath.get(edge.fromFile) ?? "source";
    const toRole = roleByPath.get(edge.toFile) ?? "source";
    if (fromRole !== toRole) {
      crossRoleImportEdges += 1;
      const key = `${fromRole}->${toRole}`;
      crossRoleBreakdown[key] = (crossRoleBreakdown[key] ?? 0) + 1;
    }
  }

  warnings.sort(
    (a, b) =>
      compareStringsDeterministic(a.file ?? "", b.file ?? "") ||
      compareStringsDeterministic(a.code, b.code) ||
      compareStringsDeterministic(a.message, b.message)
  );

  void basename;
  void join;

  return {
    files,
    symbols,
    edges,
    unresolvedImports,
    cycles,
    warnings,
    unresolvedCallsCount,
    callResolutionNote: DEFAULT_CALL_RESOLUTION_NOTE,
    crossRoleImportEdges,
    crossRoleBreakdown
  };
}
