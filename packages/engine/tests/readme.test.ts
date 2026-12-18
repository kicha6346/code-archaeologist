import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");

describe("README accuracy check (links and npm scripts)", () => {
  it("verifies every local path and npm script mentioned in README.md exists", () => {
    const readme = readFileSync(resolve(REPO_ROOT, "README.md"), "utf8");
    const pkg = JSON.parse(
      readFileSync(resolve(REPO_ROOT, "package.json"), "utf8")
    ) as { scripts?: Record<string, string> };
    const definedScripts = new Set(Object.keys(pkg.scripts ?? {}));

    // 1. Check all markdown relative links/images [text](path) excluding external URLs & anchors
    const linkPattern = /\[[^\]]*\]\(([^)]+)\)/g;
    for (const match of readme.matchAll(linkPattern)) {
      const target = match[1]?.trim() ?? "";
      if (
        !target ||
        target.startsWith("http://") ||
        target.startsWith("https://") ||
        target.startsWith("#") ||
        target.startsWith("mailto:")
      ) {
        continue;
      }
      const cleanTarget = target.split("#")[0]!;
      expect(
        existsSync(resolve(REPO_ROOT, cleanTarget)),
        `README links to missing local path: ${cleanTarget}`
      ).toBe(true);
    }

    // 2. Check explicit repo paths cited in backticks
    const backtickPathPattern =
      /`((?:docs|precomputed|packages|scripts)\/[A-Za-z0-9_./-]+|Dockerfile|docker-compose\.yml)`/g;
    for (const match of readme.matchAll(backtickPathPattern)) {
      const relPath = match[1]!;
      expect(
        existsSync(resolve(REPO_ROOT, relPath)),
        `README references missing file or directory: ${relPath}`
      ).toBe(true);
    }

    // 3. Check npm scripts cited in README (`npm test`, `npm start`, `npm run <name>`)
    const npmRunPattern = /\bnpm\s+run\s+([a-zA-Z0-9:_-]+)/g;
    for (const match of readme.matchAll(npmRunPattern)) {
      const scriptName = match[1]!;
      expect(
        definedScripts.has(scriptName),
        `README documents unknown npm script: ${scriptName}`
      ).toBe(true);
    }
    if (/\bnpm\s+test\b/.test(readme)) {
      expect(definedScripts.has("test")).toBe(true);
    }
    if (/\bnpm\s+start\b/.test(readme)) {
      expect(definedScripts.has("start")).toBe(true);
    }
  });
});
