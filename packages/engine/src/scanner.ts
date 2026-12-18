import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { TextDecoder } from "node:util";
import type {
  AnalysisWarning,
  ScanResult,
  ScannedFile,
  SourceLanguage
} from "./types.js";

export interface ScanOptions {
  maxFileSizeBytes?: number;
  ignoredDirs?: ReadonlySet<string>;
}

const DEFAULT_MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024; // 2 MiB guard against huge generated bundles

const DEFAULT_IGNORED_DIRS = new Set<string>([
  "node_modules",
  ".git",
  "dist",
  "coverage",
  ".next",
  ".turbo",
  ".cache"
]);

const EXTENSION_TO_LANGUAGE: Record<string, SourceLanguage> = {
  ".ts": "ts",
  ".tsx": "tsx",
  ".js": "js",
  ".jsx": "jsx"
};

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

export function compareStringsDeterministic(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function countLines(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  // Trim a single trailing newline so line count matches editor line numbers.
  const withoutTrailing = normalized.endsWith("\n")
    ? normalized.slice(0, -1)
    : normalized;
  return withoutTrailing.length === 0 ? 1 : withoutTrailing.split("\n").length;
}

/**
 * Walks a repository directory safely and returns deterministically sorted
 * UTF-8 JavaScript/TypeScript source files plus structured warnings for any
 * skipped symlinks, binary/non-UTF8 files, oversized files, or read errors.
 */
export function scanRepository(
  repoRoot: string,
  options: ScanOptions = {}
): ScanResult {
  const maxFileSizeBytes = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;
  const ignoredDirs = options.ignoredDirs ?? DEFAULT_IGNORED_DIRS;

  const resolvedRoot = resolve(repoRoot);
  let rootStat;
  try {
    rootStat = lstatSync(resolvedRoot);
  } catch {
    throw new Error(`Repository path does not exist: ${resolvedRoot}`);
  }

  if (!rootStat.isDirectory()) {
    throw new Error(`Repository path is not a directory: ${resolvedRoot}`);
  }

  const realRoot = realpathSync(resolvedRoot);
  const visitedDirs = new Set<string>([realRoot]);
  const files: ScannedFile[] = [];
  const warnings: AnalysisWarning[] = [];

  function walk(currentDir: string): void {
    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch (error) {
      const rel = toPosixPath(relative(resolvedRoot, currentDir)) || ".";
      warnings.push({
        code: "DIR_READ_ERROR",
        file: rel,
        message: `Failed to read directory ${rel}: ${
          error instanceof Error ? error.message : String(error)
        }`
      });
      return;
    }

    entries.sort((a, b) => compareStringsDeterministic(a.name, b.name));

    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);
      const relPath = toPosixPath(relative(resolvedRoot, fullPath));

      let stat;
      try {
        stat = lstatSync(fullPath);
      } catch (error) {
        warnings.push({
          code: "STAT_ERROR",
          file: relPath,
          message: `Cannot stat ${relPath}: ${
            error instanceof Error ? error.message : String(error)
          }`
        });
        continue;
      }

      if (stat.isSymbolicLink()) {
        warnings.push({
          code: "SYMLINK_SKIPPED",
          file: relPath,
          message: `Skipped symbolic link ${relPath} to avoid loops or escaping repo root`
        });
        continue;
      }

      if (stat.isDirectory()) {
        if (ignoredDirs.has(entry.name)) {
          continue;
        }
        let realDir: string;
        try {
          realDir = realpathSync(fullPath);
        } catch {
          continue;
        }
        if (visitedDirs.has(realDir)) {
          continue;
        }
        visitedDirs.add(realDir);
        walk(fullPath);
        continue;
      }

      if (!stat.isFile()) {
        continue;
      }

      // Declaration files do not contain runtime implementation or call bodies,
      // but every skipped source-extension file is recorded as a warning.
      if (entry.name.endsWith(".d.ts") || entry.name.endsWith(".d.tsx")) {
        warnings.push({
          code: "DECLARATION_FILE_SKIPPED",
          file: relPath,
          message: `Skipped TypeScript declaration file ${relPath}`
        });
        continue;
      }

      const ext = extname(entry.name).toLowerCase();
      const language = EXTENSION_TO_LANGUAGE[ext];
      if (!language) {
        continue;
      }

      if (stat.size > maxFileSizeBytes) {
        warnings.push({
          code: "FILE_TOO_LARGE",
          file: relPath,
          message: `Skipped ${relPath} (${stat.size} bytes exceeds ${maxFileSizeBytes} byte limit)`
        });
        continue;
      }

      let buffer: Buffer;
      try {
        buffer = readFileSync(fullPath);
      } catch (error) {
        warnings.push({
          code: "FILE_READ_ERROR",
          file: relPath,
          message: `Failed to read ${relPath}: ${
            error instanceof Error ? error.message : String(error)
          }`
        });
        continue;
      }

      if (buffer.includes(0)) {
        warnings.push({
          code: "NON_UTF8_FILE",
          file: relPath,
          message: `Skipped ${relPath} because it contains binary null bytes`
        });
        continue;
      }

      let content: string;
      try {
        content = utf8Decoder.decode(buffer);
      } catch {
        warnings.push({
          code: "NON_UTF8_FILE",
          file: relPath,
          message: `Skipped ${relPath} because it is not valid UTF-8 text`
        });
        continue;
      }

      files.push({
        path: relPath,
        absolutePath: fullPath,
        language,
        content,
        lineCount: countLines(content)
      });
    }
  }

  walk(resolvedRoot);

  files.sort((a, b) => compareStringsDeterministic(a.path, b.path));
  warnings.sort((a, b) => {
    const fileCmp = compareStringsDeterministic(a.file ?? "", b.file ?? "");
    return fileCmp !== 0 ? fileCmp : compareStringsDeterministic(a.code, b.code);
  });

  if (files.length === 0) {
    warnings.push({
      code: "EMPTY_SOURCE_SET",
      message: "No .ts, .tsx, .js, or .jsx source files were found in repository"
    });
  }

  return {
    repoPath: resolvedRoot,
    files,
    warnings
  };
}
