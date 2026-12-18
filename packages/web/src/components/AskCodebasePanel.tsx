import type { CodebaseSearchResponse } from "@code-archaeologist/engine/types";

interface AskCodebasePanelProps {
  query: string;
  onChangeQuery: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  loading: boolean;
  result: CodebaseSearchResponse | null;
  onJumpToEvidence: (file: string, startLine: number, endLine: number) => void;
}

export function AskCodebasePanel({
  query,
  onChangeQuery,
  onSubmit,
  loading,
  result,
  onJumpToEvidence
}: AskCodebasePanelProps) {
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 text-[13px]">
      <form onSubmit={onSubmit} className="flex shrink-0 gap-2">
        <input
          type="search"
          aria-label="Ask codebase search"
          value={query}
          onChange={(e) => onChangeQuery(e.target.value)}
          placeholder="Search symbols, files, cycles, hotspots..."
          className="flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100 placeholder:text-slate-400"
        />
        <button
          type="submit"
          disabled={loading}
          className="rounded bg-sky-600 px-3 py-1 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {loading ? "Searching..." : "Search"}
        </button>
      </form>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {!result ? (
          <div className="rounded border border-slate-800 bg-slate-900/50 p-3 text-slate-300">
            Enter a symbol, file path, or keyword (e.g. <code>context</code>,{" "}
            <code>router</code>, <code>cycle</code>) to retrieve ranked graph
            &amp; finding evidence.
          </div>
        ) : result.hits.length === 0 ? (
          <div className="rounded border border-slate-800 bg-slate-900/50 p-3 text-slate-300">
            No evidence matched &ldquo;{result.query}&rdquo;.
          </div>
        ) : (
          result.hits.map((hit) => (
            <div
              key={hit.id}
              className="rounded border border-slate-800 bg-slate-900/60 p-2.5"
            >
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-bold uppercase ${
                    hit.confidence === "confirmed"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-amber-500/15 text-amber-300"
                  }`}
                >
                  {hit.confidence}
                </span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200">
                  {hit.kind}
                </span>
                <span className="font-medium text-slate-100">{hit.title}</span>
              </div>
              <p className="mt-1 text-xs text-slate-300">
                {hit.subtitle} — {hit.confidenceReason}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {hit.evidence.map((ev, idx) =>
                  ev.source === "code" ? (
                    <button
                      key={idx}
                      type="button"
                      onClick={() =>
                        onJumpToEvidence(ev.file, ev.startLine, ev.endLine)
                      }
                      className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-xs text-sky-200 hover:bg-sky-500/20"
                    >
                      CODE {ev.file}:{ev.startLine}
                    </button>
                  ) : ev.source === "git" ? (
                    <span
                      key={idx}
                      className="rounded border border-purple-500/30 bg-purple-500/10 px-2 py-0.5 text-xs text-purple-200"
                    >
                      GIT: {ev.summary}
                    </span>
                  ) : (
                    <span
                      key={idx}
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-xs text-slate-200"
                    >
                      METRIC {ev.name}={ev.value}
                    </span>
                  )
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
