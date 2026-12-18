import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync
} from "node:fs";
import { basename, extname, join, resolve, sep } from "node:path";
import express, { type Express, type Request, type Response } from "express";
import {
  analyzeImpact,
  analyzeRepository,
  renderHtmlReport,
  renderMarkdownReport,
  scanRepository,
  searchCodebase,
  type AnalysisResult
} from "@code-archaeologist/engine";

export interface ServerOptions {
  analysesDir: string;
  webDistDir?: string;
  maxRepoFiles?: number;
  maxFileSizeBytes?: number;
}

const VALID_ID_PATTERN = /^[a-zA-Z0-9._-]+$/;
const ALLOWED_SOURCE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx"]);
const DEFAULT_MAX_REPO_FILES = 2500;
const DEFAULT_MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024;

function isValidId(id: string): boolean {
  return VALID_ID_PATTERN.test(id) && !id.includes("..");
}

function slugifyRepoId(rawName: string): string {
  const cleaned = rawName
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned : "repo";
}

function getParamString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function loadSavedAnalyses(analysesDir: string): Map<string, AnalysisResult> {
  const map = new Map<string, AnalysisResult>();
  if (!existsSync(analysesDir)) {
    return map;
  }
  const files = readdirSync(analysesDir).filter((f) => f.endsWith(".json")).sort();
  for (const file of files) {
    const id = file.slice(0, -".json".length);
    if (!isValidId(id)) {
      continue;
    }
    try {
      const parsed = JSON.parse(
        readFileSync(join(analysesDir, file), "utf8")
      ) as AnalysisResult;
      if (parsed && parsed.schemaVersion === "1.0" && Array.isArray(parsed.files)) {
        map.set(id, parsed);
      }
    } catch {
      // Ignore malformed JSON files in cache folder rather than crashing startup.
    }
  }
  return map;
}

/**
 * Confines a requested relative path strictly inside repoRoot, rejecting
 * traversal, symlinks escaping or inside the repo, and non-JS/TS source files.
 */
export function readConfinedSourceFile(
  repoRoot: string,
  relPathRaw: string
):
  | { ok: true; content: string; path: string; lineCount: number }
  | { ok: false; status: number; error: string } {
  if (!relPathRaw || typeof relPathRaw !== "string") {
    return { ok: false, status: 400, error: "Missing 'path' query parameter." };
  }
  if (relPathRaw.includes("\0")) {
    return { ok: false, status: 400, error: "Invalid null byte in path." };
  }

  const normalized = relPathRaw.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    return { ok: false, status: 403, error: "Absolute paths are not permitted." };
  }

  const segments = normalized.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    return {
      ok: false,
      status: 403,
      error: "Path traversal segments (.., ., empty) are rejected."
    };
  }

  const ext = extname(normalized).toLowerCase();
  if (!ALLOWED_SOURCE_EXTS.has(ext)) {
    return {
      ok: false,
      status: 403,
      error: `Only JS/TS source files (${[...ALLOWED_SOURCE_EXTS].join(", ")}) may be read.`
    };
  }

  if (!existsSync(repoRoot)) {
    return {
      ok: false,
      status: 404,
      error: "Analysed repository directory is not available on disk."
    };
  }

  const realRoot = realpathSync(repoRoot);
  const candidate = resolve(realRoot, normalized);
  const rootPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  if (!candidate.startsWith(rootPrefix)) {
    return { ok: false, status: 403, error: "Resolved path escapes repository root." };
  }

  let lstat;
  try {
    lstat = lstatSync(candidate);
  } catch {
    return { ok: false, status: 404, error: `Source file not found: ${normalized}` };
  }

  if (lstat.isSymbolicLink()) {
    return {
      ok: false,
      status: 403,
      error: "Symbolic links cannot be read through the file API."
    };
  }
  if (!lstat.isFile()) {
    return { ok: false, status: 400, error: "Requested path is not a regular file." };
  }

  const realCandidate = realpathSync(candidate);
  if (!realCandidate.startsWith(rootPrefix)) {
    return { ok: false, status: 403, error: "Real path escapes repository root." };
  }

  const content = readFileSync(realCandidate, "utf8");
  const lineCount = content.length === 0 ? 0 : content.split(/\r?\n/).length;
  return { ok: true, content, path: normalized, lineCount };
}

