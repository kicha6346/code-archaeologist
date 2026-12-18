import type {
  AnalysisResult,
  AnalysisStats,
  CodebaseSearchResponse,
  ImpactResult
} from "@code-archaeologist/engine/types";

export interface AnalysisSummaryItem {
  id: string;
  repoName: string;
  repoPath: string;
  analyzedAt: string;
  gitAvailable: boolean;
  stats: AnalysisStats;
}

export interface FileSliceResponse {
  path: string;
  lineCount: number;
  content: string;
}

async function readJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) {
        msg = body.error;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function fetchAnalyses(): Promise<AnalysisSummaryItem[]> {
  const res = await fetch("/api/analyses");
  const data = await readJsonOrThrow<{ analyses: AnalysisSummaryItem[] }>(res);
  return data.analyses;
}

export async function fetchAnalysis(id: string): Promise<AnalysisResult> {
  const res = await fetch(`/api/analyses/${encodeURIComponent(id)}`);
  return readJsonOrThrow<AnalysisResult>(res);
}

export async function fetchSourceFile(
  id: string,
  filePath: string
): Promise<FileSliceResponse> {
  const res = await fetch(
    `/api/analyses/${encodeURIComponent(id)}/file?path=${encodeURIComponent(filePath)}`
  );
  return readJsonOrThrow<FileSliceResponse>(res);
}

export async function fetchImpact(
  id: string,
  target: string,
  mode: "auto" | "file" | "symbol" = "auto"
): Promise<ImpactResult> {
  const res = await fetch(`/api/analyses/${encodeURIComponent(id)}/impact`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target, mode })
  });
  return readJsonOrThrow<ImpactResult>(res);
}

export async function analyzeLocalRepo(
  repoPath: string,
  id?: string
): Promise<{ id: string; analysis: AnalysisResult }> {
  const res = await fetch("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(id ? { repoPath, id } : { repoPath })
  });
  return readJsonOrThrow<{ id: string; analysis: AnalysisResult }>(res);
}

export function getReportDownloadUrl(
  id: string,
  format: "markdown" | "html"
): string {
  return `/api/analyses/${encodeURIComponent(id)}/report?format=${format}`;
}

export async function searchAnalysisCodebase(
  id: string,
  query: string
): Promise<CodebaseSearchResponse> {
  const res = await fetch(
    `/api/analyses/${encodeURIComponent(id)}/search?q=${encodeURIComponent(query)}`
  );
  return readJsonOrThrow<CodebaseSearchResponse>(res);
}
