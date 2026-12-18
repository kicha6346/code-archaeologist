import type {
  AnalysisResult,
  FileNode,
  FileRole
} from "@code-archaeologist/engine/types";
import cytoscape from "cytoscape";
import { useEffect, useMemo, useRef, useState } from "react";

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
const MAX_FIT_ZOOM = 1.15;
const MIN_SCREEN_FONT_PX = 12.5;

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

export function getFolderGroup(file: FileNode): string {
  const parts = file.folder === "." ? [] : file.folder.split("/");
  if (parts.length === 0) {
    return "(root)";
  }
  if (parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0]!;
}

export interface BuildGraphOptions {
  visibleRoles: Record<FileRole, boolean>;
  expandedFolders: ReadonlySet<string>;
  searchQuery: string;
  selectedFile?: string | null;
  focusedFiles?: readonly string[];
}

export function buildGraphElements(
  analysis: AnalysisResult,
  options: BuildGraphOptions
): {
  elements: cytoscape.ElementDefinition[];
  visibleFiles: FileNode[];
  folderGroups: Array<[string, FileNode[]]>;
  effectiveExpanded: ReadonlySet<string>;
  hasExpandedGroups: boolean;
} {
  const cycleNodes = new Set<string>();
  const cycleEdges = new Set<string>();
  for (const cycle of analysis.cycles) {
    for (let i = 0; i < cycle.files.length; i += 1) {
      cycleNodes.add(cycle.files[i]!);
      if (i + 1 < cycle.files.length) {
        cycleEdges.add(`${cycle.files[i]}->${cycle.files[i + 1]}`);
      }
    }
  }

  const hotspotScoreByFile = new Map<string, number>();
  let maxScore = 1;
  for (const f of analysis.files) {
    const churn = analysis.gitStats[f.path]?.churn ?? 0;
    const score = churn * f.complexity;
    hotspotScoreByFile.set(f.path, score);
    if (score > maxScore) {
      maxScore = score;
    }
  }

  const q = options.searchQuery.trim().toLowerCase();
  const visibleFiles = analysis.files.filter((f) => {
    if (!options.visibleRoles[f.role]) {
      return false;
    }
    if (q.length > 0) {
      return f.path.toLowerCase().includes(q);
    }
    return true;
  });

  const groupMap = new Map<string, FileNode[]>();
  for (const f of visibleFiles) {
    const group = getFolderGroup(f);
    const list = groupMap.get(group) ?? [];
    list.push(f);
    groupMap.set(group, list);
  }
  const folderGroups = [...groupMap.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  );

  const effectiveExpanded =
    q.length > 0
      ? new Set(folderGroups.map(([name]) => name))
      : options.expandedFolders;

  const focusedSet = new Set(options.focusedFiles ?? []);
  const elements: cytoscape.ElementDefinition[] = [];
  const fileToFolder = new Map<string, string>();
  const visibleFileSet = new Set(visibleFiles.map((f) => f.path));
  let hasExpandedGroups = false;

  for (const [folderName, files] of folderGroups) {
    const isExpanded = effectiveExpanded.has(folderName);
    const maxHotspot = files.reduce(
      (m, f) => Math.max(m, hotspotScoreByFile.get(f.path) ?? 0),
      0
    );
    const hasCycle = files.some((f) => cycleNodes.has(f.path));
    const totalComplexity = files.reduce((sum, f) => sum + f.complexity, 0);
    const totalCommits = files.reduce(
      (sum, f) => sum + (analysis.gitStats[f.path]?.commitCount ?? 0),
      0
    );
    const roleCounts = new Map<FileRole, number>();
    for (const f of files) {
      roleCounts.set(f.role, (roleCounts.get(f.role) ?? 0) + 1);
    }
    const rolesSummary = [...roleCounts.entries()]
      .map(([r, c]) => `${r} (${c})`)
      .join(", ");

    if (!isExpanded) {
      const nodeId = `folder:${folderName}`;
      const label = `${folderName} (${files.length})`;
      const heat = Math.min(1, maxHotspot / maxScore);
      const nodeWidth = Math.max(
        142,
        Math.min(270, Math.round(label.length * 8.6 + 34))
      );
      const nodeHeight = Math.round(40 + heat * 10);
      for (const f of files) {
        fileToFolder.set(f.path, nodeId);
      }
      elements.push({
        data: {
          id: nodeId,
          label,
          nodeWidth,
          nodeHeight,
          nodeType: "collapsed-folder",
          folderName,
          fileCount: files.length,
          filePaths: files.map((f) => f.path),
          rolesSummary,
          complexity: totalComplexity,
          commits: totalCommits,
          hasCycle: hasCycle ? "yes" : "no",
          focused: files.some((f) => focusedSet.has(f.path)) ? "yes" : "no",
          heat
        }
      });
    } else {
      hasExpandedGroups = true;
      const parentId = `group:${folderName}`;
      elements.push({
        data: {
          id: parentId,
          label: `${folderName} (${files.length})`,
          nodeType: "expanded-group",
          folderName,
          fileCount: files.length
        }
      });
      for (const f of files) {
        fileToFolder.set(f.path, f.path);
        const score = hotspotScoreByFile.get(f.path) ?? 0;
        const heat = score / maxScore;
        const shortName =
          folderName !== "(root)" && f.path.startsWith(`${folderName}/`)
            ? f.path.slice(folderName.length + 1)
            : (f.path.split("/").slice(-1)[0] ?? f.path);
        const stats = analysis.gitStats[f.path];
        elements.push({
          data: {
            id: f.path,
            parent: parentId,
            label: shortName,
            fullPath: f.path,
            folderName,
            nodeType: "file",
            role: f.role,
            complexity: f.complexity,
            commits: stats?.commitCount ?? 0,
            churn: stats?.churn ?? 0,
            selected: f.path === options.selectedFile ? "yes" : "no",
            focused: focusedSet.has(f.path) ? "yes" : "no",
            hasCycle: cycleNodes.has(f.path) ? "yes" : "no",
            size: Math.round(28 + heat * 26),
            heat
          }
        });
      }
    }
  }

  const addedEdges = new Map<
    string,
    { source: string; target: string; count: number; isCycle: boolean }
  >();

  for (const edge of analysis.edges) {
    if (edge.kind !== "import") {
      continue;
    }
    if (!visibleFileSet.has(edge.fromFile) || !visibleFileSet.has(edge.toFile)) {
      continue;
    }
    const source = fileToFolder.get(edge.fromFile);
    const target = fileToFolder.get(edge.toFile);
    if (!source || !target || source === target) {
      continue;
    }
    const key = `${source}->${target}`;
    const isCycle = cycleEdges.has(`${edge.fromFile}->${edge.toFile}`);
    const existing = addedEdges.get(key);
    if (existing) {
      existing.count += 1;
      existing.isCycle = existing.isCycle || isCycle;
    } else {
      addedEdges.set(key, { source, target, count: 1, isCycle });
    }
  }

  for (const [key, e] of addedEdges.entries()) {
    const edgeWidth = Number(
      (1.6 + Math.min(6.4, Math.sqrt(e.count) * 1.35)).toFixed(2)
    );
    const hoverLabel = e.count === 1 ? "1 import" : `${e.count} imports`;
    elements.push({
      data: {
        id: `edge:${key}`,
        source: e.source,
        target: e.target,
        count: e.count,
        edgeWidth,
        hoverLabel,
        isCycle: e.isCycle ? "yes" : "no"
      }
    });
  }

  return {
    elements,
    visibleFiles,
    folderGroups,
    effectiveExpanded,
    hasExpandedGroups
  };
}

