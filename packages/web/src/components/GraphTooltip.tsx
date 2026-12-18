import type { FileRole } from "@code-archaeologist/engine/types";

export type HoverTooltip =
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

interface GraphTooltipCardProps {
  tooltip: HoverTooltip;
  containerWidth: number;
  containerHeight: number;
}

export function GraphTooltipCard({
  tooltip,
  containerWidth,
  containerHeight
}: GraphTooltipCardProps) {
  return (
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
            <div className="font-medium text-rose-300">Cycle participant</div>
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
  );
}
