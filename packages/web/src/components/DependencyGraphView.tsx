import type {
  AnalysisResult,
  FileNode,
  FileRole
} from "@code-archaeologist/engine/types";
import cytoscape from "cytoscape";
import { useEffect, useMemo, useRef, useState } from "react";

interface DependencyGraphViewProps {
  analysis: AnalysisResult;
  selectedFile: string | null;
  onSelectFile: (filePath: string) => void;
}

const ALL_ROLES: readonly FileRole[] = ["source", "test", "example", "config"];

function getFolderGroup(file: FileNode): string {
  const parts = file.folder === "." ? [] : file.folder.split("/");
  if (parts.length === 0) {
    return ".";
  }
  if (parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0]!;
}

export function DependencyGraphView({
  analysis,
  selectedFile,
  onSelectFile
}: DependencyGraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);

  const [visibleRoles, setVisibleRoles] = useState<Record<FileRole, boolean>>({
    source: true,
    test: false,
    example: false,
    config: false
  });
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [highlightCycles, setHighlightCycles] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Reset collapsed state when switching repo
  useEffect(() => {
    setExpandedFolders(new Set());
    setSearchQuery("");
  }, [analysis.repoPath]);

  const { cycleNodes, cycleEdges } = useMemo(() => {
    const nodes = new Set<string>();
    const edges = new Set<string>();
    for (const cycle of analysis.cycles) {
      for (let i = 0; i < cycle.files.length; i += 1) {
        nodes.add(cycle.files[i]!);
        if (i + 1 < cycle.files.length) {
          edges.add(`${cycle.files[i]}->${cycle.files[i + 1]}`);
        }
      }
    }
    return { cycleNodes: nodes, cycleEdges: edges };
  }, [analysis.cycles]);

  const hotspotScoreByFile = useMemo(() => {
    const map = new Map<string, number>();
    let maxScore = 1;
    for (const f of analysis.files) {
      const churn = analysis.gitStats[f.path]?.churn ?? 0;
      const score = churn * f.complexity;
      map.set(f.path, score);
      if (score > maxScore) {
        maxScore = score;
      }
    }
    return { map, maxScore };
  }, [analysis.files, analysis.gitStats]);

  const visibleFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return analysis.files.filter((f) => {
      if (!visibleRoles[f.role]) {
        return false;
      }
      if (q.length > 0) {
        return f.path.toLowerCase().includes(q);
      }
      return true;
    });
  }, [analysis.files, visibleRoles, searchQuery]);

  const folderGroups = useMemo(() => {
    const map = new Map<string, FileNode[]>();
    for (const f of visibleFiles) {
      const group = getFolderGroup(f);
      const list = map.get(group) ?? [];
      list.push(f);
      map.set(group, list);
    }
    return [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }, [visibleFiles]);

  // Auto-expand folders when searching
  const effectiveExpanded = useMemo(() => {
    if (searchQuery.trim().length > 0) {
      return new Set(folderGroups.map(([name]) => name));
    }
    return expandedFolders;
  }, [expandedFolders, folderGroups, searchQuery]);

  const elements = useMemo(() => {
    const els: cytoscape.ElementDefinition[] = [];
    const fileToFolder = new Map<string, string>();
    const visibleFileSet = new Set(visibleFiles.map((f) => f.path));

    for (const [folderName, files] of folderGroups) {
      const isExpanded = effectiveExpanded.has(folderName);
      const maxHotspot = files.reduce(
        (m, f) => Math.max(m, hotspotScoreByFile.map.get(f.path) ?? 0),
        0
      );
      const hasCycle = files.some((f) => cycleNodes.has(f.path));

      if (!isExpanded) {
        const nodeId = `folder:${folderName}`;
        for (const f of files) {
          fileToFolder.set(f.path, nodeId);
        }
        els.push({
          data: {
            id: nodeId,
            label: `${folderName} (${files.length})`,
            nodeType: "collapsed-folder",
            folderName,
            hasCycle: hasCycle ? "yes" : "no",
            heat: Math.min(1, maxHotspot / hotspotScoreByFile.maxScore)
          }
        });
      } else {
        const parentId = `group:${folderName}`;
        els.push({
          data: {
            id: parentId,
            label: `${folderName} (${files.length})`,
            nodeType: "expanded-group",
            folderName
          }
        });
        for (const f of files) {
          fileToFolder.set(f.path, f.path);
          const score = hotspotScoreByFile.map.get(f.path) ?? 0;
          const heat = score / hotspotScoreByFile.maxScore;
          const shortName = f.path.split("/").slice(-1)[0] ?? f.path;
          els.push({
            data: {
              id: f.path,
              parent: parentId,
              label: shortName,
              fullPath: f.path,
              nodeType: "file",
              role: f.role,
              selected: f.path === selectedFile ? "yes" : "no",
              hasCycle: cycleNodes.has(f.path) ? "yes" : "no",
              size: Math.round(24 + heat * 28),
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
      els.push({
        data: {
          id: `edge:${key}`,
          source: e.source,
          target: e.target,
          label: e.count > 1 ? String(e.count) : "",
          isCycle: e.isCycle ? "yes" : "no"
        }
      });
    }

    return els;
  }, [
    analysis.edges,
    cycleEdges,
    cycleNodes,
    effectiveExpanded,
    folderGroups,
    hotspotScoreByFile,
    selectedFile,
    visibleFiles
  ]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    // jsdom has no layout/canvas engine; guard Cytoscape mount gracefully in unit smoke tests.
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
      layout: {
        name: "cose",
        animate: false,
        nodeRepulsion: () => 8500,
        idealEdgeLength: () => 95,
        padding: 24
      },
      style: [
        {
          selector: 'node[nodeType="collapsed-folder"]',
          style: {
            shape: "round-rectangle",
            width: "label",
            height: 36,
            padding: "10px",
            "background-color": "#1e293b",
            "border-width": 2,
            "border-color": highlightCycles
              ? 'mapData(heat, 0, 1, #38bdf8, #f97316)'
              : "#38bdf8",
            label: "data(label)",
            color: "#e2e8f0",
            "font-size": 11,
            "text-valign": "center",
            "text-halign": "center"
          }
        },
        {
          selector: 'node[nodeType="collapsed-folder"][hasCycle="yes"]',
          style: {
            "border-color": highlightCycles ? "#f43f5e" : "#38bdf8"
          }
        },
        {
          selector: 'node[nodeType="expanded-group"]',
          style: {
            "background-color": "#0f172a",
            "background-opacity": 0.65,
            "border-width": 1,
            "border-style": "dashed",
            "border-color": "#475569",
            label: "data(label)",
            color: "#94a3b8",
            "font-size": 10,
            "text-valign": "top",
            "text-halign": "center",
            padding: "14px"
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
            color: "#e2e8f0",
            "font-size": 10,
            "text-valign": "bottom",
            "text-margin-y": 4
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
          selector: 'node[nodeType="file"][selected="yes"]',
          style: {
            "border-color": "#fde047",
            "border-width": 4
          }
        },
        {
          selector: "edge",
          style: {
            width: 1.5,
            "line-color": "#475569",
            "target-arrow-color": "#475569",
            "target-arrow-shape": "triangle",
            "curve-style": "bezier",
            label: "data(label)",
            "font-size": 9,
            color: "#94a3b8"
          }
        },
        {
          selector: 'edge[isCycle="yes"]',
          style: {
            width: highlightCycles ? 2.5 : 1.5,
            "line-color": highlightCycles ? "#f43f5e" : "#475569",
            "target-arrow-color": highlightCycles ? "#f43f5e" : "#475569"
          }
        }
      ]
    });

    cy.on("tap", "node", (evt) => {
      const data = evt.target.data() as {
        nodeType?: string;
        folderName?: string;
        fullPath?: string;
      };
      if (data.nodeType === "collapsed-folder" && data.folderName) {
        setExpandedFolders((prev) => {
          const next = new Set(prev);
          next.add(data.folderName!);
          return next;
        });
      } else if (data.nodeType === "expanded-group" && data.folderName) {
        setExpandedFolders((prev) => {
          const next = new Set(prev);
          next.delete(data.folderName!);
          return next;
        });
      } else if (data.nodeType === "file" && data.fullPath) {
        onSelectFile(data.fullPath);
      }
    });

    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, [elements, highlightCycles, onSelectFile]);

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label="Filter graph files"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search files or folders..."
            className="w-48 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
          <div className="flex items-center gap-1.5">
            {ALL_ROLES.map((role) => (
              <label
                key={role}
                className="flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 capitalize text-slate-300"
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
          <label className="flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-300">
            <input
              type="checkbox"
              checked={highlightCycles}
              onChange={() => setHighlightCycles((v) => !v)}
            />
            Highlight cycles
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setExpandedFolders(new Set(folderGroups.map(([name]) => name)))
            }
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
          >
            Expand All
          </button>
          <button
            type="button"
            onClick={() => setExpandedFolders(new Set())}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
          >
            Collapse All
          </button>
        </div>
      </div>

      {/* Folder chips for keyboard / quick toggle */}
      <div className="flex flex-wrap gap-1 px-1">
        {folderGroups.slice(0, 18).map(([name, files]) => {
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
              className={`rounded px-2 py-0.5 text-[11px] border ${
                expanded
                  ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
              }`}
            >
              {expanded ? "▾ " : "▸ "}
              {name} ({files.length})
            </button>
          );
        })}
      </div>

      {/* Cytoscape canvas */}
      <div
        ref={containerRef}
        data-testid="cytoscape-canvas"
        className="min-h-[340px] flex-1 rounded-lg border border-slate-800 bg-slate-950"
      />
      <div className="flex items-center justify-between px-1 text-[11px] text-slate-400">
        <span>
          Showing {visibleFiles.length} of {analysis.files.length} files across{" "}
          {folderGroups.length} folder groups (click folder node to expand/collapse;
          node size/heat = churn × complexity)
        </span>
        <span>Red border = cycle participant</span>
      </div>
    </div>
  );
}
