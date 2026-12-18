import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  analyzeRepositoryStatic,
  createFinding,
  verifyAnalysisInvariants,
  type NonEmptyEvidence
} from "../src/index.js";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");
const FIXED_TIMESTAMP = "2026-01-01T00:00:00.000Z";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("evidence model and static findings (Phase C)", () => {
  it("makes it impossible to create a Finding without valid evidence", () => {
    expect(() =>
      createFinding({
        id: "bad-1",
        kind: "unused-export",
        claim: "Missing evidence",
        confidence: "possible",
        confidenceReason: "Test",
        evidence: [] as unknown as NonEmptyEvidence
      })
    ).toThrow(/at least one Evidence/);

    expect(() =>
      createFinding({
        id: "bad-2",
        kind: "unused-export",
        claim: "Bad line",
        confidence: "possible",
        confidenceReason: "Test",
        evidence: [
          { source: "code", file: "a.ts", startLine: 0, endLine: 1, snippet: "x" }
        ]
      })
    ).toThrow(/invalid startLine/);

    expect(() =>
      createFinding({
        id: "bad-3",
        kind: "unused-export",
        claim: "Reversed line range",
        confidence: "possible",
        confidenceReason: "Test",
        evidence: [
          { source: "code", file: "a.ts", startLine: 5, endLine: 2, snippet: "x" }
        ]
      })
    ).toThrow(/invalid endLine/);
  });

  it("detects exact runtime cycles, type-only cycles, excluded entry exports, unused exports, and top-10% complexity", () => {
    const fixturePath = resolve(REPO_ROOT, "fixtures/cycles-and-exports");
    const run1 = analyzeRepositoryStatic(fixturePath, { analyzedAt: FIXED_TIMESTAMP });
    const run2 = analyzeRepositoryStatic(fixturePath, { analyzedAt: FIXED_TIMESTAMP });

    expect(run1).toEqual(run2);
    expect(verifyAnalysisInvariants(run1, fixturePath)).toMatchObject({
      valid: true,
      errors: []
    });

    // Entry point exports excluded: src/entry.ts#publicApi, src/entry.ts#reexportedHelper,
    // and src/reexported.ts#reexportedHelper (reachable via export { reexportedHelper }) -> 3 excluded.
    expect(run1.stats.excludedPackageEntryExportsCount).toBe(3);

    const cycleFindings = run1.findings.filter((f) => f.kind === "circular-dependency");
    expect(cycleFindings).toHaveLength(2);

    const runtimeCycle = cycleFindings.find((f) => f.id.startsWith("cycle:runtime:"));
    const typeCycle = cycleFindings.find((f) => f.id.startsWith("cycle:type-only:"));
    expect(runtimeCycle).toMatchObject({
      confidence: "confirmed",
      evidence: [
        { source: "code", file: "src/rt-a.ts", startLine: 1, endLine: 1 },
        { source: "code", file: "src/rt-b.ts", startLine: 1, endLine: 1 }
      ]
    });
    expect(runtimeCycle?.confidenceReason).toContain("possible");
    expect(typeCycle).toMatchObject({
      confidence: "confirmed"
    });
    expect(typeCycle?.claim).toContain("[type-only]");

    const unusedFindings = run1.findings.filter((f) => f.kind === "unused-export");
    expect(unusedFindings.map((f) => f.id)).toEqual([
      "unused-export:src/complex.ts#complexBrancher@1",
      "unused-export:src/helpers.ts#unusedHelper@5",
      "unused-export:src/reexported.ts#unusedReexportedSibling@5",
      "unused-export:src/ty-a.ts#tyA@7"
    ]);
    for (const f of unusedFindings) {
      expect(f.confidence).toBe("possible");
      expect(f.claim).toContain("is not referenced anywhere in the repo");
    }

    // Top 10% of 8 source files = ceil(0.8) = 1 -> src/complex.ts
    const complexityFindings = run1.findings.filter((f) => f.kind === "high-complexity");
    expect(complexityFindings).toHaveLength(1);
    expect(complexityFindings[0]).toMatchObject({
      id: "high-complexity:src/complex.ts",
      confidence: "confirmed"
    });
    expect(complexityFindings[0]?.claim).toContain(
      "most complex function: complexBrancher, lines 1-24"
    );
    expect(complexityFindings[0]?.evidence[0]).toMatchObject({
      source: "metric",
      file: "src/complex.ts",
      name: "branch-complexity-top-10pct",
      value: 21,
      threshold: 21
    });
    // Raw complexity metric is kept on every FileNode in the data.
    expect(run1.files.every((f) => f.complexity >= 1)).toBe(true);
  });

  it("counts self exports.<prop> reads and require() namespace property reads as references", () => {
    const dir = mkdtempSync(join(tmpdir(), "ca-cjs-self-"));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "cjs-self", main: "./index.js" }),
      "utf8"
    );
    writeFileSync(
      join(dir, "index.js"),
      [
        "const utils = require('./utils');",
        "module.exports = function main(v) {",
        "  return utils.etag(v) + utils.compileETag(v);",
        "};"
      ].join("\n"),
      "utf8"
    );
    writeFileSync(
      join(dir, "utils.js"),
      [
        "exports.etag = function etag(v) { return String(v); };",
        "exports.wetag = function wetag(v) { return 'W/' + String(v); };",
        "exports.unusedProp = function unusedProp() { return 0; };",
        "exports.compileETag = function compileETag(kind) {",
        "  return kind === 'weak' ? exports.wetag : exports.etag;",
        "};"
      ].join("\n"),
      "utf8"
    );

    const res = analyzeRepositoryStatic(dir, { analyzedAt: FIXED_TIMESTAMP });
    const unusedIds = res.findings
      .filter((f) => f.kind === "unused-export")
      .map((f) => f.id);
    // etag (used via utils.etag and exports.etag) and wetag (used via exports.wetag) are NOT unused;
    // unusedProp IS unreferenced.
    expect(unusedIds).toEqual(["unused-export:utils.js#unusedProp@3"]);
  });
});
