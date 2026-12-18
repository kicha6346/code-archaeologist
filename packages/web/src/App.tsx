import type {
  AnalysisResult,
  CodebaseSearchResponse,
  Evidence,
  Finding
} from "@code-archaeologist/engine/types";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  analyzeLocalRepo,
  fetchAnalyses,
  fetchAnalysis,
  getReportDownloadUrl,
  searchAnalysisCodebase,
  type AnalysisSummaryItem
} from "./api.js";
import { DependencyGraphView } from "./components/DependencyGraphView.js";
import { FindingsPanel } from "./components/FindingsPanel.js";
import { InvestigatePanel } from "./components/InvestigatePanel.js";
import { OverviewPanel } from "./components/OverviewPanel.js";

export function App() {
  const [summaries, setSummaries] = useState<AnalysisSummaryItem[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [leftTab, setLeftTab] = useState<"graph" | "overview">("graph");
  const [rightSection, setRightSection] = useState<
    "findings" | "investigate" | "ask"
  >("findings");
  const [investigateTab, setInvestigateTab] = useState<
    "code" | "history" | "impact"
  >("code");

  const [askQuery, setAskQuery] = useState<string>("");
  const [askResult, setAskResult] = useState<CodebaseSearchResponse | null>(null);
  const [askLoading, setAskLoading] = useState<boolean>(false);

  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [highlightStart, setHighlightStart] = useState<number | null>(null);
  const [highlightEnd, setHighlightEnd] = useState<number | null>(null);

  const [showAnalyzeBox, setShowAnalyzeBox] = useState<boolean>(false);
  const [localRepoInput, setLocalRepoInput] = useState<string>("");
  const [analyzingRepo, setAnalyzingRepo] = useState<boolean>(false);

  const loadAnalysisById = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAnalysis(id);
      setActiveId(id);
      setAnalysis(data);
      setSelectedFindingId(null);
      const firstSource =
        data.files.find((f) => f.isEntryPoint)?.path ?? data.files[0]?.path ?? null;
      setSelectedFile(firstSource);
      setHighlightStart(null);
      setHighlightEnd(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchAnalyses()
      .then((list) => {
        if (cancelled) {
          return;
        }
        setSummaries(list);
        const preferred =
          list.find((x) => x.id === "hono")?.id ??
          list.find((x) => x.id === "express")?.id ??
          list[0]?.id;
        if (preferred) {
          void loadAnalysisById(preferred);
        } else {
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [loadAnalysisById]);

  const handleAnalyzeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!localRepoInput.trim()) {
      return;
    }
    setAnalyzingRepo(true);
    setError(null);
    try {
      const res = await analyzeLocalRepo(localRepoInput.trim());
      const updated = await fetchAnalyses();
      setSummaries(updated);
      setActiveId(res.id);
      setAnalysis(res.analysis);
      setSelectedFile(
        res.analysis.files.find((f) => f.isEntryPoint)?.path ??
          res.analysis.files[0]?.path ??
          null
      );
      setShowAnalyzeBox(false);
      setLocalRepoInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzingRepo(false);
    }
  };

  const handleSelectFile = useCallback((filePath: string) => {
    setSelectedFile(filePath);
    setHighlightStart(null);
    setHighlightEnd(null);
    setRightSection("investigate");
  }, []);

  const handleJumpToCode = useCallback(
    (filePath: string, startLine: number, endLine: number) => {
      setSelectedFile(filePath);
      setHighlightStart(startLine);
      setHighlightEnd(endLine);
      setInvestigateTab("code");
      setRightSection("investigate");
    },
    []
  );

  const handleSelectEvidence = useCallback(
    (finding: Finding, evidence: Evidence) => {
      setSelectedFindingId(finding.id);
      if (evidence.source === "code") {
        handleJumpToCode(evidence.file, evidence.startLine, evidence.endLine);
      } else if (evidence.file) {
        setSelectedFile(evidence.file);
        setHighlightStart(null);
        setHighlightEnd(null);
        setInvestigateTab(evidence.source === "git" ? "history" : "code");
        setRightSection("investigate");
      }
    },
    [handleJumpToCode]
  );

  const handleAskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !askQuery.trim()) {
      return;
    }
    setAskLoading(true);
    try {
      const res = await searchAnalysisCodebase(activeId, askQuery.trim());
      setAskResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAskLoading(false);
    }
  };

  const confidenceCounts = useMemo(() => {
    if (!analysis) {
      return { confirmed: 0, possible: 0 };
    }
    let confirmed = 0;
    let possible = 0;
    for (const f of analysis.findings) {
      if (f.confidence === "confirmed") {
        confirmed += 1;
      } else {
        possible += 1;
      }
    }
    return { confirmed, possible };
  }, [analysis]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="border-b border-slate-800 bg-slate-900/90 px-4 py-2.5">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="text-base font-bold tracking-tight text-sky-300">
              Code Archaeologist
            </h1>
            <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] text-sky-200">
              Evidence-First JS/TS Analysis
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Select repository analysis"
              value={activeId}
              onChange={(e) => void loadAnalysisById(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
            >
              {summaries.length === 0 && <option value="">No analyses loaded</option>}
              {summaries.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.repoName} ({s.stats.totalFiles} files, {s.stats.totalFindings} findings)
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowAnalyzeBox((v) => !v)}
              className="rounded border border-sky-500/50 bg-sky-500/15 px-2.5 py-1.5 font-medium text-sky-200 hover:bg-sky-500/25"
            >
              + Analyze Local Repo
            </button>

            {activeId && (
              <>
                <a
                  href={getReportDownloadUrl(activeId, "markdown")}
                  download
                  className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
                >
                  Export Markdown
                </a>
                <a
                  href={getReportDownloadUrl(activeId, "html")}
                  download
                  className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
                >
                  Export HTML
                </a>
              </>
            )}
          </div>
        </div>

        {showAnalyzeBox && (
          <form
            onSubmit={handleAnalyzeSubmit}
            className="mx-auto mt-2.5 flex max-w-[1600px] items-center gap-2 rounded border border-slate-800 bg-slate-950 p-2 text-xs"
          >
            <input
              type="text"
              value={localRepoInput}
              onChange={(e) => setLocalRepoInput(e.target.value)}
              placeholder="Enter local repository folder path (e.g. demo-targets/express)..."
              className="flex-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={analyzingRepo}
              className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {analyzingRepo ? "Analyzing..." : "Run Analysis"}
            </button>
          </form>
        )}
      </header>

      {/* Error Banner */}
      {error && (
        <div className="border-b border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Main Content */}
      {loading ? (
        <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
          Loading repository analysis...
        </div>
      ) : !analysis ? (
        <div className="mx-auto my-12 max-w-xl rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center">
          <h2 className="text-base font-semibold text-slate-100">
            No Analysis Selected
          </h2>
          <p className="mt-2 text-xs text-slate-400">
            Pick a pre-generated repository above or click{" "}
            <strong>+ Analyze Local Repo</strong> to inspect any JavaScript/TypeScript
            folder with evidence-first findings.
          </p>
        </div>
      ) : (
        <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-3 p-3">
          {/* KPI Strip */}
          <section className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 lg:grid-cols-6">
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2">
              <div className="text-[11px] text-slate-400">Files</div>
              <div className="text-lg font-bold text-slate-100">
                {analysis.stats.totalFiles}
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2">
              <div className="text-[11px] text-slate-400">Edges (Import / Call)</div>
              <div className="text-lg font-bold text-slate-100">
                {analysis.stats.totalImportEdges} / {analysis.stats.totalCallEdges}
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2">
              <div className="text-[11px] text-slate-400">Findings (Confirmed)</div>
              <div className="text-lg font-bold text-emerald-300">
                {confidenceCounts.confirmed}
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2">
              <div className="text-[11px] text-slate-400">Findings (Possible)</div>
              <div className="text-lg font-bold text-amber-300">
                {confidenceCounts.possible}
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2">
              <div className="text-[11px] text-slate-400">Cycle SCCs (RT / Type)</div>
              <div className="text-lg font-bold text-rose-300">
                {analysis.stats.runtimeCycleSccs} / {analysis.stats.typeOnlyCycleSccs}
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2">
              <div className="text-[11px] text-slate-400">Warnings</div>
              <div className="text-lg font-bold text-slate-200">
                {analysis.stats.totalWarnings}
              </div>
            </div>
          </section>

          {/* Split Explorer */}
          <div className="grid min-h-[520px] flex-1 grid-cols-1 gap-3 lg:h-[calc(100vh-148px)] lg:max-h-[760px] lg:grid-cols-12">
            {/* Left Pane: Graph / Overview */}
            <section className="flex min-h-0 flex-col gap-2 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40 p-2.5 lg:col-span-6">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLeftTab("graph")}
                    className={`rounded px-2.5 py-1 font-medium ${
                      leftTab === "graph"
                        ? "bg-sky-500/20 text-sky-200 border border-sky-500/50"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Dependency Graph
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeftTab("overview")}
                    className={`rounded px-2.5 py-1 font-medium ${
                      leftTab === "overview"
                        ? "bg-sky-500/20 text-sky-200 border border-sky-500/50"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Overview &amp; Warnings
                  </button>
                </div>
                <span className="text-[11px] text-slate-400">
                  {analysis.repoName}
                </span>
              </div>

              <div className="min-h-0 flex-1">
                {leftTab === "graph" ? (
                  <DependencyGraphView
                    analysis={analysis}
                    selectedFile={selectedFile}
                    onSelectFile={handleSelectFile}
                  />
                ) : (
                  <OverviewPanel
                    analysis={analysis}
                    onSelectFile={handleSelectFile}
                  />
                )}
              </div>
            </section>

            {/* Right Pane: Findings & Investigate */}
            <section className="flex min-h-0 flex-col gap-2 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40 p-2.5 lg:col-span-6">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRightSection("findings")}
                    className={`rounded px-2.5 py-1 font-medium ${
                      rightSection === "findings"
                        ? "bg-sky-500/20 text-sky-200 border border-sky-500/50"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Findings ({analysis.findings.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightSection("investigate")}
                    className={`rounded px-2.5 py-1 font-medium ${
                      rightSection === "investigate"
                        ? "bg-sky-500/20 text-sky-200 border border-sky-500/50"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Investigate &amp; Code
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightSection("ask")}
                    className={`rounded px-2.5 py-1 font-medium ${
                      rightSection === "ask"
                        ? "bg-sky-500/20 text-sky-200 border border-sky-500/50"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Ask Codebase
                  </button>
                </div>
                {selectedFile && (
                  <span className="truncate font-mono text-[11px] text-sky-300">
                    {selectedFile}
                  </span>
                )}
              </div>

              <div className="min-h-0 flex-1">
                {rightSection === "findings" ? (
                  <FindingsPanel
                    findings={analysis.findings}
                    selectedFindingId={selectedFindingId}
                    onSelectEvidence={handleSelectEvidence}
                  />
                ) : rightSection === "investigate" ? (
                  <InvestigatePanel
                    analysisId={activeId}
                    analysis={analysis}
                    selectedFile={selectedFile}
                    highlightStart={highlightStart}
                    highlightEnd={highlightEnd}
                    activeTab={investigateTab}
                    onChangeTab={setInvestigateTab}
                    onJumpToCode={handleJumpToCode}
                  />
                ) : (
                  <div className="flex h-full flex-col gap-2 text-xs">
                    <form onSubmit={handleAskSubmit} className="flex gap-2">
                      <input
                        type="search"
                        value={askQuery}
                        onChange={(e) => setAskQuery(e.target.value)}
                        placeholder="Search symbols, files, cycles, hotspots (deterministic, no API key)..."
                        className="flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-500"
                      />
                      <button
                        type="submit"
                        disabled={askLoading}
                        className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                      >
                        {askLoading ? "Searching..." : "Search"}
                      </button>
                    </form>
                    <div className="flex-1 space-y-2 overflow-y-auto pr-1">
                      {!askResult ? (
                        <div className="rounded border border-slate-800 bg-slate-900/50 p-4 text-slate-400">
                          Enter a symbol, file path, or keyword (e.g. <code>context</code>, <code>router</code>, <code>cycle</code>) to retrieve ranked graph &amp; finding evidence.
                        </div>
                      ) : askResult.hits.length === 0 ? (
                        <div className="rounded border border-slate-800 bg-slate-900/50 p-4 text-slate-400">
                          No evidence matched &ldquo;{askResult.query}&rdquo;.
                        </div>
                      ) : (
                        askResult.hits.map((hit) => (
                          <div
                            key={hit.id}
                            className="rounded border border-slate-800 bg-slate-900/60 p-2.5"
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  hit.confidence === "confirmed"
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : "bg-amber-500/15 text-amber-300"
                                }`}
                              >
                                {hit.confidence}
                              </span>
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                {hit.kind}
                              </span>
                              <span className="font-medium text-slate-100">
                                {hit.title}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-slate-400">
                              {hit.subtitle} — {hit.confidenceReason}
                            </p>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {hit.evidence.map((ev, idx) =>
                                ev.source === "code" ? (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() =>
                                      handleJumpToCode(
                                        ev.file,
                                        ev.startLine,
                                        ev.endLine
                                      )
                                    }
                                    className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300 hover:bg-sky-500/20"
                                  >
                                    CODE {ev.file}:{ev.startLine}
                                  </button>
                                ) : ev.source === "git" ? (
                                  <span
                                    key={idx}
                                    className="rounded border border-purple-500/30 bg-purple-500/10 px-2 py-0.5 text-[11px] text-purple-200"
                                  >
                                    GIT: {ev.summary}
                                  </span>
                                ) : (
                                  <span
                                    key={idx}
                                    className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300"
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
                )}
              </div>
            </section>
          </div>
        </main>
      )}
    </div>
  );
}
