import type {
  Confidence,
  Evidence,
  Finding,
  FindingKind
} from "@code-archaeologist/engine/types";
import { useMemo, useState } from "react";

interface FindingsNodeFilter {
  label: string;
  files: readonly string[];
}

interface FindingsPanelProps {
  findings: readonly Finding[];
  selectedFindingId: string | null;
  nodeFilter?: FindingsNodeFilter | null;
  onClearNodeFilter?: () => void;
  onSelectFinding?: (finding: Finding) => void;
  onSelectEvidence: (finding: Finding, evidence: Evidence) => void;
}

function findingMatchesFiles(
  finding: Finding,
  fileSet: ReadonlySet<string>
): boolean {
  for (const ev of finding.evidence) {
    if (ev.file && fileSet.has(ev.file)) {
      return true;
    }
  }
  for (const rel of finding.relations) {
    if (
      (rel.fromFile && fileSet.has(rel.fromFile)) ||
      (rel.toFile && fileSet.has(rel.toFile))
    ) {
      return true;
    }
  }
  return false;
}

const KIND_LABELS: Record<FindingKind | "all", string> = {
  all: "All Kinds",
  "circular-dependency": "Cycles",
  hotspot: "Hotspots",
  "hidden-coupling": "Hidden Coupling",
  "unused-export": "Unused Exports",
  "high-complexity": "Top Complexity"
};

export function FindingsPanel({
  findings,
  selectedFindingId,
  nodeFilter,
  onClearNodeFilter,
  onSelectFinding,
  onSelectEvidence
}: FindingsPanelProps) {
  const [kindFilter, setKindFilter] = useState<FindingKind | "all">("all");
  const [confidenceFilter, setConfidenceFilter] = useState<Confidence | "all">("all");
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const nodeFileSet =
      nodeFilter && nodeFilter.files.length > 0 ? new Set(nodeFilter.files) : null;
    return findings.filter((f) => {
      if (nodeFileSet && !findingMatchesFiles(f, nodeFileSet)) {
        return false;
      }
      if (kindFilter !== "all" && f.kind !== kindFilter) {
        return false;
      }
      if (confidenceFilter !== "all" && f.confidence !== confidenceFilter) {
        return false;
      }
      if (q.length > 0 && !f.claim.toLowerCase().includes(q) && !f.id.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [findings, kindFilter, confidenceFilter, search, nodeFilter]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2 py-1.5 text-xs">
        <select
          aria-label="Filter findings by kind"
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value as FindingKind | "all")}
          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
        >
          {(Object.keys(KIND_LABELS) as Array<FindingKind | "all">).map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter findings by confidence"
          value={confidenceFilter}
          onChange={(e) =>
            setConfidenceFilter(e.target.value as Confidence | "all")
          }
          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
        >
          <option value="all">All Confidence</option>
          <option value="confirmed">Confirmed only</option>
          <option value="possible">Possible only</option>
        </select>

        <input
          type="search"
          aria-label="Search findings"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search claims..."
          className="min-w-[120px] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200 placeholder:text-slate-500"
        />
        <span className="text-[11px] text-slate-400">{filtered.length} shown</span>
      </div>

      {nodeFilter && (
        <div className="flex shrink-0 items-center justify-between gap-2 rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-200">
          <span className="truncate">
            Filtered to graph node <code className="font-mono">{nodeFilter.label}</code>{" "}
            ({filtered.length} {filtered.length === 1 ? "finding" : "findings"})
          </span>
          {onClearNodeFilter && (
            <button
              type="button"
              onClick={onClearNodeFilter}
              className="shrink-0 rounded border border-sky-500/40 px-1.5 py-0.5 text-[10px] hover:bg-sky-500/20"
            >
              Show all
            </button>
          )}
        </div>
      )}

      <div
        data-testid="findings-scroll-list"
        className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1"
      >
        {filtered.length === 0 ? (
          <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 text-xs text-slate-400">
            No findings match the current filters.
          </div>
        ) : (
          filtered.map((f) => {
            const isSelected = f.id === selectedFindingId;
            return (
              <article
                key={f.id}
                onClick={() => onSelectFinding?.(f)}
                className={`cursor-pointer rounded-lg border p-2.5 text-xs transition ${
                  isSelected
                    ? "border-sky-500/80 bg-slate-900 ring-1 ring-sky-500/30"
                    : "border-slate-800 bg-slate-900/60 hover:border-slate-700"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                        f.confidence === "confirmed"
                          ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          : "border border-amber-500/40 bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {f.confidence}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                      {f.kind}
                    </span>
                  </div>
                </div>

                <p className="mt-1 font-medium text-slate-100">{f.claim}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {f.confidenceReason}
                </p>

                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {f.evidence.map((ev, idx) => {
                    if (ev.source === "code") {
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectEvidence(f, ev);
                          }}
                          className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-left font-mono text-[11px] text-sky-300 hover:bg-sky-500/20"
                        >
                          CODE {ev.file}:{ev.startLine}
                          {ev.endLine !== ev.startLine ? `-${ev.endLine}` : ""}
                        </button>
                      );
                    }
                    if (ev.source === "git") {
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectEvidence(f, ev);
                          }}
                          className="rounded border border-purple-500/40 bg-purple-500/10 px-2 py-0.5 text-left text-[11px] text-purple-200 hover:bg-purple-500/20"
                        >
                          GIT: {ev.summary} ({ev.commits.slice(0, 3).map((c) => c.slice(0, 7)).join(", ")})
                        </button>
                      );
                    }
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectEvidence(f, ev);
                        }}
                        className="rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-left text-[11px] text-slate-300 hover:bg-slate-700"
                      >
                        METRIC {ev.name}={ev.value} (cutoff {ev.threshold})
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
