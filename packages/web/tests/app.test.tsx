// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { analyzeRepositoryStatic } from "@code-archaeologist/engine";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.js";
import {
  buildGraphElements,
  getFolderGroup
} from "../src/components/DependencyGraphView.js";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("web UI smoke test (Phase E + UI polish)", () => {
  it("imports engine types exclusively from @code-archaeologist/engine/types", () => {
    const webSources = [
      "packages/web/src/App.tsx",
      "packages/web/src/api.ts",
      "packages/web/src/components/AnalyzeRepoDialog.tsx",
      "packages/web/src/components/AppHeader.tsx",
      "packages/web/src/components/AskCodebasePanel.tsx",
      "packages/web/src/components/DependencyGraphView.tsx",
      "packages/web/src/components/FindingsPanel.tsx",
      "packages/web/src/components/GraphToolbar.tsx",
      "packages/web/src/components/GraphTooltip.tsx",
      "packages/web/src/components/InvestigatePanel.tsx",
      "packages/web/src/components/OverviewPanel.tsx",
      "packages/web/src/components/RightSplitPane.tsx",
      "packages/web/src/components/StartHereStrip.tsx",
      "packages/web/src/components/graph-layout.ts",
      "packages/web/src/components/graph-styles.ts"
    ];
    for (const rel of webSources) {
      const src = readFileSync(resolve(REPO_ROOT, rel), "utf8");
      expect(src).not.toMatch(/@code-archaeologist\/engine["']/);
      expect(src).not.toMatch(/\bfrom\s+["']node:/);
    }
  });

  it("auto-selects runtime cycle on first load, renders legend, supports Evidence 1 of N pagination and line grammar", async () => {
    const fixturePath = resolve(REPO_ROOT, "fixtures/cycles-and-exports");
    const analysis = analyzeRepositoryStatic(fixturePath, {
      analyzedAt: "2026-01-01T00:00:00.000Z"
    });
    const rtASource = readFileSync(resolve(fixturePath, "src/rt-a.ts"), "utf8");
    const rtBSource = readFileSync(resolve(fixturePath, "src/rt-b.ts"), "utf8");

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
        const isB = decodeURIComponent(url).includes("rt-b.ts");
        const content = isB ? rtBSource : rtASource;
        return new Response(
          JSON.stringify({
            path: isB ? "src/rt-b.ts" : "src/rt-a.ts",
            lineCount: content.split(/\r?\n/).length,
            content
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    });

    render(<App />);

    // 1. Auto-selects the runtime cycle finding on load and opens its cited code evidence (not an arbitrary file)
    await waitFor(() => {
      expect(screen.getByText(/Code Archaeologist/i)).toBeTruthy();
      expect(screen.getByText(/Runtime import cycle exists/i)).toBeTruthy();
      expect(screen.getByTestId("code-viewer-fallback")).toBeTruthy();
      // Grammar check: single line uses singular "line 1"
      expect(screen.getByText(/Highlighting evidence line 1\b/i)).toBeTruthy();
      expect(screen.queryByText(/Highlighting evidence lines 1\b/i)).toBeNull();
    });

    // 3. Legend includes blue dependency edges of selected file and red cycle edges
    const legend = screen.getByTestId("graph-legend");
    expect(legend.textContent).toMatch(/Blue = dependency edges of selected file/i);
    expect(legend.textContent).toMatch(/Red = cycle edges/i);

    // 4. Draggable divider exists between findings and evidence pane
    expect(
      screen.getByRole("separator", { name: /Resize findings and code panes/i })
    ).toBeTruthy();

    // 6. Multi-evidence pagination ("Evidence 1 of N" with Prev / Next) switches cited file
    expect(screen.getAllByText(/Evidence 1 of 2/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Next evidence/i }));
    await waitFor(() => {
      expect(screen.getAllByText(/Evidence 2 of 2/i).length).toBeGreaterThan(0);
      expect(screen.getByText("src/rt-b.ts")).toBeTruthy();
    });

    // Clicking first evidence chip switches back to rt-a and 1 of 2
    const firstChip = screen.getAllByRole("button", { name: /CODE src\/rt-a\.ts:1/i })[0]!;
    fireEvent.click(firstChip);
    await waitFor(() => {
      expect(screen.getAllByText(/Evidence 1 of 2/i).length).toBeGreaterThan(0);
      expect(screen.getByText("src/rt-a.ts")).toBeTruthy();
    });

    // Folders dropdown and Overview switch continue to work
    const foldersBtn = screen.getByRole("button", { name: /Folders \(/i });
    fireEvent.click(foldersBtn);
    expect(screen.getByRole("menu", { name: /Folder groups/i })).toBeTruthy();
    fireEvent.click(foldersBtn);

    fireEvent.click(screen.getByRole("button", { name: /Overview & Warnings/i }));
    expect(screen.getByText(/Top Hotspots/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Dependency Graph/i }));
    expect(screen.getByTestId("cytoscape-canvas")).toBeTruthy();
  });

  it("uses plural line grammar for multi-line evidence ranges and does not open arbitrary files when no findings exist", async () => {
    const emptyStyleAnalysis = analyzeRepositoryStatic(
      resolve(REPO_ROOT, "fixtures/ts-paths-and-barrels"),
      { analyzedAt: "2026-01-01T00:00:00.000Z" }
    );
    const noFindingsAnalysis = {
      ...emptyStyleAnalysis,
      findings: [],
      stats: { ...emptyStyleAnalysis.stats, totalFindings: 0 }
    };

    const withRangeFinding = {
      ...emptyStyleAnalysis,
      findings: [
        {
          id: "range-test-1",
          kind: "hotspot" as const,
          claim: "Hotspot range test finding",
          confidence: "confirmed" as const,
          confidenceReason: "Confirmed metric and git test.",
          evidence: [
            {
              source: "code" as const,
              file: "src/index.ts",
              startLine: 1,
              endLine: 3,
              snippet: "import { add } from '@core/math';"
            }
          ],
          relations: [],
          impact: null
        }
      ]
    };

    const indexSrc = readFileSync(
      resolve(REPO_ROOT, "fixtures/ts-paths-and-barrels/src/index.ts"),
      "utf8"
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/analyses") {
        return new Response(
          JSON.stringify({
            analyses: [
              {
                id: "empty-findings",
                repoName: "no-findings",
                repoPath: noFindingsAnalysis.repoPath,
                analyzedAt: noFindingsAnalysis.analyzedAt,
                gitAvailable: false,
                stats: noFindingsAnalysis.stats
              },
              {
                id: "range-findings",
                repoName: "with-range",
                repoPath: withRangeFinding.repoPath,
                analyzedAt: withRangeFinding.analyzedAt,
                gitAvailable: false,
                stats: withRangeFinding.stats
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (url === "/api/analyses/empty-findings") {
        return new Response(JSON.stringify(noFindingsAnalysis), { status: 200 });
      }
      if (url === "/api/analyses/range-findings") {
        return new Response(JSON.stringify(withRangeFinding), { status: 200 });
      }
      if (url.startsWith("/api/analyses/range-findings/file?")) {
        return new Response(
          JSON.stringify({
            path: "src/index.ts",
            lineCount: indexSrc.split(/\r?\n/).length,
            content: indexSrc
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    });

    render(<App />);

    // First loaded repo has 0 findings -> must NOT open an arbitrary source file
    await waitFor(() => {
      expect(
        screen.getByText(/Select a finding, evidence citation, graph node, or Start here/i)
      ).toBeTruthy();
    });

    // Switch to repo with multi-line range evidence (lines 1-3)
    fireEvent.change(
      screen.getByRole("combobox", { name: /Select repository analysis/i }),
      { target: { value: "range-findings" } }
    );

    await waitFor(() => {
      expect(screen.getByText(/Highlighting evidence lines 1-3/i)).toBeTruthy();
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