/**
 * Arrange collapsed folders in balanced top-to-bottom dependency tiers
 * (entry adapters at top, shared hubs/foundations below) so dense repos
 * fit within the canvas at readable zoom without hairball clustering.
 */
function computeLayeredFolderLayout(
  cy: cytoscape.Core
): cytoscape.LayoutOptions {
  const nodes = cy.nodes().toArray();
  const count = nodes.length;
  if (count <= 1) {
    return { name: "grid", animate: false, fit: false, padding: 36 };
  }

  // Compute flow score and include each node's actual rendered width so adjacent pills never touch.
  const scored = nodes
    .map((n) => {
      const inDeg = n.indegree(false);
      const outDeg = n.outdegree(false);
      const label = String(n.data("label") ?? n.id());
      const width = Number(n.data("nodeWidth") ?? 160);
      const flowScore = inDeg * 1.4 - outDeg;
      return { id: n.id(), inDeg, outDeg, flowScore, label, width };
    })
    .sort((a, b) =>
      a.flowScore !== b.flowScore
        ? a.flowScore - b.flowScore
        : a.label.localeCompare(b.label)
    );

  const maxPerRow = count <= 3 ? 1 : count <= 8 ? 3 : 4;
  const rows: Array<typeof scored> = [];
  for (let i = 0; i < scored.length; i += maxPerRow) {
    rows.push(scored.slice(i, i + maxPerRow));
  }

  const colGap = count <= 6 ? 40 : 28;
  const rowSpacing = count <= 3 ? 120 : 104;
  const positions: Record<string, { x: number; y: number }> = {};

  rows.forEach((row, rowIdx) => {
    const totalRowWidth =
      row.reduce((sum, item) => sum + item.width, 0) +
      Math.max(0, row.length - 1) * colGap;
    const staggerX = rows.length > 2 && rowIdx % 2 === 1 ? 26 : 0;
    const y = rowIdx * rowSpacing;
    let cursorX = -totalRowWidth / 2 + staggerX;
    for (const item of row) {
      positions[item.id] = {
        x: cursorX + item.width / 2,
        y
      };
      cursorX += item.width + colGap;
    }
  });

  return {
    name: "preset",
    positions,
    animate: false,
    fit: false,
    padding: 28
  } as cytoscape.LayoutOptions;
}

