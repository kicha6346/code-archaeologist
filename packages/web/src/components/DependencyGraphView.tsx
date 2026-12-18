import type { AnalysisResult, FileRole } from "@code-archaeologist/engine/types";
import cytoscape from "cytoscape";
import { useEffect, useMemo, useRef, useState } from "react";
import { GraphToolbar } from "./GraphToolbar.js";
import { GraphTooltipCard, type HoverTooltip } from "./GraphTooltip.js";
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
import { createCytoscapeStylesheet } from "./graph-styles.js";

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
  const [tooltip, setTooltip] = useState<HoverTooltip | null>(null);

  useEffect(() => {
    setExpandedFolders(new Set());
    setSearchQuery("");
    setTooltip(null);
  }, [analysis.repoPath]);

  // Auto-expand folders and roles needed to reveal focused finding/impact files.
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
      style: createCytoscapeStylesheet(highlightCycles)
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

  // Sync spotlight highlight without tearing down layout when selection changes.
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

  // Fit viewport cleanly onto focused nodes and direct neighbors with padding.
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
        fitGraphWithZoomCap(cy, target.union(neighborFiles));
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [focusRequestId, focusedFiles, elements]);

  const containerWidth = containerRef.current?.clientWidth ?? 700;
  const containerHeight = containerRef.current?.clientHeight ?? 500;

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      <GraphToolbar
        searchQuery={searchQuery}
        onChangeSearch={setSearchQuery}
        visibleRoles={visibleRoles}
        onToggleRole={(role) =>
          setVisibleRoles((prev) => ({ ...prev, [role]: !prev[role] }))
        }
        highlightCycles={highlightCycles}
        onToggleCycles={() => setHighlightCycles((v) => !v)}
        folderGroups={folderGroups}
        effectiveExpanded={effectiveExpanded}
        onToggleFolder={(name) =>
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
        onExpandAll={() =>
          setExpandedFolders(new Set(folderGroups.map(([name]) => name)))
        }
        onCollapseAll={() => setExpandedFolders(new Set())}
      />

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
          <GraphTooltipCard
            tooltip={tooltip}
            containerWidth={containerWidth}
            containerHeight={containerHeight}
          />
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