export function createApp(options: ServerOptions): Express {
  const analysesDir = resolve(options.analysesDir);
  mkdirSync(analysesDir, { recursive: true });
  const maxRepoFiles = options.maxRepoFiles ?? DEFAULT_MAX_REPO_FILES;
  const maxFileSizeBytes = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;

  const cache = loadSavedAnalyses(analysesDir);
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true, analysesCount: cache.size });
  });

  app.get("/api/analyses", (_req: Request, res: Response) => {
    const items = [...cache.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, analysis]) => ({
        id,
        repoName: analysis.repoName,
        repoPath: analysis.repoPath,
        analyzedAt: analysis.analyzedAt,
        gitAvailable: analysis.gitAvailable,
        stats: analysis.stats
      }));
    res.json({ analyses: items });
  });

  app.get("/api/analyses/:id", (req: Request, res: Response) => {
    const id = getParamString(req.params.id);
    if (!isValidId(id)) {
      res.status(400).json({ error: "Invalid analysis id." });
      return;
    }
    const analysis = cache.get(id);
    if (!analysis) {
      res.status(404).json({ error: `Analysis '${id}' not found.` });
      return;
    }
    res.json(analysis);
  });

  app.get("/api/analyses/:id/file", (req: Request, res: Response) => {
    const id = getParamString(req.params.id);
    if (!isValidId(id)) {
      res.status(400).json({ error: "Invalid analysis id." });
      return;
    }
    const analysis = cache.get(id);
    if (!analysis) {
      res.status(404).json({ error: `Analysis '${id}' not found.` });
      return;
    }

    const relPath = typeof req.query.path === "string" ? req.query.path : "";
    const result = readConfinedSourceFile(analysis.repoPath, relPath);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      path: result.path,
      lineCount: result.lineCount,
      content: result.content
    });
  });

  app.post("/api/analyses/:id/impact", (req: Request, res: Response) => {
    const id = getParamString(req.params.id);
    if (!isValidId(id)) {
      res.status(400).json({ error: "Invalid analysis id." });
      return;
    }
    const analysis = cache.get(id);
    if (!analysis) {
      res.status(404).json({ error: `Analysis '${id}' not found.` });
      return;
    }

    const body = (req.body ?? {}) as { target?: unknown; mode?: unknown };
    if (typeof body.target !== "string" || body.target.trim().length === 0) {
      res.status(400).json({ error: "Request body must include non-empty 'target'." });
      return;
    }
    const mode =
      body.mode === "file" || body.mode === "symbol" || body.mode === "auto"
        ? body.mode
        : "auto";

    try {
      const impact = analyzeImpact(analysis, body.target.trim(), { mode });
      res.json(impact);
    } catch (error) {
      res.status(404).json({
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });

  app.get("/api/analyses/:id/report", (req: Request, res: Response) => {
    const id = getParamString(req.params.id);
    if (!isValidId(id)) {
      res.status(400).json({ error: "Invalid analysis id." });
      return;
    }
    const analysis = cache.get(id);
    if (!analysis) {
      res.status(404).json({ error: `Analysis '${id}' not found.` });
      return;
    }

    const format = req.query.format === "html" ? "html" : "markdown";
    if (format === "html") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${slugifyRepoId(analysis.repoName)}-report.html"`
      );
      res.send(renderHtmlReport(analysis));
      return;
    }

    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${slugifyRepoId(analysis.repoName)}-report.md"`
    );
    res.send(renderMarkdownReport(analysis));
  });

  app.get("/api/analyses/:id/search", (req: Request, res: Response) => {
    const id = getParamString(req.params.id);
    if (!isValidId(id)) {
      res.status(400).json({ error: "Invalid analysis id." });
      return;
    }
    const analysis = cache.get(id);
    if (!analysis) {
      res.status(404).json({ error: `Analysis '${id}' not found.` });
      return;
    }
    const q = typeof req.query.q === "string" ? req.query.q : "";
    res.json(searchCodebase(analysis, q));
  });

  app.post("/api/analyze", (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { repoPath?: unknown; id?: unknown };
    if (typeof body.repoPath !== "string" || body.repoPath.trim().length === 0) {
      res.status(400).json({ error: "Request body must include non-empty 'repoPath'." });
      return;
    }

    const targetPath = resolve(body.repoPath.trim());
    if (!existsSync(targetPath)) {
      res.status(400).json({ error: `Directory does not exist: ${targetPath}` });
      return;
    }

    let stat;
    try {
      stat = statSync(targetPath);
    } catch {
      res.status(400).json({ error: `Cannot access path: ${targetPath}` });
      return;
    }
    if (!stat.isDirectory()) {
      res.status(400).json({ error: `Path is not a directory: ${targetPath}` });
      return;
    }

    try {
      const preScan = scanRepository(targetPath, { maxFileSizeBytes });
      if (preScan.files.length > maxRepoFiles) {
        res.status(413).json({
          error: `Repository has ${preScan.files.length} JS/TS files, exceeding the ${maxRepoFiles}-file safety limit.`
        });
        return;
      }

      const analysis = analyzeRepository(targetPath);
      const rawId =
        typeof body.id === "string" && body.id.trim().length > 0
          ? body.id.trim()
          : slugifyRepoId(basename(targetPath));
      if (!isValidId(rawId)) {
        res.status(400).json({ error: "Invalid 'id' format." });
        return;
      }

      cache.set(rawId, analysis);
      writeFileSync(
        join(analysesDir, `${rawId}.json`),
        JSON.stringify(analysis, null, 2) + "\n",
        "utf8"
      );

      res.status(200).json({ id: rawId, analysis });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });

  if (options.webDistDir && existsSync(options.webDistDir)) {
    const webDist = resolve(options.webDistDir);
    app.use(express.static(webDist));
    app.get(/^\/(?!api\/).*/, (_req: Request, res: Response) => {
      const indexHtml = join(webDist, "index.html");
      if (existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Web UI not built.");
      }
    });
  }

  return app;
}
