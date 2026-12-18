import ts from "typescript";
import type { ResolveImportOutcome } from "./resolver.js";
import { compareStringsDeterministic } from "./scanner.js";
import type { ImportReferenceRecord, SymbolNode } from "./types.js";

export interface StaticBindingMap {
  directBindings: Map<string, { targetFile: string; targetSymbol: string }>;
  namespaceBindings: Map<string, string>;
  externalBindings: Set<string>;
}

export function collectBindingsAndImportRefs(
  sourceFile: ts.SourceFile,
  fromFile: string,
  resolveImport: (
    fromFile: string,
    specifier: string | null
  ) => ResolveImportOutcome,
  symbolsByFile: ReadonlyMap<string, readonly SymbolNode[]>
): { bindings: StaticBindingMap; importRefs: ImportReferenceRecord[] } {
  const directBindings = new Map<
    string,
    { targetFile: string; targetSymbol: string }
  >();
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
      directBindings.set(sym.name, {
        targetFile: fromFile,
        targetSymbol: sym.name
      });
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
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const outcome = resolveImport(fromFile, node.moduleSpecifier.text);
      const clause = node.importClause;
      const line =
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
          .line + 1;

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
      const isTypeOnly =
        clause.isTypeOnly || (!clause.name && allNamedTypeOnly);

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
          directBindings.set(clause.name.text, {
            targetFile,
            targetSymbol: defaultSym
          });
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
            directBindings.set(el.name.text, {
              targetFile,
              targetSymbol: imported
            });
          }
        }
      }

      ref.isNamespaceLike = isNamespaceLike;
      importRefs.push(ref);
    }

    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const outcome = resolveImport(fromFile, node.moduleSpecifier.text);
      if (!outcome.resolved) {
        return;
      }
      const line =
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
          .line + 1;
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
        const line =
          sourceFile.getLineAndCharacterOfPosition(call.getStart(sourceFile))
            .line + 1;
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
            directBindings.set(decl.name.text, {
              targetFile,
              targetSymbol: accessedMember
            });
          }
        } else if (ts.isIdentifier(decl.name)) {
          importedNames.push("default");
          ref.isNamespaceLike = true;
          namespaceBindings.set(decl.name.text, targetFile);
          addAliasTracking(decl.name.text, ref);
          const defaultSym = findDefaultTargetSymbol(targetFile);
          if (defaultSym) {
            directBindings.set(decl.name.text, {
              targetFile,
              targetSymbol: defaultSym
            });
          }
        } else if (ts.isObjectBindingPattern(decl.name)) {
          for (const el of decl.name.elements) {
            if (ts.isIdentifier(el.name)) {
              const imported =
                el.propertyName && ts.isIdentifier(el.propertyName)
                  ? el.propertyName.text
                  : el.name.text;
              importedNames.push(imported);
              directBindings.set(el.name.text, {
                targetFile,
                targetSymbol: imported
              });
            }
          }
        }

        importRefs.push(ref);
      }
    }
  });

  const selfExportReads = new Set<string>();
  const cjsSelfAliases = new Set<string>();

  function scanPropertyReads(node: ts.Node): void {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer
    ) {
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
        const outcome = resolveImport(
          fromFile,
          node.initializer.arguments[0].text
        );
        if (outcome.resolved) {
          const line =
            sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
              .line + 1;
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
        if (
          !isAssignmentTarget &&
          (baseName === "exports" || cjsSelfAliases.has(baseName))
        ) {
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
        const outcome = resolveImport(
          fromFile,
          node.expression.arguments[0].text
        );
        if (outcome.resolved) {
          importRefs.push({
            fromFile,
            toFile: outcome.targetFile,
            importedNames: [node.name.text],
            isTypeOnly: false,
            isNamespaceLike: false,
            accessedProperties: [node.name.text],
            line:
              sourceFile.getLineAndCharacterOfPosition(
                node.getStart(sourceFile)
              ).line + 1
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
            line:
              sourceFile.getLineAndCharacterOfPosition(
                node.getStart(sourceFile)
              ).line + 1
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

export function matchSymbolInFile(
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

export function findEnclosingSymbol(
  line: number,
  fileSymbols: readonly SymbolNode[]
): SymbolNode | undefined {
  let best: SymbolNode | undefined;
  for (const sym of fileSymbols) {
    if (line >= sym.startLine && line <= sym.endLine) {
      if (
        !best ||
        sym.endLine - sym.startLine < best.endLine - best.startLine
      ) {
        best = sym;
      }
    }
  }
  return best;
}
