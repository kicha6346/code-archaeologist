import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, posix, resolve } from "node:path";
import ts from "typescript";
import { compareStringsDeterministic, toPosixPath } from "./scanner.js";
import type { AnalysisWarning, ScannedFile, UnresolvedImportReason } from "./types.js";

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx"] as const;

const TS_JS_EQUIVALENTS: Record<string, readonly string[]> = {
  ".js": [".ts", ".tsx", ".js"],
  ".jsx": [".tsx", ".jsx"],
  ".mjs": [".mts", ".mjs"],
  ".cjs": [".cts", ".cjs"]
};

const BUILTIN_SET = new Set<string>([
  ...builtinModules,
  ...builtinModules.map((m) => (m.startsWith("node:") ? m.slice(5) : `node:${m}`))
]);

export interface PackageEntryConfig {
  packageName: string | null;
  entryPoints: Map<string, string>; // repo-relative posix file -> reason
  exportSubpathTargets: Map<string, string>; // "./request" -> "src/request.ts"
}

export interface TsConfigInfo {
  compilerOptions: ts.CompilerOptions;
  outDir: string | null;
  rootDir: string | null;
  warnings: AnalysisWarning[];
}

export type ResolveImportOutcome =
  | { resolved: true; targetFile: string }
  | { resolved: false; reason: UnresolvedImportReason; ignoredAsset?: boolean };

function normalizeRelativePosix(baseDir: string, target: string): string {
  const joined = baseDir === "." ? target : `${baseDir}/${target}`;
  return posix.normalize(joined);
}

