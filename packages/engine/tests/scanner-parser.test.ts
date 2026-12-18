import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseSourceFile, scanRepository } from "../src/index.js";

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

describe("scanner and parser (Phase A)", () => {
  it("keeps types.ts free of runtime Node imports (types-only entry point)", () => {
    const typesSource = readFileSync(
      resolve(REPO_ROOT, "packages/engine/src/types.ts"),
      "utf8"
    );
    expect(typesSource).not.toMatch(/\bfrom\s+["']node:/);
    expect(typesSource).not.toMatch(/\bimport\s+.*["']fs["']/);
  });

  it("extracts exact imports, exports, symbols, calls, and complexity from basic-cjs-esm", () => {
    const fixturePath = resolve(REPO_ROOT, "fixtures/basic-cjs-esm");
    const scan = scanRepository(fixturePath);

    expect(scan.warnings).toEqual([]);
    expect(scan.files.map((f) => f.path)).toEqual([
      "src/helper.ts",
      "src/index.ts",
      "src/legacy.js"
    ]);

    const parsedByPath = new Map(
      scan.files.map((file) => [file.path, parseSourceFile(file)])
    );

    const indexResult = parsedByPath.get("src/index.ts");
    expect(indexResult).toBeDefined();
    expect(indexResult!.warnings).toEqual([]);
    expect(indexResult!.parsed.imports).toEqual([
      {
        specifier: "./helper",
        style: "esm-static",
        importedNames: ["helper"],
        isTypeOnly: false,
        isDynamicExpression: false,
        line: 1,
        snippet: 'import { helper } from "./helper";'
      }
    ]);
    expect(indexResult!.parsed.exports.map((e) => ({ name: e.name, line: e.line }))).toEqual([
      { name: "greet", line: 3 },
      { name: "Greeter", line: 10 }
    ]);
    expect(indexResult!.parsed.symbols).toEqual([
      { name: "greet", kind: "function", startLine: 3, endLine: 8, exported: true },
      { name: "Greeter", kind: "class", startLine: 10, endLine: 14, exported: true },
      { name: "Greeter.sayHello", kind: "method", startLine: 11, endLine: 13, exported: false }
    ]);
    expect(indexResult!.parsed.complexity).toBe(2); // 1 base + 1 if

    const legacyResult = parsedByPath.get("src/legacy.js");
    expect(legacyResult).toBeDefined();
    expect(legacyResult!.parsed.imports.map((i) => ({ specifier: i.specifier, line: i.line }))).toEqual([
      { specifier: "path", line: 1 },
      { specifier: "./helper", line: 2 }
    ]);
    expect(legacyResult!.parsed.exports).toEqual([
      {
        name: "legacyJoin",
        style: "cjs-module-exports",
        isTypeOnly: false,
        line: 8,
        snippet: "module.exports = legacyJoin;"
      }
    ]);
  });

  it("handles syntax errors without crashing and reports a SYNTAX_ERROR warning", () => {
    const fixturePath = resolve(REPO_ROOT, "fixtures/bad-syntax");
    const scan = scanRepository(fixturePath);
    expect(scan.files).toHaveLength(1);

    const parsed = parseSourceFile(scan.files[0]!);
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings[0]?.code).toBe("SYNTAX_ERROR");
    expect(parsed.warnings[0]?.file).toBe("broken.ts");
    // Recoverable AST still extracts subsequent valid exports.
    expect(parsed.parsed.exports.some((e) => e.name === "stillHere")).toBe(true);
  });

  it("handles empty repos, non-UTF8 files, oversized files, and missing paths safely", () => {
    expect(() => scanRepository(resolve(REPO_ROOT, "does-not-exist-xyz"))).toThrow(
      /does not exist/
    );

    const emptyDir = createTempDir("ca-empty-");
    const emptyScan = scanRepository(emptyDir);
    expect(emptyScan.files).toEqual([]);
    expect(emptyScan.warnings.map((w) => w.code)).toContain("EMPTY_SOURCE_SET");

    const badDir = createTempDir("ca-bad-");
    writeFileSync(join(badDir, "valid.ts"), "export const ok = 1;\n", "utf8");
    writeFileSync(join(badDir, "binary.js"), Buffer.from([0xff, 0xfe, 0x00, 0x41]));
    writeFileSync(join(badDir, "huge.js"), "x".repeat(2048), "utf8");

    const badScan = scanRepository(badDir, { maxFileSizeBytes: 512 });
    expect(badScan.files.map((f) => f.path)).toEqual(["valid.ts"]);
    expect(badScan.warnings).toEqual([
      expect.objectContaining({ code: "NON_UTF8_FILE", file: "binary.js" }),
      expect.objectContaining({ code: "FILE_TOO_LARGE", file: "huge.js" })
    ]);
  });

  it("skips symlinks cleanly when symlink creation is permitted", () => {
    const dir = createTempDir("ca-sym-");
    writeFileSync(join(dir, "real.ts"), "export const a = 1;\n", "utf8");
    let symlinkCreated = false;
    try {
      symlinkSync(join(dir, "real.ts"), join(dir, "alias.ts"));
      symlinkCreated = true;
    } catch {
      // Unprivileged Windows accounts without Developer Mode cannot create file symlinks.
    }

    if (symlinkCreated) {
      const scan = scanRepository(dir);
      expect(scan.files.map((f) => f.path)).toEqual(["real.ts"]);
      expect(scan.warnings).toEqual([
        expect.objectContaining({ code: "SYMLINK_SKIPPED", file: "alias.ts" })
      ]);
    }
  });

  it("extracts Express-style chained CommonJS aliases and attached methods", () => {
    const dir = createTempDir("ca-cjs-alias-");
    const appPath = join(dir, "application.js");
    writeFileSync(
      appPath,
      [
        "var app = exports = module.exports = {};",
        "app.init = function init() {",
        "  return helper();",
        "};",
        "var req = {};",
        "module.exports = req;",
        "req.get = function get(name) {",
        "  return name;",
        "};"
      ].join("\n"),
      "utf8"
    );

    const scan = scanRepository(dir);
    expect(scan.files).toHaveLength(1);
    const { parsed } = parseSourceFile(scan.files[0]!);
    expect(parsed.exports.map((e) => e.name)).toEqual(["default", "init", "req", "get"]);
    expect(parsed.symbols).toEqual([
      { name: "app.init", kind: "method", startLine: 2, endLine: 4, exported: true },
      { name: "req.get", kind: "method", startLine: 7, endLine: 9, exported: true }
    ]);
  });

  const expressDir = resolve(REPO_ROOT, "demo-targets/express");
  it.skipIf(!existsSync(expressDir))(
    "parses demo-targets/express with 142 files, 0 warnings, and lib/response.js as highest complexity",
    () => {
      const scan = scanRepository(expressDir);
      expect(scan.files).toHaveLength(142);

      const warnings = [...scan.warnings];
      const parsedFiles = scan.files.map((file) => {
        const res = parseSourceFile(file);
        warnings.push(...res.warnings);
        return res.parsed;
      });

      expect(warnings).toHaveLength(0);
      const sortedByComplexity = [...parsedFiles].sort(
        (a, b) => b.complexity - a.complexity
      );
      expect(sortedByComplexity[0]?.path).toBe("lib/response.js");
    }
  );
});
