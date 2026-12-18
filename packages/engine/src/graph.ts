import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { computeAstBranchComplexity, parseSourceFile } from "./parser.js";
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
  CycleKind,
  CycleRecord,
  DependencyEdge,
  DependencyGraph,
  FileExportRecord,
  FileNode,
  FileRole,
  ImportReferenceRecord,
  ParsedFile,
  ScannedFile,
  SymbolNode,
  UnresolvedImport
} from "./types.js";

const DEFAULT_CALL_RESOLUTION_NOTE =
  "Call edges are created only when a callee resolves via the TypeScript TypeChecker or an explicit local/imported symbol binding. Unresolved calls are split into external/built-in calls (stdlib globals, Node built-ins, or external packages) and dynamic/unresolved calls (e.g., Express app[method], prototype mixins, middleware callbacks, or untyped parameter methods); prefer file-level impact for dynamic CommonJS repositories.";

const JS_AND_NODE_GLOBALS = new Set<string>([
  "Array",
  "Boolean",
  "Buffer",
  "Date",
  "Error",
  "EvalError",
  "Function",
  "Headers",
  "JSON",
  "Map",
  "Math",
  "Number",
  "Object",
  "Promise",
  "Proxy",
  "RangeError",
  "ReferenceError",
  "Reflect",
  "RegExp",
  "Request",
  "Response",
  "Set",
  "String",
  "Symbol",
  "SyntaxError",
  "TextDecoder",
  "TextEncoder",
  "TypeError",
  "URL",
  "URLSearchParams",
  "WeakMap",
  "WeakSet",
  "clearImmediate",
  "clearInterval",
  "clearTimeout",
  "console",
  "decodeURI",
  "decodeURIComponent",
  "encodeURI",
  "encodeURIComponent",
  "eval",
  "fetch",
  "global",
  "globalThis",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "process",
  "queueMicrotask",
  "require",
  "setImmediate",
  "setInterval",
  "setTimeout",
  "structuredClone"
]);

// Module-level cache for TypeScript's built-in lib.*.d.ts SourceFiles so repeated
// buildDependencyGraph calls (e.g. test suites) do not re-parse lib files every time.
const LIB_SOURCE_FILE_CACHE = new Map<string, ts.SourceFile>();

