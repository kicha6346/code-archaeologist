import { posix } from "node:path";
import ts from "typescript";
import type {
  AnalysisWarning,
  FileRole,
  ParsedFile,
  RawCallRecord,
  RawExportRecord,
  RawImportRecord,
  RawSymbolRecord,
  ScannedFile,
  SourceLanguage
} from "./types.js";

const TEST_DIR_PATTERN =
  /^(test|tests|__tests__|__mocks__|spec|specs|runtime-tests|e2e|integration-tests)$/i;
const EXAMPLE_DIR_PATTERN =
  /^(example|examples|demo|demos|sample|samples|benchmark|benchmarks|perf-measures)$/i;
const CONFIG_DIR_PATTERN = /^(build|scripts|config)$/i;
const TEST_FILE_PATTERN = /\.(test|spec)\.(ts|tsx|js|jsx)$/i;
const CONFIG_FILE_PATTERN = /(^\..*|\.(config|rc))\.(ts|tsx|js|jsx)$/i;

/**
 * Tags a repository-relative POSIX path with its architectural role so
 * findings focus on `source` files while `test`/`example` files remain
 * visible as dependents in change impact analysis.
 */
export function classifyFileRole(relPath: string): FileRole {
  const parts = relPath.split("/");
  const fileName = parts[parts.length - 1] ?? "";
  const dirParts = parts.slice(0, -1);

  if (TEST_FILE_PATTERN.test(fileName) || dirParts.some((d) => TEST_DIR_PATTERN.test(d))) {
    return "test";
  }
  if (dirParts.some((d) => EXAMPLE_DIR_PATTERN.test(d))) {
    return "example";
  }
  if (CONFIG_FILE_PATTERN.test(fileName) || dirParts.some((d) => CONFIG_DIR_PATTERN.test(d))) {
    return "config";
  }
  return "source";
}

function toScriptKind(language: SourceLanguage): ts.ScriptKind {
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

function hasExportModifier(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return Boolean(modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword));
}

function hasDefaultModifier(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return Boolean(modifiers?.some((mod) => mod.kind === ts.SyntaxKind.DefaultKeyword));
}

function getLineNumber(sourceFile: ts.SourceFile, pos: number): number {
  return sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
}

function getSnippetLines(
  lines: readonly string[],
  startLine: number,
  endLine: number = startLine
): string {
  const clampedStart = Math.max(1, startLine);
  const clampedEnd = Math.min(lines.length, Math.max(clampedStart, endLine));
  return lines.slice(clampedStart - 1, clampedEnd).join("\n").trimEnd();
}

function isFunctionLikeInitializer(expr: ts.Expression | undefined): boolean {
  if (!expr) {
    return false;
  }
  return (
    ts.isArrowFunction(expr) ||
    ts.isFunctionExpression(expr) ||
    ts.isClassExpression(expr)
  );
}

export function computeAstBranchComplexity(rootNode: ts.Node): number {
  let complexity = 1;

  function visit(node: ts.Node): void {
    switch (node.kind) {
      case ts.SyntaxKind.IfStatement:
      case ts.SyntaxKind.ForStatement:
      case ts.SyntaxKind.ForInStatement:
      case ts.SyntaxKind.ForOfStatement:
      case ts.SyntaxKind.WhileStatement:
      case ts.SyntaxKind.DoStatement:
      case ts.SyntaxKind.CaseClause:
      case ts.SyntaxKind.CatchClause:
      case ts.SyntaxKind.ConditionalExpression:
        complexity += 1;
        break;
      case ts.SyntaxKind.BinaryExpression: {
        const op = (node as ts.BinaryExpression).operatorToken.kind;
        if (
          op === ts.SyntaxKind.AmpersandAmpersandToken ||
          op === ts.SyntaxKind.BarBarToken ||
          op === ts.SyntaxKind.QuestionQuestionToken
        ) {
          complexity += 1;
        }
        break;
      }
    }
    ts.forEachChild(node, visit);
  }

  ts.forEachChild(rootNode, visit);
  return complexity;
}

function computeComplexity(sourceFile: ts.SourceFile): number {
  return computeAstBranchComplexity(sourceFile);
}

export interface ParseFileOutput {
  parsed: ParsedFile;
  warnings: AnalysisWarning[];
}

