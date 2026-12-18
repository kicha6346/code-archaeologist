import type {
  AnalysisResult,
  ImpactResult
} from "@code-archaeologist/engine/types";
import { useEffect, useMemo, useState } from "react";
import { fetchImpact, fetchSourceFile } from "../api.js";
import { MonacoCodeViewer } from "./MonacoCodeViewer.js";

interface InvestigatePanelProps {
  analysisId: string;
  analysis: AnalysisResult;
  selectedFile: string | null;
  highlightStart: number | null;
  highlightEnd: number | null;
  activeTab: "code" | "history" | "impact";
  onChangeTab: (tab: "code" | "history" | "impact") => void;
  onJumpToCode: (filePath: string, startLine: number, endLine: number) => void;
}

export function InvestigatePanel({
  analysisId,
  analysis,
  selectedFile,
  highlightStart,
  highlightEnd,
  activeTab,
  onChangeTab,
  onJumpToCode
}: InvestigatePanelProps) {
  const [fileContent, setFileContent] = useState<string>("");
  const [fileLoading, setFileLoading] = useState<boolean>(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const [impactMode, setImpactMode] = useState<"file" | "symbol">("file");
  const [selectedSymbol, setSelectedSymbol] = useState<string>("");
  const [impactResult, setImpactResult] = useState<ImpactResult | null>(null);
  const [impactLoading, setImpactLoading] = useState<boolean>(false);
  const [impactError, setImpactError] = useState<string | null>(null);

  const fileNode = useMemo(
    () => analysis.files.find((f) => f.path === selectedFile) ?? null,
    [analysis.files, selectedFile]
  );

  const fileSymbols = useMemo(
    () =>
      selectedFile
        ? analysis.symbols.filter((s) => s.file === selectedFile)
        : [],
    [analysis.symbols, selectedFile]
  );

  useEffect(() => {
    setSelectedSymbol(fileSymbols[0]?.id ?? "");
  }, [fileSymbols]);

  useEffect(() => {
    if (!selectedFile) {
      setFileContent("");
      setFileError(null);
      return;
    }
    let cancelled = false;
    setFileLoading(true);
    setFileError(null);
    fetchSourceFile(analysisId, selectedFile)
      .then((res) => {
        if (!cancelled) {
          setFileContent(res.content);
          setFileLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFileError(err instanceof Error ? err.message : String(err));
          setFileContent("");
          setFileLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [analysisId, selectedFile]);

  useEffect(() => {
    if (!selectedFile || activeTab !== "impact") {
      return;
    }
    const target =
      impactMode === "symbol" && selectedSymbol ? selectedSymbol : selectedFile;
    let cancelled = false;
    setImpactLoading(true);
    setImpactError(null);
    fetchImpact(analysisId, target, impactMode === "symbol" && selectedSymbol ? "symbol" : "file")
      .then((res) => {
        if (!cancelled) {
          setImpactResult(res);
          setImpactLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setImpactError(err instanceof Error ? err.message : String(err));
          setImpactResult(null);
          setImpactLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [analysisId, selectedFile, activeTab, impactMode, selectedSymbol]);

  const gitStats = selectedFile ? analysis.gitStats[selectedFile] : undefined;
  const coChanging = useMemo(() => {
    if (!selectedFile) {
      return [];
    }
    return analysis.coChanges
      .filter((c) => c.fileA === selectedFile || c.fileB === selectedFile)
      .slice(0, 12);
  }, [analysis.coChanges, selectedFile]);

  const outgoingImports = useMemo(
    () =>
      selectedFile
        ? analysis.edges.filter(
            (e) => e.kind === "import" && e.fromFile === selectedFile
          )
        : [],
    [analysis.edges, selectedFile]
  );

  if (!selectedFile || !fileNode) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900/40 p-4 text-center text-xs text-slate-400">
        Click any finding, evidence citation, graph node, or Start here shortcut to inspect source code, Git history, and change impact.
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      {/* Header */}
      <div className="shrink-0 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <code className="font-mono text-xs font-semibold text-sky-300">
              {fileNode.path}
            </code>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
              {fileNode.role}
            </span>
            {fileNode.isEntryPoint && (
              <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                entry: {fileNode.entryPointReason}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400">
            Lines: {fileNode.lineCount} · Complexity: {fileNode.complexity} · Symbols:{" "}
            {fileSymbols.length}
          </div>
        </div>

        <div className="mt-1.5 flex items-center gap-1.5 text-xs">
          {(["code", "history", "impact"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => onChangeTab(tab)}
              className={`rounded px-2.5 py-1 capitalize ${
                activeTab === tab
                  ? "bg-sky-500/20 text-sky-200 border border-sky-500/50"
                  : "bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200"
              }`}
            >
              {tab === "code"
                ? "Code (Monaco)"
                : tab === "history"
                  ? "History & Coupling"
                  : "Impact Analysis"}
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTab === "code" && (
          <div className="flex h-full min-h-0 flex-col gap-1">
            {highlightStart && (
              <div className="shrink-0 rounded border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] text-sky-200">
                Highlighting evidence lines {highlightStart}
                {highlightEnd && highlightEnd !== highlightStart
                  ? `–${highlightEnd}`
                  : ""}
              </div>
            )}
            {fileLoading ? (
              <div className="flex h-full items-center justify-center rounded border border-slate-800 bg-slate-950 text-xs text-slate-400">
                Loading source file...
              </div>
            ) : fileError ? (
              <div className="rounded border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                {fileError}
              </div>
            ) : (
              <div className="min-h-0 flex-1">
                <MonacoCodeViewer
                  filePath={fileNode.path}
                  content={fileContent}
                  highlightStart={highlightStart}
                  highlightEnd={highlightEnd}
                />
              </div>
            )}
          </div>
        )}

        {activeTab === "history" && (
          <div className="h-full space-y-3 overflow-y-auto rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-xs">
            <div>
              <h4 className="font-semibold text-slate-200">Git History</h4>
              {!analysis.gitAvailable || !gitStats ? (
                <p className="mt-1 text-slate-400">
                  Git history is unavailable for this repository.
                </p>
              ) : (
                <div className="mt-2 space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded border border-slate-800 bg-slate-950 p-2">
                      <div className="text-[10px] text-slate-400">Commits</div>
                      <div className="text-sm font-semibold text-slate-100">
                        {gitStats.commitCount}
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-950 p-2">
                      <div className="text-[10px] text-slate-400">Churn (+/-)</div>
                      <div className="text-sm font-semibold text-slate-100">
                        {gitStats.churn} (+{gitStats.linesAdded}/-{gitStats.linesDeleted})
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-950 p-2">
                      <div className="text-[10px] text-slate-400">Authors</div>
                      <div className="text-sm font-semibold text-slate-100">
                        {gitStats.authors.length}
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Last change: {gitStats.lastChangedAt ?? "unknown"} · Authors:{" "}
                    {gitStats.authors.join(", ") || "none"}
                  </div>
                  {gitStats.recentCommits.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {gitStats.recentCommits.slice(0, 10).map((hash) => (
                        <code
                          key={hash}
                          className="rounded bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-purple-300"
                        >
                          {hash.slice(0, 8)}
                        </code>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div>
              <h4 className="font-semibold text-slate-200">
                Co-Changing Files ({coChanging.length})
              </h4>
              {coChanging.length === 0 ? (
                <p className="mt-1 text-slate-400">No co-change pairs recorded.</p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {coChanging.map((pair) => {
                    const other =
                      pair.fileA === selectedFile ? pair.fileB : pair.fileA;
                    return (
                      <li
                        key={`${pair.fileA}|${pair.fileB}`}
                        className="flex items-center justify-between rounded border border-slate-800 bg-slate-950 px-2.5 py-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => onJumpToCode(other, 1, 1)}
                          className="font-mono text-sky-300 hover:underline"
                        >
                          {other}
                        </button>
                        <div className="flex items-center gap-2 text-[11px] text-slate-400">
                          {pair.siblingPattern && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-300">
                              sibling-pattern
                            </span>
                          )}
                          <span>shared={pair.sharedCommits}</span>
                          <span>J={pair.jaccard.toFixed(2)}</span>
                          <span>dist={pair.folderDistance}</span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div>
              <h4 className="font-semibold text-slate-200">
                Outgoing Imports ({outgoingImports.length})
              </h4>
              <ul className="mt-1.5 space-y-1">
                {outgoingImports.slice(0, 15).map((e) => (
                  <li
                    key={e.id}
                    className="flex items-center justify-between rounded border border-slate-800 bg-slate-950 px-2.5 py-1"
                  >
                    <button
                      type="button"
                      onClick={() => onJumpToCode(e.toFile, 1, 1)}
                      className="font-mono text-sky-300 hover:underline"
                    >
                      {e.toFile}
                    </button>
                    <button
                      type="button"
                      onClick={() => onJumpToCode(e.fromFile, e.line, e.line)}
                      className="text-[11px] text-slate-400 hover:text-slate-200"
                    >
                      line {e.line}
                      {e.isTypeOnly ? " (type-only)" : ""}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {activeTab === "impact" && (
          <div className="flex h-full flex-col gap-2 overflow-y-auto rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setImpactMode("file")}
                  className={`rounded px-2 py-1 ${
                    impactMode === "file"
                      ? "bg-sky-500/20 text-sky-200 border border-sky-500/50"
                      : "bg-slate-950 text-slate-400 border border-slate-800"
                  }`}
                >
                  File Impact
                </button>
                <button
                  type="button"
                  disabled={fileSymbols.length === 0}
                  onClick={() => setImpactMode("symbol")}
                  className={`rounded px-2 py-1 disabled:opacity-40 ${
                    impactMode === "symbol"
                      ? "bg-sky-500/20 text-sky-200 border border-sky-500/50"
                      : "bg-slate-950 text-slate-400 border border-slate-800"
                  }`}
                >
                  Symbol Impact
                </button>
              </div>
              {impactMode === "symbol" && fileSymbols.length > 0 && (
                <select
                  aria-label="Select symbol for impact"
                  value={selectedSymbol}
                  onChange={(e) => setSelectedSymbol(e.target.value)}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
                >
                  {fileSymbols.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.kind})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {impactLoading ? (
              <div className="text-slate-400">Computing reverse impact paths...</div>
            ) : impactError ? (
              <div className="rounded border border-rose-500/40 bg-rose-500/10 p-2 text-rose-200">
                {impactError}
              </div>
            ) : impactResult ? (
              <div className="space-y-2">
                <div className="text-slate-300">
                  <strong>{impactResult.dependents.length}</strong> dependent(s) for{" "}
                  <code className="text-sky-300">{impactResult.root}</code>
                  {impactResult.truncated ? " (truncated)" : ""}
                </div>
                {impactResult.note && (
                  <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                    {impactResult.note}
                  </div>
                )}
                {impactResult.dependents.length === 0 ? (
                  <div className="text-slate-400">No static dependents detected.</div>
                ) : (
                  <ul className="space-y-1.5">
                    {impactResult.dependents.map((dep) => {
                      const lastEdge = dep.edgeEvidence[dep.edgeEvidence.length - 1];
                      return (
                        <li
                          key={dep.target}
                          className="rounded border border-slate-800 bg-slate-950 p-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                                {dep.role}
                              </span>
                              <span className="font-mono text-sky-300">
                                {dep.target}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400">
                              hop {dep.distance}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                            <span className="font-mono">
                              {dep.path.join(" -> ")}
                            </span>
                            {lastEdge && (
                              <button
                                type="button"
                                onClick={() =>
                                  onJumpToCode(
                                    lastEdge.file,
                                    lastEdge.startLine,
                                    lastEdge.endLine
                                  )
                                }
                                className="rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-300 hover:bg-sky-500/20"
                              >
                                {lastEdge.file}:{lastEdge.startLine}
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