interface StaticBindingMap {
  directBindings: Map<string, { targetFile: string; targetSymbol: string }>;
  namespaceBindings: Map<string, string>; // local alias -> targetFile
  externalBindings: Set<string>; // local identifiers imported from external/builtin modules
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

function collectBindingsAndImportRefs(
  sourceFile: ts.SourceFile,
  fromFile: string,
  resolveImport: (fromFile: string, specifier: string | null) => ResolveImportOutcome,
  symbolsByFile: ReadonlyMap<string, readonly SymbolNode[]>
): { bindings: StaticBindingMap; importRefs: ImportReferenceRecord[] } {
  const directBindings = new Map<string, { targetFile: string; targetSymbol: string }>();
  const namespaceBindings = new Map<string, string>();
  const externalBindings = new Set<string>();
  const importRefs: ImportReferenceRecord[] = [];

  // Track namespace/default variable aliases per imported file so property reads (`utils.etag`)
  // count as referencing `etag` in the target module.
  const localAliasToTargetRef = new Map<string, ImportReferenceRecord>();
  const accessedPropsByAlias = new Map<string, Set<string>>();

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

  function addAliasTracking(localIdent: string, ref: ImportReferenceRecord): void {
    localAliasToTargetRef.set(localIdent, ref);
    if (!accessedPropsByAlias.has(localIdent)) {
      accessedPropsByAlias.set(localIdent, new Set());
    }
  }

  ts.forEachChild(sourceFile, (node) => {
    // ESM static imports
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const outcome = resolveImport(fromFile, node.moduleSpecifier.text);
      const clause = node.importClause;
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

      if (!outcome.resolved) {
        if (clause) {
          if (clause.name) {
            externalBindings.add(clause.name.text);
          }
          if (clause.namedBindings) {
            if (ts.isNamespaceImport(clause.namedBindings)) {
              externalBindings.add(clause.namedBindings.name.text);
            } else if (ts.isNamedImports(clause.namedBindings)) {
              for (const el of clause.namedBindings.elements) {
                externalBindings.add(el.name.text);
              }
            }
          }
        }
        return;
      }

      const targetFile = outcome.targetFile;
      if (!clause) {
        importRefs.push({
          fromFile,
          toFile: targetFile,
          importedNames: [],
          isTypeOnly: false,
          isNamespaceLike: false,
          accessedProperties: [],
          line
        });
        return;
      }

      const importedNames: string[] = [];
      let isNamespaceLike = false;
      const bindings = clause.namedBindings;
      const allNamedTypeOnly = Boolean(
        bindings &&
          ts.isNamedImports(bindings) &&
          bindings.elements.length > 0 &&
          bindings.elements.every((el) => el.isTypeOnly)
      );
      const isTypeOnly = clause.isTypeOnly || (!clause.name && allNamedTypeOnly);

      const ref: ImportReferenceRecord = {
        fromFile,
        toFile: targetFile,
        importedNames,
        isTypeOnly,
        isNamespaceLike: false,
        accessedProperties: [],
        line
      };

      if (clause.name) {
        importedNames.push("default");
        namespaceBindings.set(clause.name.text, targetFile);
        addAliasTracking(clause.name.text, ref);
        const defaultSym = findDefaultTargetSymbol(targetFile);
        if (defaultSym) {
          directBindings.set(clause.name.text, { targetFile, targetSymbol: defaultSym });
        }
      }
      if (bindings) {
        if (ts.isNamespaceImport(bindings)) {
          importedNames.push("*");
          isNamespaceLike = true;
          namespaceBindings.set(bindings.name.text, targetFile);
          addAliasTracking(bindings.name.text, ref);
        } else if (ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) {
            const imported = el.propertyName?.text ?? el.name.text;
            importedNames.push(imported);
            directBindings.set(el.name.text, { targetFile, targetSymbol: imported });
          }
        }
      }

      ref.isNamespaceLike = isNamespaceLike;
      importRefs.push(ref);
    }

    // ESM re-exports (`export { a } from './b'` / `export * from './b'`)
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const outcome = resolveImport(fromFile, node.moduleSpecifier.text);
      if (!outcome.resolved) {
        return;
      }
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      const importedNames: string[] = [];
      let isNamespaceLike = false;
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          importedNames.push(el.propertyName?.text ?? el.name.text);
        }
      } else {
        importedNames.push("*");
        isNamespaceLike = true;
      }
      importRefs.push({
        fromFile,
        toFile: outcome.targetFile,
        importedNames,
        isTypeOnly: node.isTypeOnly,
        isNamespaceLike,
        accessedProperties: [],
        line
      });
    }

    // Top-level CommonJS require bindings:
    //   const x = require('./y')
    //   const prop = require('./y').prop
    //   const { a, b } = require('./y')
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (!decl.initializer) {
          continue;
        }
        let call: ts.CallExpression | null = null;
        let accessedMember: string | null = null;

        if (ts.isCallExpression(decl.initializer)) {
          call = decl.initializer;
        } else if (
          ts.isPropertyAccessExpression(decl.initializer) &&
          ts.isCallExpression(decl.initializer.expression)
        ) {
          call = decl.initializer.expression;
          accessedMember = decl.initializer.name.text;
        }

        if (
          !call ||
          !ts.isIdentifier(call.expression) ||
          call.expression.text !== "require" ||
          !call.arguments[0] ||
          !ts.isStringLiteralLike(call.arguments[0])
        ) {
          continue;
        }

        const outcome = resolveImport(fromFile, call.arguments[0].text);
        const line = sourceFile.getLineAndCharacterOfPosition(call.getStart(sourceFile)).line + 1;
        if (!outcome.resolved) {
          if (ts.isIdentifier(decl.name)) {
            externalBindings.add(decl.name.text);
          } else if (ts.isObjectBindingPattern(decl.name)) {
            for (const el of decl.name.elements) {
              if (ts.isIdentifier(el.name)) {
                externalBindings.add(el.name.text);
              }
            }
          }
          continue;
        }

        const targetFile = outcome.targetFile;
        const importedNames: string[] = [];
        const ref: ImportReferenceRecord = {
          fromFile,
          toFile: targetFile,
          importedNames,
          isTypeOnly: false,
          isNamespaceLike: false,
          accessedProperties: [],
          line
        };

        if (accessedMember !== null) {
          importedNames.push(accessedMember);
          if (ts.isIdentifier(decl.name)) {
            directBindings.set(decl.name.text, { targetFile, targetSymbol: accessedMember });
          }
        } else if (ts.isIdentifier(decl.name)) {
          importedNames.push("default");
          ref.isNamespaceLike = true;
          namespaceBindings.set(decl.name.text, targetFile);
          addAliasTracking(decl.name.text, ref);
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
              importedNames.push(imported);
              directBindings.set(el.name.text, { targetFile, targetSymbol: imported });
            }
          }
        }

        importRefs.push(ref);
      }
    }
  });

  // Walk AST to collect:
  // 1) property reads on imported namespace/CJS aliases (e.g. `utils.etag`)
  // 2) property reads on this file's own `exports.<prop>` / `module.exports.<prop>` (e.g. `fn = exports.wetag` in compileETag)
  // 3) inline `require('./x').prop` calls and `module.exports = require('./x')` forwarding
  const selfExportReads = new Set<string>();
  const cjsSelfAliases = new Set<string>();

  function scanPropertyReads(node: ts.Node): void {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      // Detect `var app = exports = module.exports = {}` or `var x = require('./y')` anywhere in file
      let cur: ts.Expression = node.initializer;
      while (
        ts.isBinaryExpression(cur) &&
        cur.operatorToken.kind === ts.SyntaxKind.EqualsToken
      ) {
        if (
          ts.isPropertyAccessExpression(cur.left) &&
          ts.isIdentifier(cur.left.expression) &&
          cur.left.expression.text === "module" &&
          cur.left.name.text === "exports"
        ) {
          cjsSelfAliases.add(node.name.text);
        }
        cur = cur.right;
      }
      if (
        !ts.isSourceFile(node.parent.parent.parent) &&
        ts.isCallExpression(node.initializer) &&
        ts.isIdentifier(node.initializer.expression) &&
        node.initializer.expression.text === "require" &&
        node.initializer.arguments[0] &&
        ts.isStringLiteralLike(node.initializer.arguments[0])
      ) {
        const outcome = resolveImport(fromFile, node.initializer.arguments[0].text);
        if (outcome.resolved) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
          const ref: ImportReferenceRecord = {
            fromFile,
            toFile: outcome.targetFile,
            importedNames: ["default"],
            isTypeOnly: false,
            isNamespaceLike: true,
            accessedProperties: [],
            line
          };
          namespaceBindings.set(node.name.text, outcome.targetFile);
          addAliasTracking(node.name.text, ref);
          importRefs.push(ref);
        }
      }
    }

    if (ts.isPropertyAccessExpression(node)) {
      const parent = node.parent;
      const isAssignmentTarget =
        parent &&
        ts.isBinaryExpression(parent) &&
        parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        parent.left === node;

      if (ts.isIdentifier(node.expression)) {
        const baseName = node.expression.text;
        const propSet = accessedPropsByAlias.get(baseName);
        if (propSet) {
          propSet.add(node.name.text);
        }
        if (!isAssignmentTarget && (baseName === "exports" || cjsSelfAliases.has(baseName))) {
          selfExportReads.add(node.name.text);
        }
      } else if (
        !isAssignmentTarget &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "module" &&
        node.expression.name.text === "exports"
      ) {
        selfExportReads.add(node.name.text);
      } else if (
        ts.isCallExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "require" &&
        node.expression.arguments[0] &&
        ts.isStringLiteralLike(node.expression.arguments[0])
      ) {
        const outcome = resolveImport(fromFile, node.expression.arguments[0].text);
        if (outcome.resolved) {
          importRefs.push({
            fromFile,
            toFile: outcome.targetFile,
            importedNames: [node.name.text],
            isTypeOnly: false,
            isNamespaceLike: false,
            accessedProperties: [node.name.text],
            line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
          });
        }
      }
    }

    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      ts.isIdentifier(node.left.expression) &&
      node.left.expression.text === "module" &&
      node.left.name.text === "exports"
    ) {
      if (ts.isIdentifier(node.right)) {
        cjsSelfAliases.add(node.right.text);
      } else if (
        ts.isCallExpression(node.right) &&
        ts.isIdentifier(node.right.expression) &&
        node.right.expression.text === "require" &&
        node.right.arguments[0] &&
        ts.isStringLiteralLike(node.right.arguments[0])
      ) {
        const outcome = resolveImport(fromFile, node.right.arguments[0].text);
        if (outcome.resolved) {
          importRefs.push({
            fromFile,
            toFile: outcome.targetFile,
            importedNames: ["*"],
            isTypeOnly: false,
            isNamespaceLike: true,
            accessedProperties: [],
            line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
          });
        }
      }
    }
    ts.forEachChild(node, scanPropertyReads);
  }
  ts.forEachChild(sourceFile, scanPropertyReads);

  if (selfExportReads.size > 0) {
    importRefs.push({
      fromFile,
      toFile: fromFile,
      importedNames: [...selfExportReads].sort(compareStringsDeterministic),
      isTypeOnly: false,
      isNamespaceLike: false,
      accessedProperties: [...selfExportReads].sort(compareStringsDeterministic),
      line: 1
    });
  }

  for (const [alias, propSet] of accessedPropsByAlias.entries()) {
    const ref = localAliasToTargetRef.get(alias);
    if (ref && propSet.size > 0) {
      for (const p of [...propSet].sort(compareStringsDeterministic)) {
        if (!ref.accessedProperties.includes(p)) {
          ref.accessedProperties.push(p);
        }
      }
    }
  }

  return {
    bindings: { directBindings, namespaceBindings, externalBindings },
    importRefs
  };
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

