import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildDependencyGraph } from "../src/index.js";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");

describe("resolver and dependency graph (Phase B)", () => {
  it("resolves tsconfig paths, directory indexes, roles, cross-role edges, and call edges on ts-paths-and-barrels", () => {
    const graph = buildDependencyGraph(resolve(REPO_ROOT, "fixtures/ts-paths-and-barrels"));

    const rolesByPath = Object.fromEntries(graph.files.map((f) => [f.path, f.role]));
    expect(rolesByPath).toEqual({
      "examples/demo.ts": "example",
      "src/core/math/index.ts": "source",
      "src/core/math/ops.ts": "source",
      "src/index.ts": "source",
      "tests/math.test.ts": "test",
      "vitest.config.ts": "config"
    });

    const indexNode = graph.files.find((f) => f.path === "src/index.ts");
    expect(indexNode?.isEntryPoint).toBe(true);
    expect(indexNode?.entryPointReason).toBe("package.json main");

    // package.json main -> src/index.ts -> src/core/math/index.ts -> src/core/math/ops.ts
    expect(
      graph.files.filter((f) => f.reachableFromPackageEntry).map((f) => f.path)
    ).toEqual(["src/core/math/index.ts", "src/core/math/ops.ts", "src/index.ts"]);

    const importEdges = graph.edges.filter((e) => e.kind === "import");
    expect(
      importEdges.map((e) => `${e.fromFile}->${e.toFile}@${e.line}`)
    ).toEqual([
      "examples/demo.ts->src/core/math/index.ts@1",
      "src/core/math/index.ts->src/core/math/ops.ts@1",
      "src/index.ts->src/core/math/index.ts@1",
      "tests/math.test.ts->src/index.ts@1"
    ]);

    expect(graph.crossRoleImportEdges).toBe(2);
    expect(graph.crossRoleBreakdown).toEqual({
      "example->source": 1,
      "test->source": 1
    });

    expect(graph.unresolvedImports).toEqual([
      {
        fromFile: "src/index.ts",
        specifier: "some-external-pkg",
        line: 2,
        reason: "external-package"
      },
      {
        fromFile: "src/index.ts",
        specifier: "./missing-module",
        line: 3,
        reason: "missing-file"
      }
    ]);

    const callEdges = graph.edges.filter((e) => e.kind === "call");
    expect(callEdges).toEqual([
      expect.objectContaining({
        fromFile: "examples/demo.ts",
        toFile: "src/core/math/ops.ts",
        toSymbol: "multiply"
      }),
      expect.objectContaining({
        fromFile: "src/index.ts",
        toFile: "src/core/math/index.ts",
        toSymbol: "add"
      }),
      expect.objectContaining({
        fromFile: "tests/math.test.ts",
        toFile: "src/index.ts",
        toSymbol: "runApp"
      })
    ]);

    expect(graph.cycles).toEqual([]);
  });

  it("handles Express-style forwarding exports, directory index requires, cycles, and avoids guessing dynamic calls", () => {
    const graph = buildDependencyGraph(resolve(REPO_ROOT, "fixtures/express-patterns"));

    const indexNode = graph.files.find((f) => f.path === "index.js");
    expect(indexNode?.isEntryPoint).toBe(true);
    expect(indexNode?.entryPointReason).toBe("package.json default index");

    // index.js -> lib/app.js -> lib/middleware/index.js
    const reachable = graph.files
      .filter((f) => f.reachableFromPackageEntry)
      .map((f) => f.path);
    expect(reachable).toEqual(["index.js", "lib/app.js", "lib/middleware/index.js"]);

    // Exact 1 cycle between cycle-a.js and cycle-b.js
    expect(graph.cycles).toHaveLength(1);
    expect(graph.cycles[0]?.files).toEqual([
      "lib/cycle-a.js",
      "lib/cycle-b.js",
      "lib/cycle-a.js"
    ]);
    expect(graph.cycles[0]?.edgeEvidence).toHaveLength(2);

    // `mw.init()` resolves; `req.use()` is dynamic/untyped so it is NOT turned into a call edge.
    const appCalls = graph.edges.filter(
      (e) => e.kind === "call" && e.fromFile === "lib/app.js"
    );
    expect(appCalls).toHaveLength(1);
    expect(appCalls[0]).toMatchObject({
      fromFile: "lib/app.js",
      toFile: "lib/middleware/index.js",
      toSymbol: "init"
    });
    expect(graph.unresolvedCallsCount).toBeGreaterThanOrEqual(1);
  });

  const expressDir = resolve(REPO_ROOT, "demo-targets/express");
  it.skipIf(!existsSync(expressDir))(
    "builds dependency graph cleanly on demo-targets/express",
    () => {
      const graph = buildDependencyGraph(expressDir);
      expect(graph.files).toHaveLength(142);

      const indexNode = graph.files.find((f) => f.path === "index.js");
      expect(indexNode?.isEntryPoint).toBe(true);

      const libExpress = graph.files.find((f) => f.path === "lib/express.js");
      expect(libExpress?.reachableFromPackageEntry).toBe(true);

      expect(graph.crossRoleImportEdges).toBeGreaterThan(0);
    }
  );

  const honoDir = resolve(REPO_ROOT, "demo-targets/hono");
  it.skipIf(!existsSync(honoDir))(
    "builds dependency graph cleanly on demo-targets/hono",
    { timeout: 30_000 },
    () => {
      const graph = buildDependencyGraph(honoDir);
      expect(graph.files.length).toBeGreaterThanOrEqual(350);

      const srcIndex = graph.files.find((f) => f.path === "src/index.ts");
      expect(srcIndex?.isEntryPoint).toBe(true);
      expect(srcIndex?.reachableFromPackageEntry).toBe(true);

      expect(graph.crossRoleImportEdges).toBeGreaterThan(0);
    }
  );
});
