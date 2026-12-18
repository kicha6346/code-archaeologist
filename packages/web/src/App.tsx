import type {
  AnalysisResult,
  CodebaseSearchResponse,
  Evidence,
  Finding
} from "@code-archaeologist/engine/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  analyzeLocalRepo,
  fetchAnalyses,
  fetchAnalysis,
  getReportDownloadUrl,
  searchAnalysisCodebase,
  type AnalysisSummaryItem
} from "./api.js";
import {
  DependencyGraphView,
  type GraphNodeSelection
} from "./components/DependencyGraphView.js";
import { FindingsPanel } from "./components/FindingsPanel.js";
import { InvestigatePanel } from "./components/InvestigatePanel.js";
import { OverviewPanel } from "./components/OverviewPanel.js";

const SPLIT_STORAGE_KEY = "ca-right-split-pct";
const DEFAULT_SPLIT_PCT = 40;
const MIN_SPLIT_PCT = 24;
const MAX_SPLIT_PCT = 70;

function readSavedSplitPct(): number {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return DEFAULT_SPLIT_PCT;
    }
    const raw = window.localStorage.getItem(SPLIT_STORAGE_KEY);
    const num = raw ? Number(raw) : NaN;
    if (Number.isFinite(num) && num >= MIN_SPLIT_PCT && num <= MAX_SPLIT_PCT) {
      return Math.round(num);
    }
  } catch {
    // Ignore storage quota or sandbox access errors.
  }
  return DEFAULT_SPLIT_PCT;
}

function saveSplitPct(pct: number): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(SPLIT_STORAGE_KEY, String(pct));
    }
  } catch {
    // Ignore storage errors.
  }
}

function extractFindingFiles(finding: Finding): string[] {
  const files = new Set<string>();
  for (const ev of finding.evidence) {
    if (ev.file) {
      files.add(ev.file);
    }
  }
  for (const rel of finding.relations) {
    if (rel.fromFile) {
      files.add(rel.fromFile);
    }
    if (rel.toFile) {
      files.add(rel.toFile);
    }
  }
  return [...files];
}

/**
 * Pick the highest-value finding on initial load (runtime cycle first, then
 * hotspot, then any finding) and the index of its primary code citation.
 */
function pickInitialFinding(data: AnalysisResult): {
  finding: Finding | null;
  evidenceIndex: number;
} {
  if (data.findings.length === 0) {
    return { finding: null, evidenceIndex: 0 };
  }
  const finding =
    data.findings.find(
      (f) => f.kind === "circular-dependency" && f.confidence === "confirmed"
    ) ??
    data.findings.find((f) => f.kind === "hotspot") ??
    data.findings[0]!;

  const codeIdx = finding.evidence.findIndex((e) => e.source === "code");
  if (codeIdx >= 0) {
    return { finding, evidenceIndex: codeIdx };
  }
  const fileIdx = finding.evidence.findIndex((e) => Boolean(e.file));
  return { finding, evidenceIndex: fileIdx >= 0 ? fileIdx : 0 };
}

