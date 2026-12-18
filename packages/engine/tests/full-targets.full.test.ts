import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeImpact,
  analyzeRepository,
  parseSourceFile,
  scanRepository,
  verifyAnalysisInvariants
} from "../src/index.js";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");
const FIXED_TIMESTAMP = "2026-01-01T00:00:00.000Z";
const PINNED_EXPRESS_COMMIT = "43fca52d28a422c8be48fd489cbd4f2d6152bab6";
const PINNED_HONO_COMMIT = "aa9467bcdbb4fc82e2b94c12d6d7cf2692c432d6";

const expressDir = resolve(REPO_ROOT, "demo-targets/express");
const honoDir = resolve(REPO_ROOT, "demo-targets/hono");

describe("full demo targets integration and invariants (test:full)", () => {
  it.skipIf(!existsSync(expressDir))(
    "runs full analysis, git mining, impact, determinism, and invariants on demo-targets/express",
    { timeout: 45_000 },
    () => {
      const head = execFileSync("git", ["-C", expressDir, "rev-parse", "HEAD"], {
        encoding: "utf8"
      }).trim();
      expect(head).toBe(PINNED_EXPRESS_COMMIT);

      const scan = scanRepository(expressDir);
      expect(scan.files).toHaveLength(142);
      const parsed = scan.files.map((f) => parseSourceFile(f).parsed);
      const top = [...parsed].sort((a, b) => b.complexity - a.complexity)[0];
      expect(top?.path).toBe("lib/response.js");

      const run1 = analyzeRepository(expressDir, { analyzedAt: FIXED_TIMESTAMP });
      const run2 = analyzeRepository(expressDir, { analyzedAt: FIXED_TIMESTAMP });
      expect(run1).toEqual(run2);

      expect(run1.gitAvailable).toBe(true);
      expect(run1.stats.totalFiles).toBe(142);
      expect(run1.stats.excludedPackageEntryExportsCount).toBeGreaterThan(0);

      const inv = verifyAnalysisInvariants(run1, expressDir);
      expect(inv.valid).toBe(true);
      expect(inv.errors).toEqual([]);
      expect(inv.checkedGitCommits).toBeGreaterThan(0);

      const impact = analyzeImpact(run1, "lib/response.js", { mode: "file" });
      expect(impact.dependents.some((d) => d.role === "test")).toBe(true);
    }
  );

  it.skipIf(!existsSync(honoDir))(
    "runs full analysis, git mining, impact, determinism, and invariants on demo-targets/hono",
    { timeout: 180_000 },
    () => {
      const head = execFileSync("git", ["-C", honoDir, "rev-parse", "HEAD"], {
        encoding: "utf8"
      }).trim();
      expect(head).toBe(PINNED_HONO_COMMIT);

      const run1 = analyzeRepository(honoDir, { analyzedAt: FIXED_TIMESTAMP });
      const run2 = analyzeRepository(honoDir, { analyzedAt: FIXED_TIMESTAMP });
      expect(run1).toEqual(run2);

      expect(run1.files.length).toBeGreaterThanOrEqual(390);
      expect(run1.warnings).toContainEqual(
        expect.objectContaining({
          code: "DECLARATION_FILE_SKIPPED",
          file: "adapters/deno/src/deno.d.ts"
        })
      );
      expect(run1.gitAvailable).toBe(true);
      expect(run1.stats.runtimeCycleSccs).toBeGreaterThan(0);
      expect(run1.stats.typeOnlyCycleSccs).toBeGreaterThan(0);
      expect(run1.stats.findingsByKind.hotspot).toBeGreaterThan(0);

      const inv = verifyAnalysisInvariants(run1, honoDir);
      expect(inv.valid).toBe(true);
      expect(inv.errors).toEqual([]);
      expect(inv.checkedGitCommits).toBeGreaterThan(0);

      const impact = analyzeImpact(run1, "src/context.ts", { mode: "file" });
      expect(impact.dependents.some((d) => d.role === "test")).toBe(true);
    }
  );
});
