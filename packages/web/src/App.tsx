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
  searchAnalysisCodebase,
  type AnalysisSummaryItem
} from "./api.js";
import { AppHeader } from "./components/AppHeader.js";
import {
  DependencyGraphView,
  type GraphNodeSelection
} from "./components/DependencyGraphView.js";
import { OverviewPanel } from "./components/OverviewPanel.js";
import { RightSplitPane } from "./components/RightSplitPane.js";
import { StartHereStrip } from "./components/StartHereStrip.js";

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
      <AppHeader
        summaries={summaries}
        activeId={activeId}
        onSelectRepo={(id) => void loadAnalysisById(id)}
        showAnalyzeBox={showAnalyzeBox}
        onToggleAnalyzeBox={() => {
          setShowAnalyzeBox((v) => !v);
          setAnalyzeError(null);
        }}
        localRepoInput={localRepoInput}
        analyzingRepo={analyzingRepo}
        analyzeError={analyzeError}
        onChangeRepoInput={setLocalRepoInput}
        onSubmitAnalyze={handleAnalyzeSubmit}
        onCloseAnalyze={() => {
          setShowAnalyzeBox(false);
          setAnalyzeError(null);
        }}
      />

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
          <StartHereStrip
            analysis={analysis}
            confirmedCount={confidenceCounts.confirmed}
            possibleCount={confidenceCounts.possible}
            topHotspot={startHere?.topHotspot ?? null}
            runtimeCycle={startHere?.runtimeCycle ?? null}
            hiddenCoupling={startHere?.hiddenCoupling ?? null}
            hotspotFile={startHere?.hotspotFile ?? null}
            onFocusFinding={(f) => handleFocusFinding(f)}
            onStartImpactCheck={handleStartImpactCheck}
          />

          <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-hidden lg:grid-cols-12">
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

            <RightSplitPane
              analysisId={activeId}
              analysis={analysis}
              topRightMode={topRightMode}
              onChangeTopMode={setTopRightMode}
              hasGraphFocus={focusedFiles.length > 0 || Boolean(selectedFolder)}
              onResetGraphFocus={handleClearGraphSelection}
              selectedFinding={selectedFinding}
              selectedFindingId={selectedFindingId}
              selectedEvidenceIndex={selectedEvidenceIndex}
              nodeFilter={graphNodeFilter}
              onFocusFinding={(f) => handleFocusFinding(f)}
              onSelectEvidence={handleSelectEvidence}
              askQuery={askQuery}
              onChangeAskQuery={setAskQuery}
              onSubmitAsk={handleAskSubmit}
              askLoading={askLoading}
              askResult={askResult}
              onJumpAskEvidence={(file, startLine, endLine) => {
                setSelectedFindingId(null);
                setFocusedFiles([file]);
                setFocusRequestId((n) => n + 1);
                handleJumpToCode(file, startLine, endLine);
              }}
              selectedFile={selectedFile}
              highlightStart={highlightStart}
              highlightEnd={highlightEnd}
              investigateTab={investigateTab}
              onChangeInvestigateTab={setInvestigateTab}
              onJumpToCode={handleJumpToCode}
              onStepEvidence={handleStepEvidence}
            />
          </div>
        </main>
      )}
    </div>
  );
}