function tryResolveInFileSet(
  candidatePosix: string,
  fileSet: ReadonlySet<string>
): string | null {
  const clean = candidatePosix.replace(/^\.\//, "");
  if (fileSet.has(clean)) {
    return clean;
  }

  // Handle TS ESM convention: import "./foo.js" -> "foo.ts" / "foo.tsx"
  const extMatch = clean.match(/(\.[^./]+)$/);
  if (extMatch && extMatch[1]) {
    const ext = extMatch[1].toLowerCase();
    const stem = clean.slice(0, -ext.length);
    const equivalents = TS_JS_EQUIVALENTS[ext];
    if (equivalents) {
      for (const altExt of equivalents) {
        const alt = `${stem}${altExt}`;
        if (fileSet.has(alt)) {
          return alt;
        }
      }
    }
  }

  // Extensionless file resolution: "./foo" -> "./foo.ts", ...
  for (const ext of SOURCE_EXTENSIONS) {
    const withExt = `${clean}${ext}`;
    if (fileSet.has(withExt)) {
      return withExt;
    }
  }

  // Directory index resolution: "./lib/middleware" -> "./lib/middleware/index.js"
  for (const ext of SOURCE_EXTENSIONS) {
    const indexCandidate = `${clean}/index${ext}`;
    if (fileSet.has(indexCandidate)) {
      return indexCandidate;
    }
  }

  return null;
}

function mapBuildPathToSource(
  targetRaw: string,
  outDir: string | null,
  rootDir: string | null,
  fileSet: ReadonlySet<string>
): string | null {
  const cleaned = toPosixPath(targetRaw).replace(/^\.\//, "");
  const direct = tryResolveInFileSet(cleaned, fileSet);
  if (direct) {
    return direct;
  }

  const outPrefix = outDir ? `${outDir.replace(/^\.\//, "").replace(/\/$/, "")}/` : "dist/";
  const rootPrefix = rootDir ? `${rootDir.replace(/^\.\//, "").replace(/\/$/, "")}/` : "src/";

  if (cleaned.startsWith(outPrefix)) {
    const swapped = `${rootPrefix}${cleaned.slice(outPrefix.length)}`;
    const mapped = tryResolveInFileSet(swapped, fileSet);
    if (mapped) {
      return mapped;
    }
  }

  if (cleaned.startsWith("dist/")) {
    const swapped = `src/${cleaned.slice("dist/".length)}`;
    const mapped = tryResolveInFileSet(swapped, fileSet);
    if (mapped) {
      return mapped;
    }
  }

  return null;
}

export function loadTsConfigInfo(repoPath: string): TsConfigInfo {
  const warnings: AnalysisWarning[] = [];
  const candidates = ["tsconfig.json", "tsconfig.build.json", "tsconfig.base.json"];
  let mergedOptions: ts.CompilerOptions = {
    allowJs: true,
    checkJs: false,
    target: ts.ScriptTarget.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler
  };
  let outDir: string | null = null;
  let rootDir: string | null = null;

  for (const configFileName of candidates) {
    const fullConfigPath = join(repoPath, configFileName);
    if (!existsSync(fullConfigPath)) {
      continue;
    }
    try {
      const readResult = ts.readConfigFile(fullConfigPath, (p) => readFileSync(p, "utf8"));
      if (readResult.error) {
        warnings.push({
          code: "TSCONFIG_PARSE_ERROR",
          file: configFileName,
          message: ts.flattenDiagnosticMessageText(readResult.error.messageText, " ")
        });
        continue;
      }
      const parsed = ts.parseJsonConfigFileContent(
        readResult.config,
        ts.sys,
        repoPath,
        undefined,
        fullConfigPath
      );
      const opts = parsed.options;
      if (opts.paths || opts.baseUrl) {
        mergedOptions = {
          ...mergedOptions,
          ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}),
          ...(opts.paths ? { paths: opts.paths } : {}),
          ...(opts.moduleResolution !== undefined
            ? { moduleResolution: opts.moduleResolution }
            : {})
        };
      }
      if (!outDir && typeof opts.outDir === "string") {
        outDir = toPosixPath(opts.outDir).replace(toPosixPath(repoPath) + "/", "");
      }
      if (!rootDir && typeof opts.rootDir === "string") {
        rootDir = toPosixPath(opts.rootDir).replace(toPosixPath(repoPath) + "/", "");
      }
    } catch (error) {
      warnings.push({
        code: "TSCONFIG_PARSE_ERROR",
        file: configFileName,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

  return {
    compilerOptions: mergedOptions,
    outDir,
    rootDir,
    warnings
  };
}

function collectExportTargets(
  value: unknown,
  subpathPrefix: string,
  outDir: string | null,
  rootDir: string | null,
  fileSet: ReadonlySet<string>,
  entryPoints: Map<string, string>,
  exportSubpathTargets: Map<string, string>
): void {
  if (typeof value === "string") {
    const resolved = mapBuildPathToSource(value, outDir, rootDir, fileSet);
    if (resolved) {
      if (!entryPoints.has(resolved)) {
        entryPoints.set(resolved, `package.json exports (${subpathPrefix})`);
      }
      if (!exportSubpathTargets.has(subpathPrefix)) {
        exportSubpathTargets.set(subpathPrefix, resolved);
      }
    }
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectExportTargets(
        item,
        subpathPrefix,
        outDir,
        rootDir,
        fileSet,
        entryPoints,
        exportSubpathTargets
      );
    }
    return;
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      compareStringsDeterministic(a, b)
    );
    for (const [key, nested] of entries) {
      const nextSubpath = key.startsWith(".") ? key : subpathPrefix;
      collectExportTargets(
        nested,
        nextSubpath,
        outDir,
        rootDir,
        fileSet,
        entryPoints,
        exportSubpathTargets
      );
    }
  }
}

export function loadPackageEntryConfig(
  repoPath: string,
  fileSet: ReadonlySet<string>,
  tsInfo: TsConfigInfo,
  warnings: AnalysisWarning[]
): PackageEntryConfig {
  const entryPoints = new Map<string, string>();
  const exportSubpathTargets = new Map<string, string>();
  let packageName: string | null = null;

  const packageDirs: Array<{ relDir: string; absPkgPath: string }> = [
    { relDir: ".", absPkgPath: join(repoPath, "package.json") }
  ];

  // Also include immediate sub-package manifests in monorepo layouts (e.g. packages/*, adapters/*)
  for (const parentFolder of ["packages", "adapters"]) {
    const parentAbs = join(repoPath, parentFolder);
    if (!existsSync(parentAbs)) {
      continue;
    }
    try {
      const entries = readdirSync(parentAbs, { withFileTypes: true }).sort((a, b) =>
        compareStringsDeterministic(a.name, b.name)
      );
      for (const entry of entries) {
        if (!entry.isDirectory()) {
          continue;
        }
        const subPkg = join(parentAbs, entry.name, "package.json");
        if (existsSync(subPkg)) {
          packageDirs.push({
            relDir: `${parentFolder}/${entry.name}`,
            absPkgPath: subPkg
          });
        }
      }
    } catch {
      // Ignore unreadable workspace directories
    }
  }

  for (const pkgEntry of packageDirs) {
    if (!existsSync(pkgEntry.absPkgPath)) {
      continue;
    }
    const relLabel =
      pkgEntry.relDir === "." ? "package.json" : `${pkgEntry.relDir}/package.json`;
    const prefixTarget = (rawTarget: string): string => {
      if (pkgEntry.relDir === ".") {
        return rawTarget;
      }
      const stripped = rawTarget.replace(/^\.\//, "");
      return `${pkgEntry.relDir}/${stripped}`;
    };

    try {
      const raw = JSON.parse(readFileSync(pkgEntry.absPkgPath, "utf8")) as Record<string, unknown>;
      if (pkgEntry.relDir === "." && typeof raw.name === "string" && raw.name.trim().length > 0) {
        packageName = raw.name.trim();
      }

      const localEntryCountBefore = entryPoints.size;

      for (const field of ["main", "module"] as const) {
        const val = raw[field];
        if (typeof val === "string") {
          const resolved = mapBuildPathToSource(
            prefixTarget(val),
            tsInfo.outDir,
            tsInfo.rootDir,
            fileSet
          );
          if (resolved && !entryPoints.has(resolved)) {
            entryPoints.set(resolved, `${relLabel} ${field}`);
          }
        }
      }

      if (typeof raw.bin === "string") {
        const resolved = mapBuildPathToSource(
          prefixTarget(raw.bin),
          tsInfo.outDir,
          tsInfo.rootDir,
          fileSet
        );
        if (resolved && !entryPoints.has(resolved)) {
          entryPoints.set(resolved, `${relLabel} bin`);
        }
      } else if (raw.bin && typeof raw.bin === "object") {
        for (const binTarget of Object.values(raw.bin as Record<string, unknown>)) {
          if (typeof binTarget === "string") {
            const resolved = mapBuildPathToSource(
              prefixTarget(binTarget),
              tsInfo.outDir,
              tsInfo.rootDir,
              fileSet
            );
            if (resolved && !entryPoints.has(resolved)) {
              entryPoints.set(resolved, `${relLabel} bin`);
            }
          }
        }
      }

      if (raw.exports !== undefined) {
        const subEntries = new Map<string, string>();
        const subTargets = new Map<string, string>();
        const prefixValue = (v: unknown): unknown => {
          if (typeof v === "string") {
            return prefixTarget(v);
          }
          if (Array.isArray(v)) {
            return v.map(prefixValue);
          }
          if (v && typeof v === "object") {
            const out: Record<string, unknown> = {};
            for (const [k, nv] of Object.entries(v as Record<string, unknown>)) {
              out[k] = prefixValue(nv);
            }
            return out;
          }
          return v;
        };
        collectExportTargets(
          prefixValue(raw.exports),
          ".",
          tsInfo.outDir,
          tsInfo.rootDir,
          fileSet,
          subEntries,
          subTargets
        );
        for (const [file, reason] of subEntries) {
          if (!entryPoints.has(file)) {
            entryPoints.set(
              file,
              pkgEntry.relDir === "." ? reason : `${relLabel} ${reason.replace("package.json ", "")}`
            );
          }
        }
        if (pkgEntry.relDir === ".") {
          for (const [sub, target] of subTargets) {
            exportSubpathTargets.set(sub, target);
          }
        }
      }

      // Node defaults to index.js when root package.json omits main and exports.
      if (pkgEntry.relDir === "." && entryPoints.size === localEntryCountBefore) {
        for (const fallback of ["index.js", "index.ts", "src/index.ts", "src/index.js"]) {
          if (fileSet.has(fallback)) {
            entryPoints.set(fallback, "package.json default index");
            break;
          }
        }
      }
    } catch (error) {
      warnings.push({
        code: "PACKAGE_JSON_PARSE_ERROR",
        file: relLabel,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

  return {
    packageName,
    entryPoints,
    exportSubpathTargets
  };
}

function matchTsConfigPaths(
  specifier: string,
  repoPath: string,
  tsInfo: TsConfigInfo,
  fileSet: ReadonlySet<string>
): string | null {
  const paths = tsInfo.compilerOptions.paths;
  const baseUrlAbs = tsInfo.compilerOptions.baseUrl
    ? resolve(repoPath, tsInfo.compilerOptions.baseUrl)
    : repoPath;
  const baseRel = toPosixPath(
    baseUrlAbs === repoPath ? "." : baseUrlAbs.replace(repoPath + "\\", "").replace(repoPath + "/", "")
  );

  if (paths) {
    const patterns = Object.keys(paths).sort((a, b) => compareStringsDeterministic(a, b));
    for (const pattern of patterns) {
      const targets = paths[pattern];
      if (!targets) {
        continue;
      }
      const starIndex = pattern.indexOf("*");
      if (starIndex === -1) {
        if (specifier === pattern) {
          for (const target of targets) {
            const candidate = normalizeRelativePosix(baseRel, target);
            const resolved = tryResolveInFileSet(candidate, fileSet);
            if (resolved) {
              return resolved;
            }
          }
        }
      } else {
        const prefix = pattern.slice(0, starIndex);
        const suffix = pattern.slice(starIndex + 1);
        if (
          specifier.startsWith(prefix) &&
          specifier.endsWith(suffix) &&
          specifier.length >= prefix.length + suffix.length
        ) {
          const matched = specifier.slice(prefix.length, specifier.length - suffix.length);
          for (const target of targets) {
            const replaced = target.replace("*", matched);
            const candidate = normalizeRelativePosix(baseRel, replaced);
            const resolved = tryResolveInFileSet(candidate, fileSet);
            if (resolved) {
              return resolved;
            }
          }
        }
      }
    }
  }

  // Also check baseUrl direct resolution if configured explicitly in tsconfig.
  if (tsInfo.compilerOptions.baseUrl) {
    const candidate = normalizeRelativePosix(baseRel, specifier);
    const resolved = tryResolveInFileSet(candidate, fileSet);
    if (resolved) {
      return resolved;
    }
  }

  return null;
}

export function createModuleResolver(
  repoPath: string,
  scannedFiles: readonly ScannedFile[],
  tsInfo: TsConfigInfo,
  pkgConfig: PackageEntryConfig
) {
  const fileSet = new Set(scannedFiles.map((f) => f.path));

  return function resolveImport(
    fromFile: string,
    specifier: string | null
  ): ResolveImportOutcome {
    if (specifier === null) {
      return { resolved: false, reason: "unresolvable-dynamic" };
    }

    const trimmed = specifier.trim();
    if (trimmed.length === 0) {
      return { resolved: false, reason: "unresolvable-dynamic" };
    }

    // 1. Relative or root-relative local imports
    if (trimmed.startsWith("./") || trimmed.startsWith("../") || trimmed.startsWith("/")) {
      const fromDir = posix.dirname(fromFile);
      const normalized = trimmed.startsWith("/")
        ? trimmed.slice(1)
        : normalizeRelativePosix(fromDir, trimmed);

      // Guard against escaping the repository root.
      if (normalized.startsWith("..")) {
        return { resolved: false, reason: "missing-file" };
      }

      const resolved = tryResolveInFileSet(normalized, fileSet);
      if (resolved) {
        return { resolved: true, targetFile: resolved };
      }

      // Check if a non-code local file (e.g. ./package.json) actually exists on disk.
      const absCandidate = join(repoPath, normalized);
      if (existsSync(absCandidate)) {
        return { resolved: false, reason: "missing-file", ignoredAsset: true };
      }

      return { resolved: false, reason: "missing-file" };
    }

    // 2. Node built-in modules
    if (trimmed.startsWith("node:") || BUILTIN_SET.has(trimmed)) {
      return { resolved: false, reason: "external-package" };
    }

    // 3. tsconfig paths / baseUrl
    const tsResolved = matchTsConfigPaths(trimmed, repoPath, tsInfo, fileSet);
    if (tsResolved) {
      return { resolved: true, targetFile: tsResolved };
    }

    // 4. Self-package import (e.g. `import { Hono } from 'hono'` or `'hono/utils/url'`)
    if (pkgConfig.packageName) {
      if (trimmed === pkgConfig.packageName) {
        const rootTarget = pkgConfig.exportSubpathTargets.get(".");
        if (rootTarget) {
          return { resolved: true, targetFile: rootTarget };
        }
      } else if (trimmed.startsWith(`${pkgConfig.packageName}/`)) {
        const sub = `./${trimmed.slice(pkgConfig.packageName.length + 1)}`;
        const exportTarget = pkgConfig.exportSubpathTargets.get(sub);
        if (exportTarget) {
          return { resolved: true, targetFile: exportTarget };
        }
      }
    }

    // 5. Try TypeScript's own module resolution if tsconfig options exist
    const fromAbs = join(repoPath, fromFile);
    const tsLookup = ts.resolveModuleName(
      trimmed,
      fromAbs,
      tsInfo.compilerOptions,
      ts.sys
    );
    const resolvedFileName = tsLookup.resolvedModule?.resolvedFileName;
    if (resolvedFileName) {
      const rel = toPosixPath(resolvedFileName).replace(
        `${toPosixPath(resolve(repoPath))}/`,
        ""
      );
      if (fileSet.has(rel)) {
        return { resolved: true, targetFile: rel };
      }
    }

    // 6. Bare specifier that did not match local tsconfig paths or self exports -> external package
    void dirname;
    return { resolved: false, reason: "external-package" };
  };
}
