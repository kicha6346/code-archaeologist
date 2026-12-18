import { getReportDownloadUrl, type AnalysisSummaryItem } from "../api.js";
import { AnalyzeRepoDialog } from "./AnalyzeRepoDialog.js";

interface AppHeaderProps {
  summaries: readonly AnalysisSummaryItem[];
  activeId: string;
  onSelectRepo: (id: string) => void;
  showAnalyzeBox: boolean;
  onToggleAnalyzeBox: () => void;
  localRepoInput: string;
  analyzingRepo: boolean;
  analyzeError: string | null;
  onChangeRepoInput: (val: string) => void;
  onSubmitAnalyze: (e: React.FormEvent) => void;
  onCloseAnalyze: () => void;
}

export function AppHeader({
  summaries,
  activeId,
  onSelectRepo,
  showAnalyzeBox,
  onToggleAnalyzeBox,
  localRepoInput,
  analyzingRepo,
  analyzeError,
  onChangeRepoInput,
  onSubmitAnalyze,
  onCloseAnalyze
}: AppHeaderProps) {
  return (
    <header className="shrink-0 border-b border-slate-800 bg-slate-900/90 px-4 py-1.5">
      <div className="mx-auto flex max-w-[1800px] flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h1 className="text-sm font-bold tracking-tight text-sky-300">
            Code Archaeologist
          </h1>
          <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-xs text-sky-200">
            Evidence-First JS/TS Analysis
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <select
            aria-label="Select repository analysis"
            value={activeId}
            onChange={(e) => onSelectRepo(e.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100"
          >
            {summaries.length === 0 && (
              <option value="">No analyses loaded</option>
            )}
            {summaries.map((s) => (
              <option key={s.id} value={s.id}>
                {s.repoName} ({s.stats.totalFiles} files, {s.stats.totalFindings}{" "}
                findings)
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onToggleAnalyzeBox}
            className="rounded border border-sky-500/50 bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-100 hover:bg-sky-500/25"
          >
            + Analyze Local Repo
          </button>

          {activeId && (
            <>
              <a
                href={getReportDownloadUrl(activeId, "markdown")}
                download
                className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-100 hover:bg-slate-700"
              >
                Export Markdown
              </a>
              <a
                href={getReportDownloadUrl(activeId, "html")}
                download
                className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-100 hover:bg-slate-700"
              >
                Export HTML
              </a>
            </>
          )}
        </div>
      </div>

      {showAnalyzeBox && (
        <AnalyzeRepoDialog
          repoPathInput={localRepoInput}
          analyzing={analyzingRepo}
          error={analyzeError}
          onChangePath={onChangeRepoInput}
          onSubmit={onSubmitAnalyze}
          onClose={onCloseAnalyze}
        />
      )}
    </header>
  );
}
