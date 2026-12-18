// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { analyzeRepositoryStatic } from "@code-archaeologist/engine";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.js";
import {
  buildGraphElements,
  getFolderGroup
} from "../src/components/DependencyGraphView.js";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("web UI smoke test (Phase E)", () => {
  it("imports engine types exclusively from @code-archaeologist/engine/types", () => {
    const webSources = [
      "packages/web/src/App.tsx",
      "packages/web/src/api.ts",
      "packages/web/src/components/DependencyGraphView.tsx",
      "packages/web/src/components/FindingsPanel.tsx",
      "packages/web/src/components/InvestigatePanel.tsx",
      "packages/web/src/components/OverviewPanel.tsx"
    ];
    for (const rel of webSources) {
      const src = readFileSync(resolve(REPO_ROOT, rel), "utf8");
      expect(src).not.toMatch(/@code-archaeologist\/engine["']/);
      expect(src).not.toMatch(/\bfrom\s+["']node:/);
    }
  });

  it("renders main views against a real fixture analysis and opens code evidence on click", async () => {
    const fixturePath = resolve(REPO_ROOT, "fixtures/cycles-and-exports");
    const analysis = analyzeRepositoryStatic(fixturePath, {
      analyzedAt: "2026-01-01T00:00:00.000Z"
    });
    const sampleSource = readFileSync(
      resolve(fixturePath, "src/rt-a.ts"),
      "utf8"
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/analyses") {
        return new Response(
          JSON.stringify({
            analyses: [
              {
                id: "cycles-fixture",
                repoName: analysis.repoName,
                repoPath: analysis.repoPath,
                analyzedAt: analysis.analyzedAt,
                gitAvailable: analysis.gitAvailable,
                stats: analysis.stats
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (url === "/api/analyses/cycles-fixture") {
        return new Response(JSON.stringify(analysis), { status: 200 });
      }
      if (url.startsWith("/api/analyses/cycles-fixture/file?")) {
        return new Response(
          JSON.stringify({
            path: "src/rt-a.ts",
            lineCount: 5,
            content: sampleSource
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Code Archaeologist/i)).toBeTruthy();
      expect(screen.getByText(/Runtime import cycle exists/i)).toBeTruthy();
      expect(screen.getByText(/Start here:/i)).toBeTruthy();
      expect(screen.getByTestId("findings-scroll-list")).toBeTruthy();
    });

    // Folders dropdown opens cleanly
    const foldersBtn = screen.getByRole("button", { name: /Folders \(/i });
    fireEvent.click(foldersBtn);
    expect(screen.getByRole("menu", { name: /Folder groups/i })).toBeTruthy();
    fireEvent.click(foldersBtn);

    // Switch left pane to Overview
    fireEvent.click(screen.getByRole("button", { name: /Overview & Warnings/i }));
    expect(screen.getByText(/Top Hotspots/i)).toBeTruthy();

    // Switch back to Graph
    fireEvent.click(screen.getByRole("button", { name: /Dependency Graph/i }));
    expect(screen.getByTestId("cytoscape-canvas")).toBeTruthy();

    // Click code evidence citation to highlight code in the split view without hiding findings
    const codeBtn = screen.getAllByRole("button", { name: /CODE src\/rt-a\.ts:1/i })[0]!;
    fireEvent.click(codeBtn);

    await waitFor(() => {
      expect(screen.getByTestId("code-viewer-fallback")).toBeTruthy();
      expect(screen.getByText(/Highlighting evidence lines 1/i)).toBeTruthy();
      expect(screen.getByTestId("findings-scroll-list")).toBeTruthy();
    });
  });

  it("renames root folder '.' to '(root)' and builds proportional edge weights", () => {
    const fixturePath = resolve(REPO_ROOT, "fixtures/ts-paths-and-barrels");
    const analysis = analyzeRepositoryStatic(fixturePath, {
      analyzedAt: "2026-01-01T00:00:00.000Z"
    });
    expect(
      getFolderGroup({
        id: "index.ts",
        path: "index.ts",
        folder: ".",
        role: "source",
        language: "ts",
        lineCount: 1,
        complexity: 1,
        isEntryPoint: true,
        reachableFromPackageEntry: true
      })
    ).toBe("(root)");

    const built = buildGraphElements(analysis, {
      visibleRoles: { source: true, test: false, example: false, config: false },
      expandedFolders: new Set<string>(),
      searchQuery: "",
      selectedFile: null
    });

    const nodeEls = built.elements.filter((el) => !("source" in el.data));
    const edgeEls = built.elements.filter((el) => "source" in el.data);
    expect(analysis.files.length).toBeGreaterThan(0);
    expect(nodeEls.length).toBeGreaterThan(0);
    expect(edgeEls.length).toBeGreaterThan(0);
    for (const edge of edgeEls) {
      expect(typeof edge.data.edgeWidth).toBe("number");
      expect(typeof edge.data.hoverLabel).toBe("string");
    }
  });
});
