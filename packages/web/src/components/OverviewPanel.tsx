import type { AnalysisResult } from "@code-archaeologist/engine/types";
import { useMemo } from "react";

interface OverviewPanelProps {
  analysis: AnalysisResult;
  onSelectFile: (filePath: string) => void;
}

export function OverviewPanel({ analysis, onSelectFile }: OverviewPanelProps) {
  const hotspots = useMemo(() => {
    const fileMap = new Map(analysis.files.map((f) => [f.path, f]));
    return analysis.findings
      .filter((f) => f.kind === "hotspot")
      .map((f) => {
        const file = f.evidence.find((e) => e.file)?.file ?? f.id;
        const stats = analysis.gitStats[file];
        const comp = fileMap.get(file)?.complexity ?? 0;
        return {
          file,
          commits: stats?.commitCount ?? 0,
          churn: stats?.churn ?? 0,
          complexity: comp,
          score: (stats?.churn ?? 0) * comp
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
  }, [analysis]);

  const couplings = useMemo(() => {
    return analysis.findings
      .filter((f) => f.kind === "hidden-coupling")
      .map((f) => {
        const rel = f.relations[0];
        return analysis.coChanges.find(
          (c) => c.fileA === rel?.fromFile && c.fileB === rel?.toFile
        );
      })
      .filter((c): c is NonNullable<typeof c> => Boolean(c))
      .slice(0, 8);
  }, [analysis]);

  return (
    <div className="h-full space-y-4 overflow-y-auto pr-1 text-xs">
      {/* Honest Warnings */}
      {analysis.warnings.length > 0 && (
        <section className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
          <h3 className="font-semibold text-amber-200">
            Analysis Warnings ({analysis.warnings.length})
          </h3>
          <ul className="mt-1.5 space-y-1 text-[11px] text-amber-100/90">
            {analysis.warnings.slice(0, 10).map((w, i) => (
              <li key={i}>
                <code className="font-mono text-amber-300">{w.code}</code>:{" "}
                {w.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Top Hotspots */}
      <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
        <h3 className="font-semibold text-slate-100">
          Top Hotspots (Churn × Complexity)
        </h3>
        {hotspots.length === 0 ? (
          <p className="mt-1 text-slate-400">
            No Git hotspot rankings available (Git history unavailable or no churn).
          </p>
        ) : (
          <table className="mt-2 w-full text-left text-[11px]">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-1">File</th>
                <th className="py-1 text-right">Commits</th>
                <th className="py-1 text-right">Churn</th>
                <th className="py-1 text-right">Complexity</th>
                <th className="py-1 text-right">Score</th>
              </tr>
            </thead>
            <tbody>
              {hotspots.map((h) => (
                <tr key={h.file} className="border-b border-slate-800/60">
                  <td className="py-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectFile(h.file)}
                      className="font-mono text-sky-300 hover:underline"
                    >
                      {h.file}
                    </button>
                  </td>
                  <td className="py-1.5 text-right text-slate-300">{h.commits}</td>
                  <td className="py-1.5 text-right text-slate-300">{h.churn}</td>
                  <td className="py-1.5 text-right text-slate-300">{h.complexity}</td>
                  <td className="py-1.5 text-right font-semibold text-orange-300">
                    {h.score.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Top Hidden Coupling */}
      <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
        <h3 className="font-semibold text-slate-100">
          Hidden Co-Change Coupling (No Import Edge)
        </h3>
        <p className="mt-0.5 text-[11px] text-slate-400">
          Non-sibling cross-module pairs are ranked ahead of sibling-pattern files.
        </p>
        {couplings.length === 0 ? (
          <p className="mt-1.5 text-slate-400">
            No qualifying hidden co-change pairs detected.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {couplings.map((c) => (
              <li
                key={`${c.fileA}|${c.fileB}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950 px-2.5 py-1.5"
              >
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                  <button
                    type="button"
                    onClick={() => onSelectFile(c.fileA)}
                    className="text-sky-300 hover:underline"
                  >
                    {c.fileA}
                  </button>
                  <span className="text-slate-500">↔</span>
                  <button
                    type="button"
                    onClick={() => onSelectFile(c.fileB)}
                    className="text-sky-300 hover:underline"
                  >
                    {c.fileB}
                  </button>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      c.siblingPattern
                        ? "bg-amber-500/15 text-amber-300"
                        : "bg-sky-500/15 text-sky-300"
                    }`}
                  >
                    {c.siblingPattern ? "sibling-pattern" : "cross-module"}
                  </span>
                  <span>shared={c.sharedCommits}</span>
                  <span>J={c.jaccard.toFixed(3)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Methodology & Limitations */}
      <section className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 text-[11px] text-slate-400">
        <h3 className="font-semibold text-slate-200">
          Static &amp; Git Methodology Notes
        </h3>
        <p className="mt-1">{analysis.callResolutionNote}</p>
        <p className="mt-1">{analysis.gitNote}</p>
      </section>
    </div>
  );
}
