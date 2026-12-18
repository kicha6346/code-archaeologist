import type { AnalysisResult, FileRole } from "@code-archaeologist/engine/types";
import cytoscape from "cytoscape";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  applySelectionAndNeighborHighlight,
  buildGraphElements,
  computeLayeredFolderLayout,
  fitGraphWithZoomCap,
  getFolderGroup,
  layoutExpandedGroupsLandscape,
  separateTopLevelGroups,
  syncScreenReadableFonts,
  type BuildGraphOptions
} from "./graph-layout.js";

export { buildGraphElements, getFolderGroup, type BuildGraphOptions };

export interface GraphNodeSelection {
  kind: "file" | "folder";
  label: string;
  files: string[];
}

interface DependencyGraphViewProps {
  analysis: AnalysisResult;
  selectedFile: string | null;
  selectedFolder: string | null;
  focusedFiles: readonly string[];
  focusRequestId: number;
  onSelectFile: (filePath: string) => void;
  onSelectFolder: (selection: GraphNodeSelection | null) => void;
  onClearSelection: () => void;
}

const ALL_ROLES: readonly FileRole[] = ["source", "test", "example", "config"];

type HoverTooltip =
  | {
      kind: "file";
      x: number;
      y: number;
      path: string;
      role: FileRole;
      complexity: number;
      commits: number;
      churn: number;
      hasCycle: boolean;
    }
  | {
      kind: "folder";
      x: number;
      y: number;
      folderName: string;
      fileCount: number;
      rolesSummary: string;
      complexity: number;
      commits: number;
      hasCycle: boolean;
    }
  | {
      kind: "edge";
      x: number;
      y: number;
      source: string;
      target: string;
      count: number;
      isCycle: boolean;
    };

