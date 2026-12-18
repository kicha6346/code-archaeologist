import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { toScriptKind } from "./complexity.js";
import {
  collectBindingsAndImportRefs,
  findEnclosingSymbol,
  matchSymbolInFile
} from "./graph-bindings.js";
import type { ResolveImportOutcome } from "./resolver.js";
import { toPosixPath } from "./scanner.js";
import type {
  DependencyEdge,
  ImportReferenceRecord,
  ScannedFile,
  SymbolNode
} from "./types.js";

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

// Cache TypeScript's built-in lib.*.d.ts ASTs across repeated calls in test suites.
const LIB_SOURCE_FILE_CACHE = new Map<string, ts.SourceFile>();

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

export function resolveCallsAndImportRefs(
  repoPath: string,
  scannedFiles: readonly ScannedFile[],
  compilerOptions: ts.CompilerOptions,
  resolveImport: (
    fromFile: string,
    specifier: string | null
  ) => ResolveImportOutcome,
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

    const fileLines = file.content
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n");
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
        const decl =
          resolvedSymbol.valueDeclaration ?? resolvedSymbol.declarations?.[0];
        if (!decl) {
          return null;
        }
        const declSource = toPosixPath(decl.getSourceFile().fileName);
        const targetFile =
          absToRel.get(declSource) ?? absToRel.get(declSource.toLowerCase());
        if (!targetFile) {
          return { kind: "external-or-builtin" };
        }
        const declLine =
          decl.getSourceFile().getLineAndCharacterOfPosition(decl.getStart())
            .line + 1;
        const targetSyms = symbolsByFile.get(targetFile) ?? [];
        const matched =
          targetSyms.find(
            (s) => declLine >= s.startLine && declLine <= s.endLine
          ) ??
          matchSymbolInFile(
            targetFile,
            resolvedSymbol.getName(),
            symbolsByFile
          );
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
          bindings.externalBindings.has(expr.text) ||
          JS_AND_NODE_GLOBALS.has(expr.text)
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
          const line =
            sf!.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          const snippet = (fileLines[line - 1] ?? "").trimEnd();
          let resolvedTarget: {
            targetFile: string;
            targetSymbol: string;
          } | null = null;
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
              const matched = matchSymbolInFile(
                nsFile,
                expr.name.text,
                symbolsByFile
              );
              if (matched) {
                resolvedTarget = {
                  targetFile: nsFile,
                  targetSymbol: matched.name
                };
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
