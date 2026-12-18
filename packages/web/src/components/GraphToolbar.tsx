import type { FileNode, FileRole } from "@code-archaeologist/engine/types";
import { useEffect, useRef, useState } from "react";

const ALL_ROLES: readonly FileRole[] = ["source", "test", "example", "config"];

interface GraphToolbarProps {
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  visibleRoles: Record<FileRole, boolean>;
  onToggleRole: (role: FileRole) => void;
  highlightCycles: boolean;
  onToggleCycles: () => void;
  folderGroups: Array<[string, FileNode[]]>;
  effectiveExpanded: ReadonlySet<string>;
  onToggleFolder: (folderName: string) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
}

export function GraphToolbar({
  searchQuery,
  onChangeSearch,
  visibleRoles,
  onToggleRole,
  highlightCycles,
  onToggleCycles,
  folderGroups,
  effectiveExpanded,
  onToggleFolder,
  onExpandAll,
  onCollapseAll
}: GraphToolbarProps) {
  const [foldersOpen, setFoldersOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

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

  return (
    <div className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-[13px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="search"
          aria-label="Filter graph files"
          value={searchQuery}
          onChange={(e) => onChangeSearch(e.target.value)}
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
                onChange={() => onToggleRole(role)}
              />
              {role}
            </label>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={highlightCycles}
            onChange={onToggleCycles}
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
                    onClick={() => onToggleFolder(name)}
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
          onClick={onExpandAll}
          className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-100 hover:bg-slate-700"
        >
          Expand All
        </button>
        <button
          type="button"
          onClick={onCollapseAll}
          className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-100 hover:bg-slate-700"
        >
          Collapse All
        </button>
      </div>
    </div>
  );
}
