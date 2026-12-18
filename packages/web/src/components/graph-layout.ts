import type {
  AnalysisResult,
  FileNode,
  FileRole
} from "@code-archaeologist/engine/types";
import type cytoscape from "cytoscape";

export const MAX_FIT_ZOOM = 1.2;
const MIN_SCREEN_FONT_PX = 12.5;

export interface BuildGraphOptions {
  visibleRoles: Record<FileRole, boolean>;
  expandedFolders: ReadonlySet<string>;
  searchQuery: string;
  selectedFile?: string | null;
  focusedFiles?: readonly string[];
}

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
 * Arrange collapsed folders in balanced dependency tiers sized to the live
 * canvas dimensions so wide viewports (1920x1080) avoid vertical dead space.
 */
export function computeLayeredFolderLayout(
  cy: cytoscape.Core
): cytoscape.LayoutOptions {
  const nodes = cy.nodes().toArray();
  const count = nodes.length;
  if (count <= 1) {
    return { name: "grid", animate: false, fit: false, padding: 36 };
  }

  const containerW = Math.max(600, cy.width() || 760);
  const containerH = Math.max(420, cy.height() || 540);

  const scored = nodes
    .map((n) => {
      const inDeg = n.indegree(false);
      const outDeg = n.outdegree(false);
      const label = String(n.data("label") ?? n.id());
      const width = Number(n.data("nodeWidth") ?? 160);
      const flowScore = inDeg * 1.4 - outDeg;
      return { id: n.id(), flowScore, label, width };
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

  const colGap = containerW >= 900 ? 44 : 28;
  const rowSpacing =
    count <= 3
      ? Math.max(120, Math.min(200, Math.round(containerH * 0.28)))
      : Math.max(
          98,
          Math.min(180, Math.floor((containerH - 80) / Math.max(1, rows.length - 0.35)))
        );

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
    padding: 24
  } as cytoscape.LayoutOptions;
}

/**
 * Arrange children of each expanded folder into a landscape-proportioned
 * concentric ellipse (high-degree hubs inside, leaf files outside) so
 * expanded folders use the wide canvas instead of stacking vertically.
 */
export function layoutExpandedGroupsLandscape(cy: cytoscape.Core): void {
  const expandedGroups = cy
    .nodes('[nodeType="expanded-group"]')
    .toArray() as cytoscape.NodeSingular[];
  if (expandedGroups.length === 0) {
    return;
  }

  let cursorX = 0;
  for (const group of expandedGroups) {
    const children = (group.children().toArray() as cytoscape.NodeSingular[]).sort(
      (a, b) => {
        const diff = b.degree(false) - a.degree(false);
        return diff !== 0 ? diff : a.id().localeCompare(b.id());
      }
    );
    const n = children.length;
    if (n === 0) {
      continue;
    }

    const innerCount = Math.min(n, Math.max(1, Math.min(6, Math.round(n * 0.25))));
    const midCount = Math.min(n - innerCount, Math.max(0, Math.round(n * 0.35)));
    const rings: Array<cytoscape.NodeSingular[]> = [
      children.slice(0, innerCount),
      children.slice(innerCount, innerCount + midCount),
      children.slice(innerCount + midCount)
    ].filter((r) => r.length > 0);

    const groupCenterX = cursorX;
    const baseStepY = n <= 8 ? 105 : 118;
    const aspectX = 1.48;

    let maxHalfWidth = 140;
    rings.forEach((ring, ringIdx) => {
      if (ringIdx === 0 && ring.length === 1) {
        ring[0]!.position({ x: groupCenterX, y: 0 });
        return;
      }
      const radiusY =
        rings.length === 1
          ? Math.max(110, ring.length * 26)
          : (ringIdx + (innerCount === 1 ? 0 : 0.7)) * baseStepY;
      const radiusX = Math.max(radiusY * aspectX, ring.length * 30);
      maxHalfWidth = Math.max(maxHalfWidth, radiusX + 90);

      ring.forEach((node, idx) => {
        const angle = (idx / ring.length) * Math.PI * 2 - Math.PI / 2;
        node.position({
          x: groupCenterX + Math.cos(angle) * radiusX,
          y: Math.sin(angle) * radiusY
        });
      });
    });

    cursorX += maxHalfWidth * 2 + 120;
  }

  // Park any remaining collapsed folders neatly in a row below expanded groups
  const collapsed = cy
    .nodes('[nodeType="collapsed-folder"]')
    .toArray() as cytoscape.NodeSingular[];
  if (collapsed.length > 0) {
    const maxY = cy
      .nodes('[nodeType="expanded-group"]')
      .boundingBox({ includeLabels: true }).y2;
    const perRow = Math.min(collapsed.length, 5);
    const colGap = 28;
    let rowIdx = 0;
    for (let i = 0; i < collapsed.length; i += perRow) {
      const row = collapsed.slice(i, i + perRow);
      const totalW =
        row.reduce((s, n) => s + Number(n.data("nodeWidth") ?? 160), 0) +
        (row.length - 1) * colGap;
      let cx = -totalW / 2;
      const y = maxY + 95 + rowIdx * 90;
      for (const n of row) {
        const w = Number(n.data("nodeWidth") ?? 160);
        n.position({ x: cx + w / 2, y });
        cx += w + colGap;
      }
      rowIdx += 1;
    }
  }
}

/**
 * Push apart any overlapping top-level boxes (expanded compound folders and
 * collapsed folder nodes) so expanded file graphs never sit over sibling folders.
 */
export function separateTopLevelGroups(cy: cytoscape.Core): void {
  const topNodes = cy
    .nodes()
    .filter((n) => n.parent().length === 0)
    .toArray() as cytoscape.NodeSingular[];
  if (topNodes.length < 2) {
    return;
  }

  const margin = 28;
  for (let pass = 0; pass < 24; pass += 1) {
    let moved = false;
    for (let i = 0; i < topNodes.length; i += 1) {
      for (let j = i + 1; j < topNodes.length; j += 1) {
        const a = topNodes[i]!;
        const b = topNodes[j]!;
        const boxA = a.boundingBox({ includeLabels: true });
        const boxB = b.boundingBox({ includeLabels: true });

        const overlapX =
          Math.min(boxA.x2 + margin, boxB.x2 + margin) -
          Math.max(boxA.x1 - margin, boxB.x1 - margin);
        const overlapY =
          Math.min(boxA.y2 + margin, boxB.y2 + margin) -
          Math.max(boxA.y1 - margin, boxB.y1 - margin);

        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          const cxA = (boxA.x1 + boxA.x2) / 2;
          const cyA = (boxA.y1 + boxA.y2) / 2;
          const cxB = (boxB.x1 + boxB.x2) / 2;
          const cyB = (boxB.y1 + boxB.y2) / 2;

          let dx = 0;
          let dy = 0;
          if (overlapX < overlapY) {
            dx = (cxB >= cxA ? 1 : -1) * (overlapX / 2 + 4);
          } else {
            dy = (cyB >= cyA ? 1 : -1) * (overlapY / 2 + 4);
          }

          const shiftTargetsA = a.isParent() ? a.descendants() : a;
          const shiftTargetsB = b.isParent() ? b.descendants() : b;
          shiftTargetsA.shift({ x: -dx, y: -dy });
          shiftTargetsB.shift({ x: dx, y: dy });
        }
      }
    }
    if (!moved) {
      break;
    }
  }
}

