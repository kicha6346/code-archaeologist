import ts from "typescript";
import type { FileRole, SourceLanguage } from "./types.js";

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

  if (
    TEST_FILE_PATTERN.test(fileName) ||
    dirParts.some((d) => TEST_DIR_PATTERN.test(d))
  ) {
    return "test";
  }
  if (dirParts.some((d) => EXAMPLE_DIR_PATTERN.test(d))) {
    return "example";
  }
  if (
    CONFIG_FILE_PATTERN.test(fileName) ||
    dirParts.some((d) => CONFIG_DIR_PATTERN.test(d))
  ) {
    return "config";
  }
  return "source";
}

export function toScriptKind(language: SourceLanguage): ts.ScriptKind {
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

export function hasExportModifier(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return Boolean(
    modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)
  );
}

export function hasDefaultModifier(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return Boolean(
    modifiers?.some((mod) => mod.kind === ts.SyntaxKind.DefaultKeyword)
  );
}

export function getLineNumber(sourceFile: ts.SourceFile, pos: number): number {
  return sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
}

export function getSnippetLines(
  lines: readonly string[],
  startLine: number,
  endLine: number = startLine
): string {
  const clampedStart = Math.max(1, startLine);
  const clampedEnd = Math.min(lines.length, Math.max(clampedStart, endLine));
  return lines.slice(clampedStart - 1, clampedEnd).join("\n").trimEnd();
}

export function isFunctionLikeInitializer(
  expr: ts.Expression | undefined
): boolean {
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