export function DependencyGraphView({
  analysis,
  selectedFile,
  selectedFolder,
  focusedFiles,
  focusRequestId,
  onSelectFile,
  onSelectFolder,
  onClearSelection
}: DependencyGraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const hoveredNodeIdRef = useRef<string | null>(null);

  const [visibleRoles, setVisibleRoles] = useState<Record<FileRole, boolean>>({
    source: true,
    test: false,
    example: false,
    config: false
  });
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [highlightCycles, setHighlightCycles] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [foldersOpen, setFoldersOpen] = useState<boolean>(false);
  const [tooltip, setTooltip] = useState<HoverTooltip | null>(null);

  useEffect(() => {
    setExpandedFolders(new Set());
    setSearchQuery("");
    setFoldersOpen(false);
    setTooltip(null);
  }, [analysis.repoPath]);

  // Auto-expand folders and roles needed to reveal focused finding/impact files
  useEffect(() => {
    if (focusRequestId === 0 || focusedFiles.length === 0) {
      return;
    }
    const fileMap = new Map(analysis.files.map((f) => [f.path, f]));
    const foldersToExpand: string[] = [];
    const rolesNeeded = new Set<FileRole>();
    for (const filePath of focusedFiles) {
      const node = fileMap.get(filePath);
      if (node) {
        foldersToExpand.push(getFolderGroup(node));
        rolesNeeded.add(node.role);
      }
    }
    if (rolesNeeded.size > 0) {
      setVisibleRoles((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const r of rolesNeeded) {
          if (!next[r]) {
            next[r] = true;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
    if (foldersToExpand.length > 0) {
      setExpandedFolders((prev) => {
        const next = new Set(prev);
        let changed = false;
        for (const folder of foldersToExpand) {
          if (!next.has(folder)) {
            next.add(folder);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [focusRequestId, focusedFiles, analysis.files]);

  useEffect(() => {
    if (!foldersOpen) {
      return;
    }
    const onPointerDown = (evt: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(evt.target as Node)
      ) {
        setFoldersOpen(false);
      }
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        setFoldersOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [foldersOpen]);

  const {
    elements,
    visibleFiles,
    folderGroups,
    effectiveExpanded,
    hasExpandedGroups
  } = useMemo(
    () =>
      buildGraphElements(analysis, {
        visibleRoles,
        expandedFolders,
        searchQuery
      }),
    [analysis, visibleRoles, expandedFolders, searchQuery]
  );

  const callbacksRef = useRef({
    onSelectFile,
    onSelectFolder,
    onClearSelection,
    selectedFile,
    selectedFolder,
    focusedFiles,
    focusRequestId
  });
  callbacksRef.current = {
    onSelectFile,
    onSelectFolder,
    onClearSelection,
    selectedFile,
    selectedFolder,
    focusedFiles,
    focusRequestId
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const isJsdom =
      typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
    if (isJsdom) {
      return;
    }

    if (cyRef.current) {
      cyRef.current.destroy();
    }

    const cy = cytoscape({
      container,
      elements,
      minZoom: 0.25,
      maxZoom: 2.5,
      style: [
        {
          selector: 'node[nodeType="collapsed-folder"]',
          style: {
            shape: "round-rectangle",
            width: "data(nodeWidth)",
            height: "data(nodeHeight)",
            "background-color": "#1e293b",
            "border-width": 2.5,
            "border-color": highlightCycles
              ? "mapData(heat, 0, 1, #38bdf8, #f97316)"
              : "#38bdf8",
            label: "data(label)",
            color: "#f8fafc",
            "font-size": 14,
            "font-weight": "bold",
            "min-zoomed-font-size": 0,
            "text-valign": "center",
            "text-halign": "center",
            "text-background-color": "#020617",
            "text-background-opacity": 0.9,
            "text-background-shape": "roundrectangle",
            "text-background-padding": "4px"
          }
        },
        {
          selector: 'node[nodeType="collapsed-folder"][hasCycle="yes"]',
          style: {
            "border-color": highlightCycles ? "#f43f5e" : "#38bdf8",
            "border-width": highlightCycles ? 3 : 2.5
          }
        },
        {
          selector: 'node[nodeType="expanded-group"]',
          style: {
            "background-color": "#0f172a",
            "background-opacity": 0.72,
            "border-width": 1.5,
            "border-style": "dashed",
            "border-color": "#475569",
            label: "data(label)",
            color: "#e2e8f0",
            "font-size": 13,
            "font-weight": "bold",
            "min-zoomed-font-size": 0,
            "text-valign": "top",
            "text-halign": "center",
            "text-margin-y": -6,
            "text-background-color": "#020617",
            "text-background-opacity": 0.9,
            "text-background-shape": "roundrectangle",
            "text-background-padding": "3px",
            padding: "24px"
          }
        },
        {
          selector: 'node[nodeType="file"]',
          style: {
            width: "data(size)",
            height: "data(size)",
            "background-color": "mapData(heat, 0, 1, #0ea5e9, #f97316)",
            "border-width": 2,
            "border-color": "#0f172a",
            label: "data(label)",
            color: "#f1f5f9",
            "font-size": 13,
            "min-zoomed-font-size": 0,
            "text-valign": "bottom",
            "text-margin-y": 6,
            "text-background-color": "#020617",
            "text-background-opacity": 0.92,
            "text-background-shape": "roundrectangle",
            "text-background-padding": "3px",
            "text-border-width": 1,
            "text-border-color": "#334155",
            "text-border-opacity": 0.75
          }
        },
        {
          selector: 'node[nodeType="file"][hasCycle="yes"]',
          style: {
            "border-color": highlightCycles ? "#f43f5e" : "#0f172a",
            "border-width": highlightCycles ? 3 : 2
          }
        },
        {
          selector: "node.selected-node",
          style: {
            "border-color": "#fde047",
            "border-width": 4,
            "z-index": 30
          }
        },
        {
          selector: "node.focused-node",
          style: {
            "border-color": "#facc15",
            "border-width": 4,
            "z-index": 25
          }
        },
        {
          selector: "node.neighbor",
          style: {
            "border-color": "#38bdf8",
            "border-width": 3,
            "z-index": 20
          }
        },
        {
          selector: "node.dimmed",
          style: {
            opacity: 0.22
          }
        },
        {
          // Non-neighbor file nodes collapse to clean unlabeled dots so focused neighbors stay legible
          selector: 'node[nodeType="file"].dimmed',
          style: {
            label: "",
            width: 14,
            height: 14,
            "border-width": 1,
            opacity: 0.28
          }
        },
        {
          selector: "edge",
          style: {
            width: "data(edgeWidth)",
            "line-color": "#64748b",
            "target-arrow-color": "#64748b",
            "target-arrow-shape": "triangle",
            "arrow-scale": 0.9,
            "curve-style": "bezier",
            opacity: 0.45,
            label: ""
          }
        },
        {
          selector: 'edge[isCycle="yes"]',
          style: {
            "line-color": highlightCycles ? "#f43f5e" : "#64748b",
            "target-arrow-color": highlightCycles ? "#f43f5e" : "#64748b",
            opacity: highlightCycles ? 0.72 : 0.45
          }
        },
        {
          selector: "edge.active-edge",
          style: {
            opacity: 0.96,
            "line-color": "#38bdf8",
            "target-arrow-color": "#38bdf8",
            "z-index": 20
          }
        },
        {
          selector: 'edge.active-edge[isCycle="yes"]',
          style: {
            "line-color": highlightCycles ? "#fb7185" : "#38bdf8",
            "target-arrow-color": highlightCycles ? "#fb7185" : "#38bdf8"
          }
        },
        {
          selector: "edge.edge-hovered",
          style: {
            opacity: 1,
            label: "data(hoverLabel)",
            "font-size": 12,
            color: "#f8fafc",
            "min-zoomed-font-size": 0,
            "text-background-color": "#0f172a",
            "text-background-opacity": 0.95,
            "text-background-shape": "roundrectangle",
            "text-background-padding": "4px",
            "text-border-width": 1,
            "text-border-color": "#38bdf8",
            "line-color": "#38bdf8",
            "target-arrow-color": "#38bdf8",
            "z-index": 40
          }
        },
        {
          selector: "edge.dimmed",
          style: {
            opacity: 0.08
          }
        }
      ]
    });

    const runLayout = () => {
      if (!hasExpandedGroups) {
        cy.layout(computeLayeredFolderLayout(cy)).run();
      } else {
        layoutExpandedGroupsLandscape(cy);
        separateTopLevelGroups(cy);
      }
    };

    runLayout();
    fitGraphWithZoomCap(cy);

    const rafId = requestAnimationFrame(() => {
      if (!hasExpandedGroups) {
        runLayout();
      }
      fitGraphWithZoomCap(cy);
    });

    cy.on("zoom", () => {
      syncScreenReadableFonts(cy);
    });

    let lastW = container.clientWidth;
    let lastH = container.clientHeight;
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            const w = container.clientWidth;
            const h = container.clientHeight;
            if (Math.abs(w - lastW) > 24 || Math.abs(h - lastH) > 24) {
              lastW = w;
              lastH = h;
              if (!hasExpandedGroups) {
                runLayout();
              }
            }
            const c = callbacksRef.current;
            if (c.focusRequestId > 0 && c.focusedFiles.length > 0) {
              let target = cy.collection();
              for (const fp of c.focusedFiles) {
                const n = cy.getElementById(fp);
                if (n.length > 0) {
                  target = target.union(n);
                }
              }
              if (target.length > 0) {
                const frame = target
                  .union(target.connectedEdges().connectedNodes())
                  .union(target.parents());
                fitGraphWithZoomCap(cy, frame);
                return;
              }
            }
            fitGraphWithZoomCap(cy);
          })
        : null;
    observer?.observe(container);

    const getCurrentActiveId = (): string | null => {
      const c = callbacksRef.current;
      if (hoveredNodeIdRef.current) {
        return hoveredNodeIdRef.current;
      }
      if (c.focusRequestId > 0 && c.selectedFile) {
        return c.selectedFile;
      }
      if (c.selectedFolder) {
        return `folder:${c.selectedFolder}`;
      }
      return null;
    };

    cy.on("mouseover", "node", (evt) => {
      const node = evt.target as cytoscape.NodeSingular;
      const data = node.data() as {
        id: string;
        nodeType?: string;
        folderName?: string;
        fullPath?: string;
        role?: FileRole;
        rolesSummary?: string;
        fileCount?: number;
        complexity?: number;
        commits?: number;
        churn?: number;
        hasCycle?: string;
      };
      if (data.nodeType === "expanded-group") {
        return;
      }
      hoveredNodeIdRef.current = data.id;
      const c = callbacksRef.current;
      applySelectionAndNeighborHighlight(
        cy,
        data.id,
        c.focusedFiles,
        c.selectedFile,
        c.selectedFolder
      );

      const pos = evt.renderedPosition ?? node.renderedPosition();
      if (data.nodeType === "file" && data.fullPath) {
        setTooltip({
          kind: "file",
          x: pos.x,
          y: pos.y,
          path: data.fullPath,
          role: data.role ?? "source",
          complexity: data.complexity ?? 0,
          commits: data.commits ?? 0,
          churn: data.churn ?? 0,
          hasCycle: data.hasCycle === "yes"
        });
      } else if (data.nodeType === "collapsed-folder" && data.folderName) {
        setTooltip({
          kind: "folder",
          x: pos.x,
          y: pos.y,
          folderName: data.folderName,
          fileCount: data.fileCount ?? 0,
          rolesSummary: data.rolesSummary ?? "source",
          complexity: data.complexity ?? 0,
          commits: data.commits ?? 0,
          hasCycle: data.hasCycle === "yes"
        });
      }
    });

    cy.on("mouseout", "node", () => {
      hoveredNodeIdRef.current = null;
      setTooltip(null);
      const c = callbacksRef.current;
      applySelectionAndNeighborHighlight(
        cy,
        getCurrentActiveId(),
        c.focusedFiles,
        c.selectedFile,
        c.selectedFolder
      );
    });

    cy.on("mouseover", "edge", (evt) => {
      const edge = evt.target as cytoscape.EdgeSingular;
      edge.addClass("edge-hovered");
      const data = edge.data() as {
        source: string;
        target: string;
        count?: number;
        isCycle?: string;
      };
      const pos = evt.renderedPosition ?? { x: 40, y: 40 };
      setTooltip({
        kind: "edge",
        x: pos.x,
        y: pos.y,
        source: data.source.replace(/^(folder|group):/, ""),
        target: data.target.replace(/^(folder|group):/, ""),
        count: data.count ?? 1,
        isCycle: data.isCycle === "yes"
      });
    });

    cy.on("mouseout", "edge", (evt) => {
      (evt.target as cytoscape.EdgeSingular).removeClass("edge-hovered");
      setTooltip(null);
    });

    cy.on("tap", "node", (evt) => {
      const data = evt.target.data() as {
        nodeType?: string;
        folderName?: string;
        filePaths?: string[];
        fullPath?: string;
      };
      const c = callbacksRef.current;
      if (data.nodeType === "collapsed-folder" && data.folderName) {
        c.onSelectFolder({
          kind: "folder",
          label: data.folderName,
          files: data.filePaths ?? []
        });
      } else if (data.nodeType === "expanded-group" && data.folderName) {
        setExpandedFolders((prev) => {
          const next = new Set(prev);
          next.delete(data.folderName!);
          return next;
        });
      } else if (data.nodeType === "file" && data.fullPath) {
        c.onSelectFile(data.fullPath);
      }
    });

    cy.on("dbltap", "node", (evt) => {
      const data = evt.target.data() as {
        nodeType?: string;
        folderName?: string;
      };
      if (
        (data.nodeType === "collapsed-folder" ||
          data.nodeType === "expanded-group") &&
        data.folderName
      ) {
        setExpandedFolders((prev) => {
          const next = new Set(prev);
          if (next.has(data.folderName!)) {
            next.delete(data.folderName!);
          } else {
            next.add(data.folderName!);
          }
          return next;
        });
      }
    });

    cy.on("tap", (evt) => {
      if (evt.target === cy) {
        hoveredNodeIdRef.current = null;
        setTooltip(null);
        callbacksRef.current.onClearSelection();
      }
    });

    cyRef.current = cy;
    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, [elements, highlightCycles, hasExpandedGroups]);

  // Sync spotlight highlight without destroying layout when selection changes
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    const activeId =
      hoveredNodeIdRef.current ??
      (focusRequestId > 0 ? selectedFile : null) ??
      (selectedFolder ? `folder:${selectedFolder}` : null);
    applySelectionAndNeighborHighlight(
      cy,
      activeId,
      focusRequestId > 0 ? focusedFiles : [],
      selectedFile,
      selectedFolder
    );
  }, [elements, selectedFile, selectedFolder, focusedFiles, focusRequestId]);

  // Zoom with padding cleanly onto highlighted target + neighbors on Finding / Impact focus
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || focusRequestId === 0 || focusedFiles.length === 0) {
      return;
    }
    const raf = requestAnimationFrame(() => {
      let target = cy.collection();
      for (const filePath of focusedFiles) {
        const node = cy.getElementById(filePath);
        if (node.length > 0) {
          target = target.union(node);
        }
      }
      if (target.length > 0) {
        const neighborFiles = target
          .connectedEdges()
          .connectedNodes()
          .filter('[nodeType="file"]');
        const frame = target.union(neighborFiles);
        fitGraphWithZoomCap(cy, frame);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [focusRequestId, focusedFiles, elements]);

  const containerWidth = containerRef.current?.clientWidth ?? 700;
  const containerHeight = containerRef.current?.clientHeight ?? 500;

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      {/* Compact single-row toolbar */}
      <div className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-[13px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="search"
            aria-label="Filter graph files"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search files or folders..."
            className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[13px] text-slate-100 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
          />
          <div className="flex items-center gap-1">
            {ALL_ROLES.map((role) => (
              <label
                key={role}
                className="flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-xs capitalize text-slate-200"
              >
                <input
                  type="checkbox"
                  checked={visibleRoles[role]}
                  onChange={() =>
                    setVisibleRoles((prev) => ({ ...prev, [role]: !prev[role] }))
                  }
                />
                {role}
              </label>
            ))}
          </div>
          <label className="flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={highlightCycles}
              onChange={() => setHighlightCycles((v) => !v)}
            />
            Cycles
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <div ref={dropdownRef} className="relative">
            <button
              type="button"
              aria-expanded={foldersOpen}
              onClick={() => setFoldersOpen((v) => !v)}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
            >
              Folders ({folderGroups.length}) {foldersOpen ? "▴" : "▾"}
            </button>
            {foldersOpen && (
              <div
                role="menu"
                aria-label="Folder groups"
                className="absolute right-0 top-full z-30 mt-1 max-h-64 w-64 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 p-1.5 shadow-xl"
              >
                <div className="mb-1 flex items-center justify-between border-b border-slate-800 px-1.5 pb-1 text-xs text-slate-300">
                  <span>Toggle folder</span>
                  <span>{effectiveExpanded.size} expanded</span>
                </div>
                {folderGroups.map(([name, files]) => {
                  const expanded = effectiveExpanded.has(name);
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() =>
                        setExpandedFolders((prev) => {
                          const next = new Set(prev);
                          if (next.has(name)) {
                            next.delete(name);
                          } else {
                            next.add(name);
                          }
                          return next;
                        })
                      }
                      className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs ${
                        expanded
                          ? "bg-sky-500/15 text-sky-200"
                          : "text-slate-200 hover:bg-slate-800"
                      }`}
                    >
                      <span className="truncate font-mono">{name}</span>
                      <span className="ml-2 shrink-0 text-xs text-slate-300">
                        {files.length} {expanded ? "▾" : "▸"}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              setExpandedFolders(new Set(folderGroups.map(([name]) => name)))
            }
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-100 hover:bg-slate-700"
          >
            Expand All
          </button>
          <button
            type="button"
            onClick={() => setExpandedFolders(new Set())}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-100 hover:bg-slate-700"
          >
            Collapse All
          </button>
        </div>
      </div>

      {/* Cytoscape canvas fills >=55% viewport height */}
      <div className="relative min-h-[425px] w-full flex-1 overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
        <div
          ref={containerRef}
          data-testid="cytoscape-canvas"
          className="h-full w-full"
        />

        {visibleFiles.length === 0 && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-slate-950/90 p-6 text-center text-[13px] text-slate-300">
            <p>
              {analysis.files.length === 0
                ? "No JavaScript or TypeScript source files were found in this repository."
                : "No graph files match the active role checkboxes or search filter."}
            </p>
            {analysis.files.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setVisibleRoles({
                    source: true,
                    test: true,
                    example: true,
                    config: true
                  });
                  setSearchQuery("");
                }}
                className="rounded border border-sky-500/50 bg-sky-500/15 px-3 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/25"
              >
                Show all roles
              </button>
            )}
          </div>
        )}

        {selectedFolder && !effectiveExpanded.has(selectedFolder) && (
          <div className="absolute left-3 top-3 z-20 flex items-center gap-2 rounded-lg border border-sky-500/50 bg-slate-900/95 px-2.5 py-1.5 text-xs shadow-lg">
            <span className="font-mono text-sky-200">{selectedFolder}</span>
            <button
              type="button"
              onClick={() =>
                setExpandedFolders((prev) => {
                  const next = new Set(prev);
                  next.add(selectedFolder);
                  return next;
                })
              }
              className="rounded bg-sky-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              Expand folder
            </button>
            <button
              type="button"
              onClick={onClearSelection}
              className="text-xs text-slate-300 hover:text-slate-100"
            >
              Clear
            </button>
          </div>
        )}

        {tooltip && (
          <div
            role="status"
            style={{
              left: Math.min(
                Math.max(12, tooltip.x + 14),
                Math.max(12, containerWidth - 280)
              ),
              top: Math.min(
                Math.max(12, tooltip.y + 14),
                Math.max(12, containerHeight - 125)
              )
            }}
            className="pointer-events-none absolute z-30 w-68 rounded-lg border border-slate-700 bg-slate-900/95 p-2.5 text-xs shadow-2xl"
          >
            {tooltip.kind === "file" ? (
              <div className="space-y-1">
                <div className="truncate font-mono text-[13px] font-semibold text-sky-300">
                  {tooltip.path}
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-slate-200">
                  <span>Role: {tooltip.role}</span>
                  <span>Complexity: {tooltip.complexity}</span>
                  <span>Commits: {tooltip.commits}</span>
                  <span>Churn: {tooltip.churn}</span>
                </div>
                {tooltip.hasCycle && (
                  <div className="font-medium text-rose-300">
                    Cycle participant
                  </div>
                )}
              </div>
            ) : tooltip.kind === "folder" ? (
              <div className="space-y-1">
                <div className="truncate font-mono text-[13px] font-semibold text-sky-300">
                  {tooltip.folderName} ({tooltip.fileCount} files)
                </div>
                <div className="text-slate-200">Roles: {tooltip.rolesSummary}</div>
                <div className="flex items-center justify-between text-slate-200">
                  <span>Complexity sum: {tooltip.complexity}</span>
                  <span>Commits: {tooltip.commits}</span>
                </div>
                <div className="text-slate-300">
                  Click to filter findings · Double-click to expand
                </div>
              </div>
            ) : (
              <div className="space-y-0.5">
                <div className="font-mono text-sky-300">
                  {tooltip.source} -&gt; {tooltip.target}
                </div>
                <div className="text-[13px] font-medium text-slate-100">
                  {tooltip.count} import {tooltip.count === 1 ? "edge" : "edges"}
                  {tooltip.isCycle ? " (cycle link)" : ""}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Explicit Legend */}
      <div
        data-testid="graph-legend"
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-300"
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-1 w-4 rounded bg-sky-400" />
            Blue = dependency edges of selected file
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-1 w-4 rounded bg-rose-500" />
            Red = cycle edges
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-gradient-to-r from-sky-500 to-orange-500" />
            Size/heat = churn × complexity
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-1.5 w-4 rounded bg-slate-400" />
            Width = imports
          </span>
        </div>
        <span>
          {visibleFiles.length}/{analysis.files.length} files ·{" "}
          {folderGroups.length} folders
        </span>
      </div>
    </div>
  );
}
