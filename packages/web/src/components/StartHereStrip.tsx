import type { AnalysisResult, Finding } from "@code-archaeologist/engine/types";

interface StartHereStripProps {
  analysis: AnalysisResult;
  confirmedCount: number;
  possibleCount: number;
  topHotspot: Finding | null;
  runtimeCycle: Finding | null;
  hiddenCoupling: Finding | null;
  hotspotFile: string | null;
  onFocusFinding: (finding: Finding) => void;
  onStartImpactCheck: () => void;
}

export function StartHereStrip({
  analysis,
  confirmedCount,
  possibleCount,
  topHotspot,
  runtimeCycle,
  hiddenCoupling,
  hotspotFile,
  onFocusFinding,
  onStartImpactCheck
}: StartHereStripProps) {
  return (
    <section
      aria-label="Start here and summary metrics"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-1.5"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[13px] font-semibold text-slate-200">
          Start here:
        </span>
        {topHotspot && (
          <button
            type="button"
            onClick={() => onFocusFinding(topHotspot)}
            className="rounded border border-orange-500/40 bg-orange-500/15 px-2 py-0.5 text-xs font-medium text-orange-200 hover:bg-orange-500/25"
          >
            Top Hotspot
          </button>
        )}
        {runtimeCycle && (
          <button
            type="button"
            onClick={() => onFocusFinding(runtimeCycle)}
            className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
          >
            Runtime Cycle
          </button>
        )}
        {hiddenCoupling && (
          <button
            type="button"
            onClick={() => onFocusFinding(hiddenCoupling)}
            className="rounded border border-purple-500/40 bg-purple-500/15 px-2 py-0.5 text-xs font-medium text-purple-200 hover:bg-purple-500/25"
          >
            Hidden Coupling
          </button>
        )}
        {hotspotFile && (
          <button
            type="button"
            onClick={onStartImpactCheck}
            className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25"
          >
            Impact: {hotspotFile.split("/").slice(-1)[0]}
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-200">
        <span>
          Files:{" "}
          <strong className="text-slate-100">{analysis.stats.totalFiles}</strong>
        </span>
        <span>
          Edges (I/C):{" "}
          <strong className="text-slate-100">
            {analysis.stats.totalImportEdges}/{analysis.stats.totalCallEdges}
          </strong>
        </span>
        <span>
          Confirmed: <strong className="text-emerald-300">{confirmedCount}</strong>
        </span>
        <span>
          Possible: <strong className="text-amber-300">{possibleCount}</strong>
        </span>
        <span>
          Cycles (RT/Type):{" "}
          <strong className="text-rose-300">
            {analysis.stats.runtimeCycleSccs}/{analysis.stats.typeOnlyCycleSccs}
          </strong>
        </span>
        <span>
          Warnings:{" "}
          <strong className="text-slate-100">
            {analysis.stats.totalWarnings}
          </strong>
        </span>
      </div>
    </section>
  );
}
