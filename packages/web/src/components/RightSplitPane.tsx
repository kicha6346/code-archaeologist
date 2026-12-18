import type {
  AnalysisResult,
  CodebaseSearchResponse,
  Evidence,
  Finding
} from "@code-archaeologist/engine/types";
import { useEffect, useRef, useState } from "react";
import { AskCodebasePanel } from "./AskCodebasePanel.js";
import { FindingsPanel } from "./FindingsPanel.js";
import { InvestigatePanel } from "./InvestigatePanel.js";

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

interface RightSplitPaneProps {
  analysisId: string;
  analysis: AnalysisResult;
  topRightMode: "findings" | "ask";
  onChangeTopMode: (mode: "findings" | "ask") => void;
  hasGraphFocus: boolean;
  onResetGraphFocus: () => void;
  selectedFinding: Finding | null;
  selectedFindingId: string | null;
  selectedEvidenceIndex: number;
  nodeFilter: { label: string; files: string[] } | null;
  onFocusFinding: (finding: Finding) => void;
  onSelectEvidence: (
    finding: Finding,
    evidence: Evidence,
    evidenceIndex: number
  ) => void;
  askQuery: string;
  onChangeAskQuery: (q: string) => void;
  onSubmitAsk: (e: React.FormEvent) => void;
  askLoading: boolean;
  askResult: CodebaseSearchResponse | null;
  onJumpAskEvidence: (file: string, startLine: number, endLine: number) => void;
  selectedFile: string | null;
  highlightStart: number | null;
  highlightEnd: number | null;
  investigateTab: "code" | "history" | "impact";
  onChangeInvestigateTab: (tab: "code" | "history" | "impact") => void;
  onJumpToCode: (filePath: string, startLine: number, endLine: number) => void;
  onStepEvidence: (delta: -1 | 1) => void;
}

export function RightSplitPane({
  analysisId,
  analysis,
  topRightMode,
  onChangeTopMode,
  hasGraphFocus,
  onResetGraphFocus,
  selectedFinding,
  selectedFindingId,
  selectedEvidenceIndex,
  nodeFilter,
  onFocusFinding,
  onSelectEvidence,
  askQuery,
  onChangeAskQuery,
  onSubmitAsk,
  askLoading,
  askResult,
  onJumpAskEvidence,
  selectedFile,
  highlightStart,
  highlightEnd,
  investigateTab,
  onChangeInvestigateTab,
  onJumpToCode,
  onStepEvidence
}: RightSplitPaneProps) {
  const [splitPct, setSplitPct] = useState<number>(() => readSavedSplitPct());
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<boolean>(false);

  useEffect(() => {
    const onMouseMove = (evt: MouseEvent) => {
      if (!draggingRef.current || !containerRef.current) {
        return;
      }
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.height <= 0) {
        return;
      }
      const pct = ((evt.clientY - rect.top) / rect.height) * 100;
      setSplitPct(
        Math.round(Math.max(MIN_SPLIT_PCT, Math.min(MAX_SPLIT_PCT, pct)))
      );
    };
    const onMouseUp = () => {
      if (draggingRef.current) {
        draggingRef.current = false;
        setSplitPct((curr) => {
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

  return (
    <section
      ref={containerRef}
      className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40 p-2 lg:col-span-5"
    >
      <div
        style={{ height: `${splitPct}%` }}
        className="flex min-h-0 shrink-0 flex-col gap-1.5 overflow-hidden pb-1"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-slate-800 pb-1 text-[13px]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChangeTopMode("findings")}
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
              onClick={() => onChangeTopMode("ask")}
              className={`rounded px-2.5 py-0.5 font-medium ${
                topRightMode === "ask"
                  ? "border border-sky-500/50 bg-sky-500/20 text-sky-200"
                  : "text-slate-300 hover:text-slate-100"
              }`}
            >
              Ask Codebase
            </button>
          </div>
          {hasGraphFocus && (
            <button
              type="button"
              onClick={onResetGraphFocus}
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
              nodeFilter={nodeFilter}
              onClearNodeFilter={onResetGraphFocus}
              onSelectFinding={onFocusFinding}
              onSelectEvidence={onSelectEvidence}
            />
          ) : (
            <AskCodebasePanel
              query={askQuery}
              onChangeQuery={onChangeAskQuery}
              onSubmit={onSubmitAsk}
              loading={askLoading}
              result={askResult}
              onJumpToEvidence={onJumpAskEvidence}
            />
          )}
        </div>
      </div>

      <div
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-label="Resize findings and code panes"
        aria-valuemin={MIN_SPLIT_PCT}
        aria-valuemax={MAX_SPLIT_PCT}
        aria-valuenow={splitPct}
        onMouseDown={(e) => {
          e.preventDefault();
          draggingRef.current = true;
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") {
            setSplitPct((p) => {
              const next = Math.max(MIN_SPLIT_PCT, p - 4);
              saveSplitPct(next);
              return next;
            });
          } else if (e.key === "ArrowDown") {
            setSplitPct((p) => {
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

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden pt-1">
        <InvestigatePanel
          analysisId={analysisId}
          analysis={analysis}
          selectedFile={selectedFile}
          selectedFinding={selectedFinding}
          selectedEvidenceIndex={selectedEvidenceIndex}
          highlightStart={highlightStart}
          highlightEnd={highlightEnd}
          activeTab={investigateTab}
          onChangeTab={onChangeInvestigateTab}
          onJumpToCode={onJumpToCode}
          onStepEvidence={onStepEvidence}
        />
      </div>
    </section>
  );
}