/**
 * Keep rendered labels >= 12px on screen regardless of zoom level.
 */
export function syncScreenReadableFonts(cy: cytoscape.Core): void {
  const zoom = Math.max(0.4, cy.zoom());
  const folderFont = Math.min(18, Math.max(13, Math.ceil(MIN_SCREEN_FONT_PX / zoom)));
  const fileFont = Math.min(20, Math.max(12.5, Math.ceil(MIN_SCREEN_FONT_PX / zoom)));
  const edgeFont = Math.min(18, Math.max(12, Math.ceil(12 / zoom)));

  cy.nodes('[nodeType="collapsed-folder"]').style("font-size", folderFont);
  cy.nodes('[nodeType="expanded-group"]').style("font-size", fileFont);
  cy.nodes('[nodeType="file"]').style("font-size", fileFont);
  cy.edges().style("font-size", edgeFont);
}

export function fitGraphWithZoomCap(
  cy: cytoscape.Core,
  target?: cytoscape.CollectionReturnValue
): void {
  const nodes = target && target.length > 0 ? target : cy.nodes();
  if (nodes.length === 0) {
    return;
  }
  cy.resize();
  const padding = target && target.length > 0 ? 56 : 26;
  cy.fit(nodes, padding);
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

export function applySelectionAndNeighborHighlight(
  cy: cytoscape.Core,
  activeNodeId: string | null,
  focusedFileIds: readonly string[],
  selectedFile: string | null,
  selectedFolder: string | null
): void {
  cy.elements().removeClass(
    "dimmed neighbor active-edge selected-node focused-node"
  );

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