/**
 * Scale node font sizes dynamically relative to current zoom so rendered
 * label text stays >= 12px on screen even when viewing dense folder graphs.
 */
function syncScreenReadableFonts(cy: cytoscape.Core): void {
  const zoom = Math.max(0.4, cy.zoom());
  const folderFont = Math.min(18, Math.max(13, Math.ceil(MIN_SCREEN_FONT_PX / zoom)));
  const fileFont = Math.min(20, Math.max(12.5, Math.ceil(MIN_SCREEN_FONT_PX / zoom)));
  const edgeFont = Math.min(18, Math.max(12, Math.ceil(12 / zoom)));

  cy.nodes('[nodeType="collapsed-folder"]').style("font-size", folderFont);
  cy.nodes('[nodeType="expanded-group"]').style("font-size", fileFont);
  cy.nodes('[nodeType="file"]').style("font-size", fileFont);
  cy.edges().style("font-size", edgeFont);
}

function fitGraphWithZoomCap(
  cy: cytoscape.Core,
  target?: cytoscape.CollectionReturnValue
): void {
  const nodes = target && target.length > 0 ? target : cy.nodes();
  if (nodes.length === 0) {
    return;
  }
  cy.resize();
  cy.fit(nodes, 42);
  if (cy.zoom() > MAX_FIT_ZOOM) {
    cy.zoom(MAX_FIT_ZOOM);
    if (!target || target.length === 0) {
      cy.center();
    } else {
      cy.center(nodes);
    }
  }
  syncScreenReadableFonts(cy);
}