/**
 * Parses one scanned JS/TS file using the TypeScript Compiler API.
 * Syntax errors are captured as warnings rather than thrown exceptions because
 * TypeScript's parser produces a recoverable AST even for broken syntax.
 */
export function parseSourceFile(file: ScannedFile): ParseFileOutput {
  const sourceFile = ts.createSourceFile(
    file.path,
    file.content,
    ts.ScriptTarget.Latest,
    true,
    toScriptKind(file.language)
  );

  const lines = file.content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const warnings: AnalysisWarning[] = [];

  // TypeScript attaches parseDiagnostics internally on SourceFile.
  const parseDiagnostics = (
    sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.DiagnosticWithLocation[] }
  ).parseDiagnostics;
  if (parseDiagnostics && parseDiagnostics.length > 0) {
    const first = parseDiagnostics[0];
    if (first) {
      const line = getLineNumber(sourceFile, first.start);
      const msgText = ts.flattenDiagnosticMessageText(first.messageText, " ");
      warnings.push({
        code: "SYNTAX_ERROR",
        file: file.path,
        message: `${file.path}:${line} syntax error (${parseDiagnostics.length} total): ${msgText}`
      });
    }
  }

  const imports: RawImportRecord[] = [];
  const exportsList: RawExportRecord[] = [];
  const symbols: RawSymbolRecord[] = [];
  const calls: RawCallRecord[] = [];
  // Tracks local variable aliases bound to `module.exports` or `exports` (e.g. `var app = exports = module.exports = {}` or `module.exports = req`).
  const cjsExportAliases = new Set<string>();
  // Tracks `var x = require('./y')` so `module.exports = x` can be recognized as a forwarding re-export.
  const localRequireIdentifiers = new Map<string, string>();

  function extractRequireSpecifier(expr: ts.Expression | undefined): string | null {
    if (!expr || !ts.isCallExpression(expr)) {
      return null;
    }
    if (ts.isIdentifier(expr.expression) && expr.expression.text === "require") {
      const arg = expr.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) {
        return arg.text;
      }
    }
    return null;
  }

  const folderRaw = posix.dirname(file.path);
  const folder = folderRaw === "." ? "." : folderRaw;

  function collectCjsAliasesFromChain(expr: ts.Expression): string[] {
    const names: string[] = [];
    let current: ts.Expression = expr;
    while (
      ts.isBinaryExpression(current) &&
      current.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      if (ts.isIdentifier(current.left) && current.left.text !== "exports") {
        names.push(current.left.text);
      }
      current = current.right;
    }
    return names;
  }

  function containsModuleExportsAssignment(expr: ts.Expression): boolean {
    let current: ts.Expression = expr;
    while (
      ts.isBinaryExpression(current) &&
      current.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      if (
        ts.isPropertyAccessExpression(current.left) &&
        ts.isIdentifier(current.left.expression) &&
        current.left.expression.text === "module" &&
        current.left.name.text === "exports"
      ) {
        return true;
      }
      current = current.right;
    }
    return false;
  }

  function recordSymbol(
    name: string,
    kind: RawSymbolRecord["kind"],
    node: ts.Node,
    exported: boolean
  ): void {
    const startLine = getLineNumber(sourceFile, node.getStart(sourceFile));
    const endLine = Math.max(startLine, getLineNumber(sourceFile, node.getEnd()));
    symbols.push({ name, kind, startLine, endLine, exported });
  }

  function visitNode(node: ts.Node, currentClass?: string, currentSymbol?: string): void {
    // 1. ESM imports: import x, { y } from 'mod' | import 'mod'
    if (ts.isImportDeclaration(node)) {
      const line = getLineNumber(sourceFile, node.getStart(sourceFile));
      const snippet = getSnippetLines(lines, line);
      const specifier = ts.isStringLiteral(node.moduleSpecifier)
        ? node.moduleSpecifier.text
        : null;
      const importedNames: string[] = [];
      let isTypeOnly = false;

      if (node.importClause) {
        if (node.importClause.name) {
          importedNames.push("default");
        }
        const bindings = node.importClause.namedBindings;
        let allNamedTypeOnly = false;
        if (bindings) {
          if (ts.isNamespaceImport(bindings)) {
            importedNames.push("*");
          } else if (ts.isNamedImports(bindings)) {
            allNamedTypeOnly =
              bindings.elements.length > 0 &&
              bindings.elements.every((el) => el.isTypeOnly);
            for (const element of bindings.elements) {
              importedNames.push(element.propertyName?.text ?? element.name.text);
            }
          }
        }
        isTypeOnly =
          node.importClause.isTypeOnly ||
          (!node.importClause.name && allNamedTypeOnly);
      }

      imports.push({
        specifier,
        style: "esm-static",
        importedNames,
        isTypeOnly,
        isDynamicExpression: specifier === null,
        line,
        snippet
      });
    }

    // 2. ESM export declarations: export { a } from './b', export * from './b'
    if (ts.isExportDeclaration(node)) {
      const line = getLineNumber(sourceFile, node.getStart(sourceFile));
      const snippet = getSnippetLines(lines, line);
      const specifier =
        node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
          ? node.moduleSpecifier.text
          : null;

      const exportedNames: string[] = [];
      const allReexportsTypeOnly = Boolean(
        node.exportClause &&
          ts.isNamedExports(node.exportClause) &&
          node.exportClause.elements.length > 0 &&
          node.exportClause.elements.every((el) => el.isTypeOnly)
      );
      const declTypeOnly = node.isTypeOnly || allReexportsTypeOnly;

      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          const exportedName = el.name.text;
          exportedNames.push(el.propertyName?.text ?? el.name.text);
          const record: RawExportRecord = {
            name: exportedName,
            style: specifier ? "esm-reexport" : "esm-named",
            isTypeOnly: node.isTypeOnly || el.isTypeOnly,
            line,
            snippet
          };
          if (specifier !== null) {
            record.sourceSpecifier = specifier;
          }
          exportsList.push(record);
        }
      } else if (!node.exportClause) {
        const record: RawExportRecord = {
          name: "*",
          style: "esm-reexport-all",
          isTypeOnly: node.isTypeOnly,
          line,
          snippet
        };
        if (specifier !== null) {
          record.sourceSpecifier = specifier;
        }
        exportsList.push(record);
      }

      if (specifier !== null) {
        imports.push({
          specifier,
          style: "esm-reexport",
          importedNames: exportedNames.length > 0 ? exportedNames : ["*"],
          isTypeOnly: declTypeOnly,
          isDynamicExpression: false,
          line,
          snippet
        });
      }
    }

    // 3. export default <expr>
    if (ts.isExportAssignment(node)) {
      const line = getLineNumber(sourceFile, node.getStart(sourceFile));
      exportsList.push({
        name: "default",
        style: "esm-default",
        isTypeOnly: false,
        line,
        snippet: getSnippetLines(lines, line)
      });
    }

    // 4. Functions
    if (ts.isFunctionDeclaration(node)) {
      const line = getLineNumber(sourceFile, node.getStart(sourceFile));
      const exported = ts.isSourceFile(node.parent) && hasExportModifier(node);
      const isDefault = ts.isSourceFile(node.parent) && hasDefaultModifier(node);
      const name = node.name?.text ?? (isDefault ? "default" : "<anonymous>");

      recordSymbol(name, "function", node, exported);

      if (exported) {
        exportsList.push({
          name: isDefault ? "default" : name,
          style: isDefault ? "esm-default" : "esm-named",
          isTypeOnly: false,
          line,
          snippet: getSnippetLines(lines, line)
        });
      }

      if (node.body) {
        ts.forEachChild(node.body, (child) => visitNode(child, currentClass, name));
      }
      return;
    }

    // 5. Classes and methods
    if (ts.isClassDeclaration(node)) {
      const line = getLineNumber(sourceFile, node.getStart(sourceFile));
      const exported = ts.isSourceFile(node.parent) && hasExportModifier(node);
      const isDefault = ts.isSourceFile(node.parent) && hasDefaultModifier(node);
      const className = node.name?.text ?? (isDefault ? "default" : "<anonymous>");

      recordSymbol(className, "class", node, exported);

      if (exported) {
        exportsList.push({
          name: isDefault ? "default" : className,
          style: isDefault ? "esm-default" : "esm-named",
          isTypeOnly: false,
          line,
          snippet: getSnippetLines(lines, line)
        });
      }

      for (const member of node.members) {
        visitNode(member, className, className);
      }
      return;
    }

    if (ts.isMethodDeclaration(node)) {
      const methodName = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)
        ? node.name.text
        : node.name.getText(sourceFile);
      const qualified = currentClass ? `${currentClass}.${methodName}` : methodName;
      recordSymbol(qualified, "method", node, false);
      if (node.body) {
        ts.forEachChild(node.body, (child) => visitNode(child, currentClass, qualified));
      }
      return;
    }

    // 6. Exported TypeScript interfaces / type aliases / enums (module top-level only, not namespace members)
    if (
      ts.isSourceFile(node.parent) &&
      (ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node)) &&
      hasExportModifier(node)
    ) {
      const line = getLineNumber(sourceFile, node.getStart(sourceFile));
      exportsList.push({
        name: node.name.text,
        style: "esm-named",
        isTypeOnly: !ts.isEnumDeclaration(node),
        line,
        snippet: getSnippetLines(lines, line)
      });
    }

    // 7. Variable statements (exported variables, top-level arrow/function expressions)
    if (ts.isVariableStatement(node)) {
      const isTopLevel = ts.isSourceFile(node.parent);
      const exported = isTopLevel && hasExportModifier(node);
      const line = getLineNumber(sourceFile, node.getStart(sourceFile));

      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          const varName = decl.name.text;
          if (decl.initializer && containsModuleExportsAssignment(decl.initializer)) {
            cjsExportAliases.add(varName);
            for (const chained of collectCjsAliasesFromChain(decl.initializer)) {
              cjsExportAliases.add(chained);
            }
          }
          if (isTopLevel && decl.initializer) {
            const reqSpec = extractRequireSpecifier(decl.initializer);
            if (reqSpec !== null) {
              localRequireIdentifiers.set(varName, reqSpec);
            }
          }
          if (exported) {
            exportsList.push({
              name: varName,
              style: "esm-named",
              isTypeOnly: false,
              line,
              snippet: getSnippetLines(lines, line)
            });
          }
          if (isTopLevel && (exported || isFunctionLikeInitializer(decl.initializer))) {
            recordSymbol(
              varName,
              isFunctionLikeInitializer(decl.initializer) ? "function" : "variable",
              decl,
              exported
            );
          }
          if (decl.initializer) {
            visitNode(decl.initializer, currentClass, isTopLevel ? varName : currentSymbol);
          }
          continue;
        }
        if (decl.initializer) {
          visitNode(decl.initializer, currentClass, currentSymbol);
        }
      }
      return;
    }

    // 8. CommonJS exports: module.exports = ... | module.exports.foo = ... | exports.foo = ... | alias.foo = ...
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = node.left;
      const line = getLineNumber(sourceFile, node.getStart(sourceFile));
      const snippet = getSnippetLines(lines, line);

      if (ts.isPropertyAccessExpression(left)) {
        const targetObj = left.expression;
        const propName = left.name.text;

        // module.exports = ...
        if (
          ts.isIdentifier(targetObj) &&
          targetObj.text === "module" &&
          propName === "exports"
        ) {
          if (ts.isObjectLiteralExpression(node.right)) {
            if (node.right.properties.length === 0) {
              exportsList.push({
                name: "default",
                style: "cjs-module-exports",
                isTypeOnly: false,
                line,
                snippet
              });
            } else {
              for (const prop of node.right.properties) {
                if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
                  const name = prop.name.getText(sourceFile);
                  const propLine = getLineNumber(sourceFile, prop.getStart(sourceFile));
                  exportsList.push({
                    name,
                    style: "cjs-named-export",
                    isTypeOnly: false,
                    line: propLine,
                    snippet: getSnippetLines(lines, propLine)
                  });
                }
              }
            }
          } else {
            const directReqSpec = extractRequireSpecifier(node.right);
            const aliasedReqSpec = ts.isIdentifier(node.right)
              ? localRequireIdentifiers.get(node.right.text) ?? null
              : null;
            const forwardedSpec = directReqSpec ?? aliasedReqSpec;

            if (forwardedSpec !== null) {
              exportsList.push({
                name: "*",
                style: "cjs-reexport",
                isTypeOnly: false,
                sourceSpecifier: forwardedSpec,
                line,
                snippet
              });
            } else {
              if (ts.isIdentifier(node.right)) {
                cjsExportAliases.add(node.right.text);
              }
              const exportedName = ts.isIdentifier(node.right)
                ? node.right.text
                : "default";
              exportsList.push({
                name: exportedName,
                style: "cjs-module-exports",
                isTypeOnly: false,
                line,
                snippet
              });
            }
          }
        } else if (ts.isIdentifier(targetObj) && targetObj.text === "exports") {
          // exports.foo = ...
          exportsList.push({
            name: propName,
            style: "cjs-named-export",
            isTypeOnly: false,
            line,
            snippet
          });
          if (isFunctionLikeInitializer(node.right)) {
            recordSymbol(propName, "function", node.right, true);
          }
        } else if (
          ts.isPropertyAccessExpression(targetObj) &&
          ts.isIdentifier(targetObj.expression) &&
          targetObj.expression.text === "module" &&
          targetObj.name.text === "exports"
        ) {
          // module.exports.foo = ...
          exportsList.push({
            name: propName,
            style: "cjs-named-export",
            isTypeOnly: false,
            line,
            snippet
          });
          if (isFunctionLikeInitializer(node.right)) {
            recordSymbol(propName, "function", node.right, true);
          }
        } else if (
          ts.isIdentifier(targetObj) &&
          cjsExportAliases.has(targetObj.text)
        ) {
          // alias.foo = ... where `alias` is bound to `module.exports` / `exports`
          exportsList.push({
            name: propName,
            style: "cjs-named-export",
            isTypeOnly: false,
            line,
            snippet
          });
          if (isFunctionLikeInitializer(node.right)) {
            recordSymbol(`${targetObj.text}.${propName}`, "method", node.right, true);
            ts.forEachChild(node.right, (child) =>
              visitNode(child, targetObj.text, `${targetObj.text}.${propName}`)
            );
            return;
          }
        }
      }
    }

    // 9. Call expressions: require('x'), import('x'), and general function/method calls
    if (ts.isCallExpression(node)) {
      const line = getLineNumber(sourceFile, node.getStart(sourceFile));
      const snippet = getSnippetLines(lines, line);

      // Dynamic import('...')
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const arg = node.arguments[0];
        const specifier = arg && ts.isStringLiteralLike(arg) ? arg.text : null;
        imports.push({
          specifier,
          style: "esm-dynamic",
          importedNames: [],
          isTypeOnly: false,
          isDynamicExpression: specifier === null,
          line,
          snippet
        });
      } else if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
        const arg = node.arguments[0];
        const specifier = arg && ts.isStringLiteralLike(arg) ? arg.text : null;
        imports.push({
          specifier,
          style: "cjs-require",
          importedNames: [],
          isTypeOnly: false,
          isDynamicExpression: specifier === null,
          line,
          snippet
        });
      } else if (ts.isIdentifier(node.expression)) {
        const callRecord: RawCallRecord = {
          calleeName: node.expression.text,
          line,
          snippet
        };
        if (currentSymbol !== undefined) {
          callRecord.enclosingSymbol = currentSymbol;
        }
        calls.push(callRecord);
      } else if (ts.isPropertyAccessExpression(node.expression)) {
        const receiver = ts.isIdentifier(node.expression.expression)
          ? node.expression.expression.text
          : undefined;
        const callRecord: RawCallRecord = {
          calleeName: node.expression.name.text,
          line,
          snippet
        };
        if (receiver !== undefined) {
          callRecord.receiverName = receiver;
        }
        if (currentSymbol !== undefined) {
          callRecord.enclosingSymbol = currentSymbol;
        }
        calls.push(callRecord);
      }
    }

    ts.forEachChild(node, (child) => visitNode(child, currentClass, currentSymbol));
  }

  ts.forEachChild(sourceFile, (child) => visitNode(child));

  return {
    parsed: {
      path: file.path,
      folder,
      role: classifyFileRole(file.path),
      language: file.language,
      lineCount: file.lineCount,
      complexity: computeComplexity(sourceFile),
      imports,
      exports: exportsList,
      symbols,
      calls
    },
    warnings
  };
}
