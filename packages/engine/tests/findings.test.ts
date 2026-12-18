import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeRepositoryStatic,
  createFinding,
  verifyAnalysisInvariants,
  type NonEmptyEvidence
} from "../src/index.js";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");
const FIXED_TIMESTAMP = "2026-01-01T00:00:00.000Z";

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

  it("detects exact runtime cycles, type-only cycles, excluded entry exports, unused exports, and complexity on cycles-and-exports", () => {
    const fixturePath = resolve(REPO_ROOT, "fixtures/cycles-and-exports");
    const run1 = analyzeRepositoryStatic(fixturePath, { analyzedAt: FIXED_TIMESTAMP });
    const run2 = analyzeRepositoryStatic(fixturePath, { analyzedAt: FIXED_TIMESTAMP });

    // Deterministic output across repeated runs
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
    }

    const complexityFindings = run1.findings.filter((f) => f.kind === "high-complexity");
    expect(complexityFindings).toHaveLength(1);
    expect(complexityFindings[0]).toMatchObject({
      id: "high-complexity:src/complex.ts",
      confidence: "possible"
    });
    expect(complexityFindings[0]?.evidence[0]).toMatchObject({
      source: "metric",
      file: "src/complex.ts",
      name: "branch-complexity",
      value: 21,
      threshold: 20
    });
  });

  const expressDir = resolve(REPO_ROOT, "demo-targets/express");
  it.skipIf(!existsSync(expressDir))(
    "satisfies evidence invariants and deterministic output on full demo-targets/express",
    { timeout: 30_000 },
    () => {
      const run1 = analyzeRepositoryStatic(expressDir, { analyzedAt: FIXED_TIMESTAMP });
      const run2 = analyzeRepositoryStatic(expressDir, { analyzedAt: FIXED_TIMESTAMP });
      expect(run1).toEqual(run2);

      const invariants = verifyAnalysisInvariants(run1, expressDir);
      expect(invariants.valid).toBe(true);
      expect(invariants.errors).toEqual([]);
      expect(invariants.checkedFindings).toBe(run1.findings.length);
      expect(run1.stats.excludedPackageEntryExportsCount).toBeGreaterThan(0);
    }
  );

  const honoDir = resolve(REPO_ROOT, "demo-targets/hono");
  it.skipIf(!existsSync(honoDir))(
    "satisfies evidence invariants, .d.ts warning, and deterministic output on full demo-targets/hono",
    { timeout: 45_000 },
    () => {
      const run1 = analyzeRepositoryStatic(honoDir, { analyzedAt: FIXED_TIMESTAMP });
      const run2 = analyzeRepositoryStatic(honoDir, { analyzedAt: FIXED_TIMESTAMP });
      expect(run1).toEqual(run2);

      const invariants = verifyAnalysisInvariants(run1, honoDir);
      expect(invariants.valid).toBe(true);
      expect(invariants.errors).toEqual([]);
      expect(invariants.checkedFindings).toBe(run1.findings.length);
      expect(run1.stats.excludedPackageEntryExportsCount).toBeGreaterThan(0);
      expect(run1.warnings).toContainEqual(
        expect.objectContaining({
          code: "DECLARATION_FILE_SKIPPED",
          file: "adapters/deno/src/deno.d.ts"
        })
      );
    }
  );
});
