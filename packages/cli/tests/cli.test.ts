import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("CLI commands (Phase D)", () => {
  it("runs analyze, impact, and report commands to produce JSON and Markdown", () => {
    const outDir = createTempDir("ca-cli-");
    const jsonPath = join(outDir, "analysis.json");
    const mdPath = join(outDir, "report.md");
    const htmlPath = join(outDir, "report.html");
    const report2Path = join(outDir, "report2.md");
    const fixture = resolve(REPO_ROOT, "fixtures/ts-paths-and-barrels");

    const code1 = runCli([
      "analyze",
      fixture,
      "--out",
      jsonPath,
      "--markdown",
      mdPath,
      "--html",
      htmlPath,
      "--fixed-timestamp",
      "2026-01-01T00:00:00.000Z"
    ]);
    expect(code1).toBe(0);
    expect(existsSync(jsonPath)).toBe(true);
    expect(existsSync(mdPath)).toBe(true);
    expect(existsSync(htmlPath)).toBe(true);
    expect(readFileSync(htmlPath, "utf8")).toContain("<!doctype html>");

    const parsed = JSON.parse(readFileSync(jsonPath, "utf8")) as {
      schemaVersion: string;
      stats: { totalFiles: number };
    };
    expect(parsed.schemaVersion).toBe("1.0");
    expect(parsed.stats.totalFiles).toBe(6);

    const md = readFileSync(mdPath, "utf8");
    expect(md).toContain("# Code Archaeologist Report");

    const code2 = runCli([
      "report",
      jsonPath,
      "--format",
      "markdown",
      "--out",
      report2Path
    ]);
    expect(code2).toBe(0);
    expect(readFileSync(report2Path, "utf8")).toBe(md);

    const code3 = runCli([
      "impact",
      jsonPath,
      "--target",
      "src/core/math/ops.ts",
      "--json"
    ]);
    expect(code3).toBe(0);
  });

  it("returns non-zero exit code on missing arguments", () => {
    expect(runCli(["analyze"])).toBe(1);
    expect(runCli(["impact", "missing.json"])).toBe(1);
  });
});