export function App() {
  const [summaries, setSummaries] = useState<AnalysisSummaryItem[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [leftTab, setLeftTab] = useState<"graph" | "overview">("graph");
  const [topRightMode, setTopRightMode] = useState<"findings" | "ask">("findings");
  const [investigateTab, setInvestigateTab] = useState<
    "code" | "history" | "impact"
  >("code");

  const [askQuery, setAskQuery] = useState<string>("");
  const [askResult, setAskResult] = useState<CodebaseSearchResponse | null>(null);
  const [askLoading, setAskLoading] = useState<boolean>(false);

  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [selectedEvidenceIndex, setSelectedEvidenceIndex] = useState<number>(0);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [graphNodeFilter, setGraphNodeFilter] = useState<{
    label: string;
    files: string[];
  } | null>(null);
  const [focusedFiles, setFocusedFiles] = useState<string[]>([]);
  const [focusRequestId, setFocusRequestId] = useState<number>(0);

  const [highlightStart, setHighlightStart] = useState<number | null>(null);
  const [highlightEnd, setHighlightEnd] = useState<number | null>(null);

  const [showAnalyzeBox, setShowAnalyzeBox] = useState<boolean>(false);
  const [localRepoInput, setLocalRepoInput] = useState<string>("");
  const [analyzingRepo, setAnalyzingRepo] = useState<boolean>(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const [rightSplitPct, setRightSplitPct] = useState<number>(() =>
    readSavedSplitPct()
  );
  const rightPaneRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<boolean>(false);

  const applyEvidenceTarget = useCallback((ev: Evidence | undefined) => {
    if (!ev) {
      return;
    }
    if (ev.source === "code") {
      setSelectedFile(ev.file);
      setHighlightStart(ev.startLine);
      setHighlightEnd(ev.endLine);
      setInvestigateTab("code");
    } else if (ev.file) {
      setSelectedFile(ev.file);
      setHighlightStart(null);
      setHighlightEnd(null);
      setInvestigateTab(ev.source === "git" ? "history" : "code");
    }
  }, []);

  const resetSelectionState = useCallback(
    (data: AnalysisResult) => {
      setSelectedFolder(null);
      setGraphNodeFilter(null);
      setFocusedFiles([]);
      setFocusRequestId(0);
      setAskResult(null);

      const { finding, evidenceIndex } = pickInitialFinding(data);
      if (finding) {
        setSelectedFindingId(finding.id);
        setSelectedEvidenceIndex(evidenceIndex);
        applyEvidenceTarget(finding.evidence[evidenceIndex]);
      } else {
        setSelectedFindingId(null);
        setSelectedEvidenceIndex(0);
        setSelectedFile(null);
        setHighlightStart(null);
        setHighlightEnd(null);
        setInvestigateTab("code");
      }
    },
    [applyEvidenceTarget]
  );

  const loadAnalysisById = useCallback(
    async (id: string) => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchAnalysis(id);
        setActiveId(id);
        setAnalysis(data);
        resetSelectionState(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [resetSelectionState]
  );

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

  useEffect(() => {
    const onMouseMove = (evt: MouseEvent) => {
      if (!draggingRef.current || !rightPaneRef.current) {
        return;
      }
      const rect = rightPaneRef.current.getBoundingClientRect();
      if (rect.height <= 0) {
        return;
      }
      const pct = ((evt.clientY - rect.top) / rect.height) * 100;
      const clamped = Math.round(
        Math.max(MIN_SPLIT_PCT, Math.min(MAX_SPLIT_PCT, pct))
      );
      setRightSplitPct(clamped);
    };
    const onMouseUp = () => {
      if (draggingRef.current) {
        draggingRef.current = false;
        setRightSplitPct((curr) => {
          saveSplitPct(curr);
          return curr;
        });
      }
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  const handleAnalyzeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = localRepoInput.trim();
    if (!trimmed) {
      setAnalyzeError("Please enter a local repository directory path.");
      return;
    }
    if (/(^|[\\/])\.\.([\\/]|$)/.test(trimmed)) {
      setAnalyzeError(
        "Relative parent traversal ('..') is not allowed. Enter an explicit folder path."
      );
      return;
    }
    setAnalyzingRepo(true);
    setAnalyzeError(null);
    setError(null);
    try {
      const res = await analyzeLocalRepo(trimmed);
      const updated = await fetchAnalyses();
      setSummaries(updated);
      setActiveId(res.id);
      setAnalysis(res.analysis);
      resetSelectionState(res.analysis);
      setLeftTab("graph");
      setShowAnalyzeBox(false);
      setLocalRepoInput("");
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzingRepo(false);
    }
  };

  const handleJumpToCode = useCallback(
    (filePath: string, startLine: number, endLine: number) => {
      setSelectedFile(filePath);
      setHighlightStart(startLine);
      setHighlightEnd(endLine);
      setInvestigateTab("code");
    },
    []
  );

  const handleGraphSelectFile = useCallback((filePath: string) => {
    setSelectedFile(filePath);
    setSelectedFolder(null);
    setSelectedFindingId(null);
    setSelectedEvidenceIndex(0);
    setFocusedFiles([filePath]);
    setFocusRequestId((n) => n + 1);
    setHighlightStart(null);
    setHighlightEnd(null);
    setGraphNodeFilter({ label: filePath, files: [filePath] });
    setTopRightMode("findings");
  }, []);

  const handleGraphSelectFolder = useCallback(
    (sel: GraphNodeSelection | null) => {
      if (!sel) {
        setSelectedFolder(null);
        setGraphNodeFilter(null);
        return;
      }
      setSelectedFolder(sel.label);
      setSelectedFindingId(null);
      setSelectedEvidenceIndex(0);
      setFocusedFiles([]);
      setFocusRequestId(0);
      setGraphNodeFilter({ label: sel.label, files: sel.files });
      setTopRightMode("findings");
    },
    []
  );

  const handleClearGraphSelection = useCallback(() => {
    setSelectedFolder(null);
    setGraphNodeFilter(null);
    setFocusedFiles([]);
    setFocusRequestId(0);
  }, []);

  const handleFocusFinding = useCallback(
    (finding: Finding, preferredIndex?: number) => {
      const files = extractFindingFiles(finding);
      setSelectedFindingId(finding.id);
      setSelectedFolder(null);
      setGraphNodeFilter(null);
      setFocusedFiles(files);
      setFocusRequestId((n) => n + 1);
      setLeftTab("graph");

      let idx = preferredIndex;
      if (idx === undefined) {
        const codeIdx = finding.evidence.findIndex((e) => e.source === "code");
        idx = codeIdx >= 0 ? codeIdx : 0;
      }
      const boundedIdx = Math.max(0, Math.min(finding.evidence.length - 1, idx));
      setSelectedEvidenceIndex(boundedIdx);
      applyEvidenceTarget(finding.evidence[boundedIdx]);
    },
    [applyEvidenceTarget]
  );

  const handleSelectEvidence = useCallback(
    (finding: Finding, _evidence: Evidence, evidenceIndex: number) => {
      handleFocusFinding(finding, evidenceIndex);
    },
    [handleFocusFinding]
  );

  const selectedFinding = useMemo(
    () =>
      analysis && selectedFindingId
        ? (analysis.findings.find((f) => f.id === selectedFindingId) ?? null)
        : null,
    [analysis, selectedFindingId]
  );

  const handleStepEvidence = useCallback(
    (delta: -1 | 1) => {
      if (!selectedFinding || selectedFinding.evidence.length === 0) {
        return;
      }
      const total = selectedFinding.evidence.length;
      const nextIdx = (selectedEvidenceIndex + delta + total) % total;
      setSelectedEvidenceIndex(nextIdx);
      const nextEv = selectedFinding.evidence[nextIdx];
      applyEvidenceTarget(nextEv);
      if (nextEv?.file) {
        setFocusedFiles([nextEv.file]);
        setFocusRequestId((n) => n + 1);
      }
    },
    [selectedFinding, selectedEvidenceIndex, applyEvidenceTarget]
  );

  const handleOverviewSelectFile = useCallback((filePath: string) => {
    setSelectedFile(filePath);
    setSelectedFindingId(null);
    setHighlightStart(null);
    setHighlightEnd(null);
    setFocusedFiles([filePath]);
    setFocusRequestId((n) => n + 1);
    setLeftTab("graph");
    setInvestigateTab("code");
  }, []);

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

  const startHere = useMemo(() => {
    if (!analysis) {
      return null;
    }
    const topHotspot =
      analysis.findings.find((f) => f.kind === "hotspot") ??
      analysis.findings.find((f) => f.kind === "high-complexity") ??
      null;
    const runtimeCycle =
      analysis.findings.find(
        (f) => f.kind === "circular-dependency" && f.confidence === "confirmed"
      ) ?? null;
    const hiddenCoupling =
      analysis.findings.find((f) => f.kind === "hidden-coupling") ?? null;

    const hotspotFile =
      topHotspot?.evidence.find((e) => e.file)?.file ??
      analysis.files.find((f) => f.path === "src/context.ts")?.path ??
      analysis.files.find((f) => f.isEntryPoint)?.path ??
      analysis.files[0]?.path ??
      null;

    return { topHotspot, runtimeCycle, hiddenCoupling, hotspotFile };
  }, [analysis]);

  const handleStartImpactCheck = useCallback(() => {
    if (!startHere?.hotspotFile) {
      return;
    }
    setSelectedFile(startHere.hotspotFile);
    setSelectedFindingId(null);
    setSelectedFolder(null);
    setGraphNodeFilter(null);
    setFocusedFiles([startHere.hotspotFile]);
    setFocusRequestId((n) => n + 1);
    setHighlightStart(null);
    setHighlightEnd(null);
    setLeftTab("graph");
    setInvestigateTab("impact");
  }, [startHere]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-[13px] text-slate-100">
      {/* Compact Header */}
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
              onChange={(e) => void loadAnalysisById(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100"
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
              onClick={() => {
                setShowAnalyzeBox((v) => !v);
                setAnalyzeError(null);
              }}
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
          <div className="mx-auto mt-2 max-w-[1800px] space-y-1.5 rounded border border-slate-800 bg-slate-950 p-2">
            <form onSubmit={handleAnalyzeSubmit} className="flex items-center gap-2">
              <input
                type="text"
                aria-label="Local repository path"
                value={localRepoInput}
                onChange={(e) => setLocalRepoInput(e.target.value)}
                placeholder="Enter local repository folder path (e.g. demo-targets/express)..."
                className="flex-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[13px] text-slate-100 placeholder:text-slate-400"
              />
              <button
                type="submit"
                disabled={analyzingRepo}
                className="rounded bg-sky-600 px-3 py-1 text-[13px] font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {analyzingRepo ? "Analyzing..." : "Run Analysis"}
              </button>
              <button
                type="button"
                aria-label="Close analyze dialog"
                onClick={() => {
                  setShowAnalyzeBox(false);
                  setAnalyzeError(null);
                }}
                className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
              >
                Cancel
              </button>
            </form>
            {analyzeError && (
              <div
                role="alert"
                className="rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs text-rose-200"
              >
                {analyzeError}
              </div>
            )}
          </div>
        )}
      </header>

      {/* Error Banner */}
      {error && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between border-b border-rose-500/40 bg-rose-500/15 px-4 py-1.5 text-[13px] text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="rounded border border-rose-400/40 px-2 py-0.5 text-xs hover:bg-rose-500/20"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content */}
      {loading ? (
        <div className="flex flex-1 items-center justify-center text-sm text-slate-300">
          Loading repository analysis...
        </div>
      ) : !analysis ? (
        <div className="mx-auto my-12 max-w-xl rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center">
          <h2 className="text-base font-semibold text-slate-100">
            No Analysis Selected
          </h2>
          <p className="mt-2 text-[13px] text-slate-300">
            Pick a pre-generated repository above or click{" "}
            <strong>+ Analyze Local Repo</strong> to inspect any JavaScript/TypeScript
            folder with evidence-first findings.
          </p>
        </div>
      ) : (
        <main className="mx-auto flex min-h-0 w-full max-w-[1800px] flex-1 flex-col gap-2 overflow-hidden p-2">
          {/* Start here + Compact KPI Strip */}
          <section
            aria-label="Start here and summary metrics"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-1.5"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[13px] font-semibold text-slate-200">
                Start here:
              </span>
              {startHere?.topHotspot && (
                <button
                  type="button"
                  onClick={() => handleFocusFinding(startHere.topHotspot!)}
                  className="rounded border border-orange-500/40 bg-orange-500/15 px-2 py-0.5 text-xs font-medium text-orange-200 hover:bg-orange-500/25"
                >
                  Top Hotspot
                </button>
              )}
              {startHere?.runtimeCycle && (
                <button
                  type="button"
                  onClick={() => handleFocusFinding(startHere.runtimeCycle!)}
                  className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
                >
                  Runtime Cycle
                </button>
              )}
              {startHere?.hiddenCoupling && (
                <button
                  type="button"
                  onClick={() => handleFocusFinding(startHere.hiddenCoupling!)}
                  className="rounded border border-purple-500/40 bg-purple-500/15 px-2 py-0.5 text-xs font-medium text-purple-200 hover:bg-purple-500/25"
                >
                  Hidden Coupling
                </button>
              )}
              {startHere?.hotspotFile && (
                <button
                  type="button"
                  onClick={handleStartImpactCheck}
                  className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25"
                >
                  Impact: {startHere.hotspotFile.split("/").slice(-1)[0]}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-200">
              <span>
                Files: <strong className="text-slate-100">{analysis.stats.totalFiles}</strong>
              </span>
              <span>
                Edges (I/C):{" "}
                <strong className="text-slate-100">
                  {analysis.stats.totalImportEdges}/{analysis.stats.totalCallEdges}
                </strong>
              </span>
              <span>
                Confirmed:{" "}
                <strong className="text-emerald-300">{confidenceCounts.confirmed}</strong>
              </span>
              <span>
                Possible:{" "}
                <strong className="text-amber-300">{confidenceCounts.possible}</strong>
              </span>
              <span>
                Cycles (RT/Type):{" "}
                <strong className="text-rose-300">
                  {analysis.stats.runtimeCycleSccs}/{analysis.stats.typeOnlyCycleSccs}
                </strong>
              </span>
              <span>
                Warnings:{" "}
                <strong className="text-slate-100">{analysis.stats.totalWarnings}</strong>
              </span>
            </div>
          </section>

          {/* Split Explorer */}
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-hidden lg:grid-cols-12">
            {/* Left Pane: Graph / Overview (>= 55% height & 7/12 width) */}
            <section className="flex min-h-0 flex-col gap-1.5 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40 p-2 lg:col-span-7">
              <div className="flex shrink-0 items-center justify-between border-b border-slate-800 pb-1.5 text-[13px]">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLeftTab("graph")}
                    className={`rounded px-2.5 py-1 font-medium ${
                      leftTab === "graph"
                        ? "border border-sky-500/50 bg-sky-500/20 text-sky-200"
                        : "text-slate-300 hover:text-slate-100"
                    }`}
                  >
                    Dependency Graph
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeftTab("overview")}
                    className={`rounded px-2.5 py-1 font-medium ${
                      leftTab === "overview"
                        ? "border border-sky-500/50 bg-sky-500/20 text-sky-200"
                        : "text-slate-300 hover:text-slate-100"
                    }`}
                  >
                    Overview &amp; Warnings
                  </button>
                </div>
                <span className="text-xs text-slate-300">{analysis.repoName}</span>
              </div>

              <div className="min-h-0 flex-1 overflow-hidden">
                {leftTab === "graph" ? (
                  <DependencyGraphView
                    analysis={analysis}
                    selectedFile={selectedFile}
                    selectedFolder={selectedFolder}
                    focusedFiles={focusedFiles}
                    focusRequestId={focusRequestId}
                    onSelectFile={handleGraphSelectFile}
                    onSelectFolder={handleGraphSelectFolder}
                    onClearSelection={handleClearGraphSelection}
                  />
                ) : (
                  <OverviewPanel
                    analysis={analysis}
                    onSelectFile={handleOverviewSelectFile}
                  />
                )}
              </div>
            </section>

            {/* Right Pane: Evidence Split View with Draggable Divider */}
            <section
              ref={rightPaneRef}
              className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40 p-2 lg:col-span-5"
            >
              {/* Top Section: Findings / Ask Codebase (Scroll #1) */}
              <div
                style={{ height: `${rightSplitPct}%` }}
                className="flex min-h-0 shrink-0 flex-col gap-1.5 overflow-hidden pb-1"
              >
                <div className="flex shrink-0 items-center justify-between border-b border-slate-800 pb-1 text-[13px]">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setTopRightMode("findings")}
                      className={`rounded px-2.5 py-0.5 font-medium ${
                        topRightMode === "findings"
                          ? "border border-sky-500/50 bg-sky-500/20 text-sky-200"
                          : "text-slate-300 hover:text-slate-100"
                      }`}
                    >
                      Findings ({analysis.findings.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTopRightMode("ask")}
                      className={`rounded px-2.5 py-0.5 font-medium ${
                        topRightMode === "ask"
                          ? "border border-sky-500/50 bg-sky-500/20 text-sky-200"
                          : "text-slate-300 hover:text-slate-100"
                      }`}
                    >
                      Ask Codebase
                    </button>
                  </div>
                  {(focusedFiles.length > 0 || selectedFolder) && (
                    <button
                      type="button"
                      onClick={handleClearGraphSelection}
                      className="rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-800"
                    >
                      Reset Graph Focus
                    </button>
                  )}
                </div>

                <div className="min-h-0 flex-1 overflow-hidden">
                  {topRightMode === "findings" ? (
                    <FindingsPanel
                      findings={analysis.findings}
                      selectedFindingId={selectedFindingId}
                      selectedEvidenceIndex={selectedEvidenceIndex}
                      nodeFilter={graphNodeFilter}
                      onClearNodeFilter={handleClearGraphSelection}
                      onSelectFinding={(f) => handleFocusFinding(f)}
                      onSelectEvidence={handleSelectEvidence}
                    />
                  ) : (
                    <div className="flex h-full min-h-0 flex-col gap-2 text-[13px]">
                      <form onSubmit={handleAskSubmit} className="flex shrink-0 gap-2">
                        <input
                          type="search"
                          aria-label="Ask codebase search"
                          value={askQuery}
                          onChange={(e) => setAskQuery(e.target.value)}
                          placeholder="Search symbols, files, cycles, hotspots..."
                          className="flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100 placeholder:text-slate-400"
                        />
                        <button
                          type="submit"
                          disabled={askLoading}
                          className="rounded bg-sky-600 px-3 py-1 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                        >
                          {askLoading ? "Searching..." : "Search"}
                        </button>
                      </form>
                      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                        {!askResult ? (
                          <div className="rounded border border-slate-800 bg-slate-900/50 p-3 text-slate-300">
                            Enter a symbol, file path, or keyword (e.g.{" "}
                            <code>context</code>, <code>router</code>,{" "}
                            <code>cycle</code>) to retrieve ranked graph &amp;
                            finding evidence.
                          </div>
                        ) : askResult.hits.length === 0 ? (
                          <div className="rounded border border-slate-800 bg-slate-900/50 p-3 text-slate-300">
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
                                <span className="font-medium text-slate-100">
                                  {hit.title}
                                </span>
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
                                      onClick={() => {
                                        setSelectedFindingId(null);
                                        setFocusedFiles([ev.file]);
                                        setFocusRequestId((n) => n + 1);
                                        handleJumpToCode(
                                          ev.file,
                                          ev.startLine,
                                          ev.endLine
                                        );
                                      }}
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
                  )}
                </div>
              </div>

              {/* Draggable horizontal divider (size saved in localStorage) */}
              <div
                role="separator"
                tabIndex={0}
                aria-orientation="horizontal"
                aria-label="Resize findings and code panes"
                aria-valuemin={MIN_SPLIT_PCT}
                aria-valuemax={MAX_SPLIT_PCT}
                aria-valuenow={rightSplitPct}
                onMouseDown={(e) => {
                  e.preventDefault();
                  draggingRef.current = true;
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp") {
                    setRightSplitPct((p) => {
                      const next = Math.max(MIN_SPLIT_PCT, p - 4);
                      saveSplitPct(next);
                      return next;
                    });
                  } else if (e.key === "ArrowDown") {
                    setRightSplitPct((p) => {
                      const next = Math.min(MAX_SPLIT_PCT, p + 4);
                      saveSplitPct(next);
                      return next;
                    });
                  }
                }}
                className="group my-0.5 flex h-2 shrink-0 cursor-row-resize items-center justify-center rounded border-y border-slate-800/80 bg-slate-900/70 hover:border-sky-500/60 hover:bg-slate-800"
                title="Drag to resize findings and code panes"
              >
                <span className="h-0.5 w-10 rounded-full bg-slate-600 group-hover:bg-sky-400" />
              </div>

              {/* Bottom Section: Evidence & Investigate Split (Monaco Scroll #2) */}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden pt-1">
                <InvestigatePanel
                  analysisId={activeId}
                  analysis={analysis}
                  selectedFile={selectedFile}
                  selectedFinding={selectedFinding}
                  selectedEvidenceIndex={selectedEvidenceIndex}
                  highlightStart={highlightStart}
                  highlightEnd={highlightEnd}
                  activeTab={investigateTab}
                  onChangeTab={setInvestigateTab}
                  onJumpToCode={handleJumpToCode}
                  onStepEvidence={handleStepEvidence}
                />
              </div>
            </section>
          </div>
        </main>
      )}
    </div>
  );
}
