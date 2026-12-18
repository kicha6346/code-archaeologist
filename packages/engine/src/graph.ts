import ts from "typescript";
import { computeAstBranchComplexity, toScriptKind } from "./complexity.js";
import { resolveCallsAndImportRefs } from "./graph-calls.js";
import { findImportCycles } from "./graph-cycles.js";
import { parseSourceFile } from "./parser.js";
import {
  createModuleResolver,
  loadPackageEntryConfig,
  loadTsConfigInfo
} from "./resolver.js";
import { compareStringsDeterministic, scanRepository } from "./scanner.js";
import type {
  AnalysisWarning,
  DependencyEdge,
  DependencyGraph,
  FileExportRecord,
  FileNode,
  FileRole,
  ParsedFile,
  SymbolNode,
  UnresolvedImport
} from "./types.js";

const DEFAULT_CALL_RESOLUTION_NOTE =
  "Call edges are created only when a callee resolves via the TypeScript TypeChecker or an explicit local/imported symbol binding. Unresolved calls are split into external/built-in calls (stdlib globals, Node built-ins, or external packages) and dynamic/unresolved calls (e.g., Express app[method], prototype mixins, middleware callbacks, or untyped parameter methods); prefer file-level impact for dynamic CommonJS repositories.";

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
  const pkgConfig = loadPackageEntryConfig(
    scan.repoPath,
    fileSet,
    tsInfo,
    warnings
  );
  const resolveImport = createModuleResolver(
    scan.repoPath,
    scan.files,
    tsInfo,
    pkgConfig
  );

  // Build symbols per file deterministically (attaching per-symbol AST branch complexity)
  const symbols: SymbolNode[] = [];
  const symbolsByFile = new Map<string, SymbolNode[]>();
  for (let i = 0; i < parsedFiles.length; i += 1) {
    const pf = parsedFiles[i]!;
    const scanned = scan.files[i]!;
    const sf = ts.createSourceFile(
      pf.path,
      scanned.content,
      ts.ScriptTarget.Latest,
      true,
      toScriptKind(pf.language)
    );
    const complexityByStartLine = new Map<number, number>();
    const collectSymbolComplexities = (node: ts.Node): void => {
      if (
        ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node) ||
        ts.isClassDeclaration(node)
      ) {
        const line =
          sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        const c = computeAstBranchComplexity(node);
        complexityByStartLine.set(
          line,
          Math.max(complexityByStartLine.get(line) ?? 1, c)
        );
      }
      ts.forEachChild(node, collectSymbolComplexities);
    };
    ts.forEachChild(sf, collectSymbolComplexities);

    const fileSyms: SymbolNode[] = pf.symbols
      .map((s) => ({
        id: `${pf.path}#${s.name}@${s.startLine}`,
        file: pf.path,
        name: s.name,
        kind: s.kind,
        startLine: s.startLine,
        endLine: s.endLine,
        exported: s.exported,
        complexity: complexityByStartLine.get(s.startLine) ?? 1
      }))
      .sort(
        (a, b) =>
          a.startLine - b.startLine ||
          compareStringsDeterministic(a.name, b.name)
      );
    symbolsByFile.set(pf.path, fileSyms);
    symbols.push(...fileSyms);
  }

  // Resolve exports (attaching resolved target files for re-exports and self-usage)
  const fileExports: FileExportRecord[] = [];
  for (let i = 0; i < parsedFiles.length; i += 1) {
    const pf = parsedFiles[i]!;
    const scanned = scan.files[i]!;
    const sf = ts.createSourceFile(
      pf.path,
      scanned.content,
      ts.ScriptTarget.Latest,
      true,
      toScriptKind(pf.language)
    );
    const identifierUseCounts = new Map<string, number>();
    const countUses = (node: ts.Node): void => {
      if (ts.isIdentifier(node)) {
        const parent = node.parent;
        const isMemberName =
          parent &&
          ts.isPropertyAccessExpression(parent) &&
          parent.name === node;
        const isImportDeclPart =
          parent &&
          (ts.isImportSpecifier(parent) ||
            ts.isImportClause(parent) ||
            ts.isNamespaceImport(parent));
        const isPropAssignKey =
          parent && ts.isPropertyAssignment(parent) && parent.name === node;
        if (!isMemberName && !isImportDeclPart && !isPropAssignKey) {
          identifierUseCounts.set(
            node.text,
            (identifierUseCounts.get(node.text) ?? 0) + 1
          );
        }
      }
      ts.forEachChild(node, countUses);
    };
    ts.forEachChild(sf, countUses);

    const exportDeclCounts = new Map<string, number>();
    for (const exp of pf.exports) {
      if (exp.name !== "*" && exp.name !== "default") {
        exportDeclCounts.set(
          exp.name,
          (exportDeclCounts.get(exp.name) ?? 0) + 1
        );
      }
    }

    for (const exp of pf.exports) {
      const totalUses = identifierUseCounts.get(exp.name) ?? 0;
      const declCount = exportDeclCounts.get(exp.name) ?? 1;
      const usedInDefiningFile =
        exp.name !== "*" && exp.name !== "default" && totalUses > declCount;

      const rec: FileExportRecord = {
        file: pf.path,
        name: exp.name,
        style: exp.style,
        isTypeOnly: exp.isTypeOnly,
        usedInDefiningFile,
        line: exp.line,
        snippet: exp.snippet
      };
      if (exp.sourceSpecifier !== undefined) {
        rec.sourceSpecifier = exp.sourceSpecifier;
        const outcome = resolveImport(pf.path, exp.sourceSpecifier);
        if (outcome.resolved) {
          rec.resolvedTargetFile = outcome.targetFile;
        }
      }
      fileExports.push(rec);
    }
  }
  fileExports.sort(
    (a, b) =>
      compareStringsDeterministic(a.file, b.file) ||
      a.line - b.line ||
      compareStringsDeterministic(a.name, b.name)
  );

  // Resolve import edges and collect unresolved imports
  const importEdges: DependencyEdge[] = [];
  const seenImportEdges = new Set<string>();
  const unresolvedImports: UnresolvedImport[] = [];

  for (const pf of parsedFiles) {
    for (const imp of pf.imports) {
      const outcome = resolveImport(pf.path, imp.specifier);
      if (outcome.resolved) {
        const edgeKey = `${pf.path}->${outcome.targetFile}@${imp.line}:${
          imp.isTypeOnly ? "type" : "rt"
        }`;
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

  // Compute file reachability from package.json entry points
  const forwardAdj = new Map<string, string[]>();
  for (const edge of importEdges) {
    const list = forwardAdj.get(edge.fromFile) ?? [];
    list.push(edge.toFile);
    forwardAdj.set(edge.fromFile, list);
  }

  const packageEntryPoints = [...pkgConfig.entryPoints.keys()].sort(
    compareStringsDeterministic
  );
  const reachableFromPackage = new Set<string>(packageEntryPoints);
  const queue = [...packageEntryPoints];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const next of forwardAdj.get(cur) ?? []) {
      if (!reachableFromPackage.has(next)) {
        reachableFromPackage.add(next);
        queue.push(next);
      }
    }
  }

  const roleByPath = new Map<string, FileRole>(
    parsedFiles.map((f) => [f.path, f.role])
  );
  const incomingSourceImports = new Map<string, number>();
  for (const edge of importEdges) {
    if (
      roleByPath.get(edge.fromFile) === "source" &&
      edge.fromFile !== edge.toFile
    ) {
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

  const {
    callEdges,
    externalOrBuiltinCallsCount,
    dynamicOrUnresolvedCallsCount,
    importReferences
  } = resolveCallsAndImportRefs(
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

  importReferences.sort(
    (a, b) =>
      compareStringsDeterministic(a.fromFile, b.fromFile) ||
      compareStringsDeterministic(a.toFile, b.toFile) ||
      a.line - b.line
  );

  const { cycles, runtimeCycleCount, typeOnlyCycleCount } = findImportCycles(
    files,
    importEdges
  );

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

  return {
    repoPath: scan.repoPath,
    files,
    symbols,
    edges,
    exports: fileExports,
    importReferences,
    packageEntryPoints,
    unresolvedImports,
    cycles,
    runtimeCycleCount,
    typeOnlyCycleCount,
    warnings,
    externalOrBuiltinCallsCount,
    dynamicOrUnresolvedCallsCount,
    unresolvedCallsCount:
      externalOrBuiltinCallsCount + dynamicOrUnresolvedCallsCount,
    callResolutionNote: DEFAULT_CALL_RESOLUTION_NOTE,
    crossRoleImportEdges,
    crossRoleBreakdown
  };
}
