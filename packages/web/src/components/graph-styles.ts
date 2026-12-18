import type cytoscape from "cytoscape";

export function createCytoscapeStylesheet(
  highlightCycles: boolean
): cytoscape.StylesheetJson {
  return [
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
      // Hide labels on unrelated file dots so focused nodes and direct neighbors stay clean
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
  ];
}
