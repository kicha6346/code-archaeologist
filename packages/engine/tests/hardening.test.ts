import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  analyzeRepository,
  renderHtmlReport,
  scanRepository,
  searchCodebase,
  verifyAnalysisInvariants
} from "../src/index.js";

const FIXED_TIMESTAMP = "2026-01-01T00:00:00.000Z";
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("hardening edge cases and deterministic search (Phase F)", () => {
  it("handles circular re-exports, syntax errors, missing tsconfig, and no .git without crashing", () => {
    const dir = createTempDir("ca-hard-reexport-");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "reexport-loop", main: "./a.ts" }),
      "utf8"
    );
    writeFileSync(
      join(dir, "a.ts"),
      'export * from "./b";\nexport const alpha = 1;\n',
      "utf8"
    );
    writeFileSync(
      join(dir, "b.ts"),
      'export * from "./a";\nexport const beta = ;\n', // circular re-export + syntax error
      "utf8"
    );

    const analysis = analyzeRepository(dir, { analyzedAt: FIXED_TIMESTAMP });
    expect(analysis.gitAvailable).toBe(false);
    expect(analysis.warnings.map((w) => w.code)).toContain("SYNTAX_ERROR");
    expect(analysis.warnings.map((w) => w.code)).toContain("GIT_UNAVAILABLE");
    expect(analysis.cycles.length).toBeGreaterThanOrEqual(1);

    const inv = verifyAnalysisInvariants(analysis, dir);
    expect(inv.valid).toBe(true);

    const html = renderHtmlReport(analysis);
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("CONFIRMED");
  });

  it("handles empty repos, non-UTF8 files, oversized files, and directory symlink loops safely", () => {
    const emptyDir = createTempDir("ca-hard-empty-");
    const emptyAnalysis = analyzeRepository(emptyDir, {
      analyzedAt: FIXED_TIMESTAMP
    });
    expect(emptyAnalysis.files).toEqual([]);
    expect(emptyAnalysis.warnings.map((w) => w.code)).toContain("EMPTY_SOURCE_SET");

    const badDir = createTempDir("ca-hard-bad-");
    mkdirSync(join(badDir, "sub"), { recursive: true });
    writeFileSync(join(badDir, "ok.ts"), "export const ok = 1;\n", "utf8");
    writeFileSync(
      join(badDir, "sub/binary.js"),
      Buffer.from([0xff, 0xfe, 0x00, 0x42])
    );
    writeFileSync(join(badDir, "sub/huge.js"), "a".repeat(3 * 1024 * 1024), "utf8");

    let symlinkLoopCreated = false;
    try {
      symlinkSync(badDir, join(badDir, "sub/loop"), "dir");
      symlinkLoopCreated = true;
    } catch {
      // Windows accounts without Developer Mode may disallow directory symlinks.
    }

    const scan = scanRepository(badDir);
    expect(scan.files.map((f) => f.path)).toEqual(["ok.ts"]);
    expect(scan.warnings.map((w) => w.code)).toContain("NON_UTF8_FILE");
    expect(scan.warnings.map((w) => w.code)).toContain("FILE_TOO_LARGE");
    if (symlinkLoopCreated) {
      expect(scan.warnings.map((w) => w.code)).toContain("SYMLINK_SKIPPED");
    }
  });

  it("detects shallow clones with GIT_SHALLOW_HISTORY warning without crashing", () => {
    const originDir = createTempDir("ca-hard-origin-");
    writeFileSync(join(originDir, "index.ts"), "export const v = 1;\n", "utf8");
    git(originDir, ["init"]);
    git(originDir, ["config", "user.name", "Tester"]);
    git(originDir, ["config", "user.email", "tester@example.com"]);
    git(originDir, ["add", "."]);
    git(originDir, ["commit", "-m", "c1"]);
    writeFileSync(join(originDir, "index.ts"), "export const v = 2;\n", "utf8");
    git(originDir, ["add", "."]);
    git(originDir, ["commit", "-m", "c2"]);

    const shallowDir = createTempDir("ca-hard-shallow-");
    rmSync(shallowDir, { recursive: true, force: true });
    execFileSync(
      "git",
      ["clone", "--depth", "1", `file://${originDir.replace(/\\/g, "/")}`, shallowDir],
      { encoding: "utf8" }
    );
    tempDirs.push(shallowDir);

    const analysis = analyzeRepository(shallowDir, {
      analyzedAt: FIXED_TIMESTAMP
    });
    expect(analysis.gitAvailable).toBe(true);
    expect(analysis.warnings.map((w) => w.code)).toContain("GIT_SHALLOW_HISTORY");
    expect(analysis.gitStats["index.ts"]?.commitCount).toBe(1);
  });

  it("supports deterministic Ask-Your-Codebase keyword & symbol search with evidence", () => {
    const dir = createTempDir("ca-hard-search-");
    writeFileSync(
      join(dir, "auth.ts"),
      "export function verifyToken(token: string): boolean { return token.length > 0; }\n",
      "utf8"
    );

    const analysis = analyzeRepository(dir, {
      analyzedAt: FIXED_TIMESTAMP,
      skipGit: true
    });
    const res = searchCodebase(analysis, "verifyToken");
    expect(res.hits.length).toBeGreaterThanOrEqual(1);
    expect(res.hits[0]?.confidence).toMatch(/^(confirmed|possible)$/);
    expect(res.hits[0]?.evidence.length).toBeGreaterThanOrEqual(1);
  });
});