function resolveCallsAndImportRefs(
  repoPath: string,
  scannedFiles: readonly ScannedFile[],
  compilerOptions: ts.CompilerOptions,
  resolveImport: (fromFile: string, specifier: string | null) => ResolveImportOutcome,
  symbolsByFile: ReadonlyMap<string, readonly SymbolNode[]>
): {
  callEdges: DependencyEdge[];
  externalOrBuiltinCallsCount: number;
  dynamicOrUnresolvedCallsCount: number;
  importReferences: ImportReferenceRecord[];
} {
  const { checker, absToRel, sourceFiles } = createInMemoryProgram(
    repoPath,
    scannedFiles,
    compilerOptions
  );

  const callEdges: DependencyEdge[] = [];
  const seenEdgeKeys = new Set<string>();
  const importReferences: ImportReferenceRecord[] = [];
  let externalOrBuiltinCallsCount = 0;
  let dynamicOrUnresolvedCallsCount = 0;

  for (const file of scannedFiles) {
    const absPosix = toPosixPath(resolve(repoPath, file.path));
    const sf = sourceFiles.get(absPosix);
    if (!sf) {
      continue;
    }

    const fileLines = file.content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const fileSymbols = symbolsByFile.get(file.path) ?? [];
    const { bindings, importRefs } = collectBindingsAndImportRefs(
      sf,
      file.path,
      resolveImport,
      symbolsByFile
    );
    importReferences.push(...importRefs);

    function inspectTypeCheckerTarget(
      expr: ts.Expression
    ):
      | { kind: "repo"; targetFile: string; targetSymbol: string }
      | { kind: "external-or-builtin" }
      | null {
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
          // Resolved to a lib.*.d.ts or node_modules declaration outside repo sources.
          return { kind: "external-or-builtin" };
        }
        const declLine =
          decl.getSourceFile().getLineAndCharacterOfPosition(decl.getStart()).line + 1;
        const targetSyms = symbolsByFile.get(targetFile) ?? [];
        const matched =
          targetSyms.find((s) => declLine >= s.startLine && declLine <= s.endLine) ??
          matchSymbolInFile(targetFile, resolvedSymbol.getName(), symbolsByFile);
        if (!matched) {
          return null;
        }
        return { kind: "repo", targetFile, targetSymbol: matched.name };
      } catch {
        return null;
      }
    }

    function isStaticExternalOrBuiltinCall(expr: ts.Expression): boolean {
      if (ts.isIdentifier(expr)) {
        return (
          bindings.externalBindings.has(expr.text) || JS_AND_NODE_GLOBALS.has(expr.text)
        );
      }
      if (ts.isPropertyAccessExpression(expr)) {
        let root: ts.Expression = expr.expression;
        while (ts.isPropertyAccessExpression(root)) {
          root = root.expression;
        }
        if (ts.isIdentifier(root)) {
          return (
            bindings.externalBindings.has(root.text) ||
            JS_AND_NODE_GLOBALS.has(root.text)
          );
        }
      }
      return false;
    }

    function visitCalls(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        const isRequire = ts.isIdentifier(expr) && expr.text === "require";
        const isDynImport = expr.kind === ts.SyntaxKind.ImportKeyword;

        if (!isRequire && !isDynImport) {
          const line = sf!.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          const snippet = (fileLines[line - 1] ?? "").trimEnd();
          let resolvedTarget: { targetFile: string; targetSymbol: string } | null = null;
          let method: "typechecker" | "static-binding" = "typechecker";
          let isExternalOrBuiltin = false;

          const tcMatch = inspectTypeCheckerTarget(expr);
          if (tcMatch?.kind === "repo") {
            resolvedTarget = {
              targetFile: tcMatch.targetFile,
              targetSymbol: tcMatch.targetSymbol
            };
            method = "typechecker";
          } else if (tcMatch?.kind === "external-or-builtin") {
            isExternalOrBuiltin = true;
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
            } else if (isStaticExternalOrBuiltinCall(expr)) {
              isExternalOrBuiltin = true;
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
            } else if (isStaticExternalOrBuiltinCall(expr)) {
              isExternalOrBuiltin = true;
            }
          } else if (isStaticExternalOrBuiltinCall(expr)) {
            isExternalOrBuiltin = true;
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
                isTypeOnly: false,
                resolutionMethod: method
              });
            }
          } else if (isExternalOrBuiltin) {
            externalOrBuiltinCallsCount += 1;
          } else {
            dynamicOrUnresolvedCallsCount += 1;
          }
        }
      }

      ts.forEachChild(node, visitCalls);
    }

    ts.forEachChild(sf, visitCalls);
  }

  return {
    callEdges,
    externalOrBuiltinCallsCount,
    dynamicOrUnresolvedCallsCount,
    importReferences
  };
}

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
function findImportCycles(
  fileNodes: readonly FileNode[],
  importEdges: readonly DependencyEdge[]
): { cycles: CycleRecord[]; runtimeCycleCount: number; typeOnlyCycleCount: number } {
  const roleByFile = new Map<string, FileRole>(fileNodes.map((f) => [f.path, f.role]));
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
    if (roleByFile.get(edge.fromFile) !== "source" || roleByFile.get(edge.toFile) !== "source") {
      continue;
    }
    const key = `${edge.fromFile}->${edge.toFile}`;

    const fullList = fullAdj.get(edge.fromFile);
    if (fullList && !fullList.includes(edge.toFile)) {
      fullList.push(edge.toFile);
    }
    if (!anyEdgeLookup.has(key) || (!edge.isTypeOnly && anyEdgeLookup.get(key)?.isTypeOnly)) {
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
          const edge = hasRuntime ? runtimeEdgeLookup.get(hopKey) : anyEdgeLookup.get(hopKey);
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

  const runtimeCycleCount = cycles.filter((c) => c.cycleKind === "runtime").length;
  const typeOnlyCycleCount = cycles.filter((c) => c.cycleKind === "type-only").length;

  return { cycles, runtimeCycleCount, typeOnlyCycleCount };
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
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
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
          a.startLine - b.startLine || compareStringsDeterministic(a.name, b.name)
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
          parent && ts.isPropertyAccessExpression(parent) && parent.name === node;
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
        exportDeclCounts.set(exp.name, (exportDeclCounts.get(exp.name) ?? 0) + 1);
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
        const edgeKey = `${pf.path}->${outcome.targetFile}@${imp.line}:${imp.isTypeOnly ? "type" : "rt"}`;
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

  // Resolve call edges via TypeChecker + explicit static bindings and split unresolved calls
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
    unresolvedCallsCount: externalOrBuiltinCallsCount + dynamicOrUnresolvedCallsCount,
    callResolutionNote: DEFAULT_CALL_RESOLUTION_NOTE,
    crossRoleImportEdges,
    crossRoleBreakdown
  };
}