function applySelectionAndNeighborHighlight(
  cy: cytoscape.Core,
  activeNodeId: string | null,
  focusedFileIds: readonly string[],
  selectedFile: string | null,
  selectedFolder: string | null
): void {
  cy.elements().removeClass(
    "dimmed neighbor active-edge selected-node focused-node"
  );

  // Persistent visual states for selected node and finding-focused files
  if (selectedFile) {
    cy.getElementById(selectedFile).addClass("selected-node");
  }
  if (selectedFolder) {
    cy.getElementById(`folder:${selectedFolder}`).addClass("selected-node");
  }
  const focusedSet = new Set(focusedFileIds);
  for (const filePath of focusedSet) {
    const fileEl = cy.getElementById(filePath);
    if (fileEl.length > 0) {
      fileEl.addClass("focused-node");
    }
  }

  // Spotlight either the currently hovered/selected single node OR the finding target set
  if (activeNodeId) {
    const activeNode = cy.getElementById(activeNodeId);
    if (activeNode.length > 0 && activeNode.isNode()) {
      const connectedEdges = activeNode.connectedEdges();
      const neighbors = connectedEdges.connectedNodes();
      const keepNodes = activeNode.union(neighbors).union(activeNode.parent());
      cy.nodes().difference(keepNodes).addClass("dimmed");
      cy.edges().difference(connectedEdges).addClass("dimmed");
      neighbors.addClass("neighbor");
      connectedEdges.addClass("active-edge");
      return;
    }
  }

  if (focusedSet.size > 0) {
    let focusNodes = cy.collection();
    for (const filePath of focusedSet) {
      const n = cy.getElementById(filePath);
      if (n.length > 0) {
        focusNodes = focusNodes.union(n);
      }
    }
    if (focusNodes.length > 0) {
      const internalEdges = focusNodes.edgesWith(focusNodes);
      const relatedEdges =
        internalEdges.length > 0 ? internalEdges : focusNodes.connectedEdges();
      const keepNodes = focusNodes
        .union(relatedEdges.connectedNodes())
        .union(focusNodes.parents());
      cy.nodes().difference(keepNodes).addClass("dimmed");
      cy.edges().difference(relatedEdges).addClass("dimmed");
      relatedEdges.addClass("active-edge");
    }
  }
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

  // Reset collapsed state when switching repo
  useEffect(() => {
    setExpandedFolders(new Set());
    setSearchQuery("");
    setFoldersOpen(false);
    setTooltip(null);
  }, [analysis.repoPath]);

  // Expand parent folders whenever a finding asks to focus specific files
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

  // Close Folders dropdown on outside click or Escape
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

  // Keep latest callbacks in refs so Cytoscape isn't torn down on parent re-renders
  const callbacksRef = useRef({
    onSelectFile,
    onSelectFolder,
    onClearSelection,
    selectedFile,
    selectedFolder,
    focusedFiles
  });
  callbacksRef.current = {
    onSelectFile,
    onSelectFolder,
    onClearSelection,
    selectedFile,
    selectedFolder,
    focusedFiles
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
            color: "#cbd5e1",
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
            padding: "20px"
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

    const layout = cy.layout(
      !hasExpandedGroups
        ? computeLayeredFolderLayout(cy)
        : ({
            name: "cose",
            animate: false,
            fit: false,
            nodeDimensionsIncludeLabels: true,
            nestingFactor: 0.15,
            nodeOverlap: 36,
            nodeRepulsion: () => 36000,
            idealEdgeLength: () => 155,
            padding: 36
          } as cytoscape.LayoutOptions)
    );
    layout.run();

    fitGraphWithZoomCap(cy);
    const rafId = requestAnimationFrame(() => {
      fitGraphWithZoomCap(cy);
    });

    cy.on("zoom", () => {
      syncScreenReadableFonts(cy);
    });

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => fitGraphWithZoomCap(cy))
        : null;
    observer?.observe(container);

    const getCurrentActiveId = (): string | null => {
      const c = callbacksRef.current;
      return (
        hoveredNodeIdRef.current ??
        c.selectedFile ??
        (c.selectedFolder ? `folder:${c.selectedFolder}` : null)
      );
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

  // Sync visual highlights without re-running layout on clicks
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    const activeId =
      hoveredNodeIdRef.current ??
      selectedFile ??
      (selectedFolder ? `folder:${selectedFolder}` : null);
    applySelectionAndNeighborHighlight(
      cy,
      activeId,
      focusedFiles,
      selectedFile,
      selectedFolder
    );
  }, [elements, selectedFile, selectedFolder, focusedFiles]);

  // Zoom smoothly to focused files when clicking a finding or Start-here item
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
        // Include direct neighbors when focusing small 1-2 node targets so zoom gives context without clipping
        const frame =
          target.length <= 2
            ? target.union(target.connectedEdges().connectedNodes().filter('[nodeType="file"]'))
            : target;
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
      <div className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="search"
            aria-label="Filter graph files"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search files or folders..."
            className="w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
          <div className="flex items-center gap-1">
            {ALL_ROLES.map((role) => (
              <label
                key={role}
                className="flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[11px] capitalize text-slate-300"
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
          <label className="flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-300">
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
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
            >
              Folders ({folderGroups.length}) {foldersOpen ? "▴" : "▾"}
            </button>
            {foldersOpen && (
              <div
                role="menu"
                aria-label="Folder groups"
                className="absolute right-0 top-full z-30 mt-1 max-h-64 w-64 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 p-1.5 shadow-xl"
              >
                <div className="mb-1 flex items-center justify-between border-b border-slate-800 px-1.5 pb-1 text-[10px] text-slate-400">
                  <span>Toggle folder expansion</span>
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
                      className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] ${
                        expanded
                          ? "bg-sky-500/15 text-sky-200"
                          : "text-slate-300 hover:bg-slate-800"
                      }`}
                    >
                      <span className="truncate font-mono">{name}</span>
                      <span className="ml-2 shrink-0 text-[10px] text-slate-400">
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
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
          >
            Expand All
          </button>
          <button
            type="button"
            onClick={() => setExpandedFolders(new Set())}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
          >
            Collapse All
          </button>
        </div>
      </div>

      {/* Cytoscape canvas fills available height (>=55% of viewport height) */}
      <div className="relative min-h-[425px] w-full flex-1 overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
        <div
          ref={containerRef}
          data-testid="cytoscape-canvas"
          className="h-full w-full"
        />

        {/* Selected collapsed-folder quick expand badge */}
        {selectedFolder && !effectiveExpanded.has(selectedFolder) && (
          <div className="absolute left-3 top-3 z-20 flex items-center gap-2 rounded-lg border border-sky-500/50 bg-slate-900/95 px-2.5 py-1.5 text-xs shadow-lg">
            <span className="font-mono text-sky-300">{selectedFolder}</span>
            <button
              type="button"
              onClick={() =>
                setExpandedFolders((prev) => {
                  const next = new Set(prev);
                  next.add(selectedFolder);
                  return next;
                })
              }
              className="rounded bg-sky-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-sky-500"
            >
              Expand folder
            </button>
            <button
              type="button"
              onClick={onClearSelection}
              className="text-[11px] text-slate-400 hover:text-slate-200"
            >
              Clear
            </button>
          </div>
        )}

        {/* Hover Tooltip (path, role, complexity, commits / edge count) */}
        {tooltip && (
          <div
            role="status"
            style={{
              left: Math.min(Math.max(12, tooltip.x + 14), Math.max(12, containerWidth - 270)),
              top: Math.min(Math.max(12, tooltip.y + 14), Math.max(12, containerHeight - 115))
            }}
            className="pointer-events-none absolute z-30 w-64 rounded-lg border border-slate-700 bg-slate-900/95 p-2.5 text-[11px] shadow-2xl"
          >
            {tooltip.kind === "file" ? (
              <div className="space-y-1">
                <div className="truncate font-mono font-semibold text-sky-300">
                  {tooltip.path}
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-slate-300">
                  <span>Role: {tooltip.role}</span>
                  <span>Complexity: {tooltip.complexity}</span>
                  <span>Commits: {tooltip.commits}</span>
                  <span>Churn: {tooltip.churn}</span>
                </div>
                {tooltip.hasCycle && (
                  <div className="text-[10px] font-medium text-rose-300">
                    Cycle participant
                  </div>
                )}
              </div>
            ) : tooltip.kind === "folder" ? (
              <div className="space-y-1">
                <div className="truncate font-mono font-semibold text-sky-300">
                  {tooltip.folderName} ({tooltip.fileCount} files)
                </div>
                <div className="text-slate-300">Roles: {tooltip.rolesSummary}</div>
                <div className="flex items-center justify-between text-slate-300">
                  <span>Complexity sum: {tooltip.complexity}</span>
                  <span>Commits: {tooltip.commits}</span>
                </div>
                <div className="text-[10px] text-slate-400">
                  Click to filter findings · Double-click to expand
                </div>
              </div>
            ) : (
              <div className="space-y-0.5">
                <div className="font-mono text-sky-300">
                  {tooltip.source} -&gt; {tooltip.target}
                </div>
                <div className="font-medium text-slate-100">
                  {tooltip.count} import {tooltip.count === 1 ? "edge" : "edges"}
                  {tooltip.isCycle ? " (cycle link)" : ""}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact single-line Legend */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm border-2 border-rose-500 bg-slate-900" />
            Red border = cycle
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-gradient-to-r from-sky-500 to-orange-500" />
            Size / heat = churn × complexity
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-1 w-4 rounded bg-slate-400" />
            Edge width = import count (hover for count)
          </span>
        </div>
        <span>
          {visibleFiles.length}/{analysis.files.length} files · {folderGroups.length} folders
        </span>
      </div>
    </div>
  );
}
