import { compareStringsDeterministic } from "./scanner.js";
import type { AnalysisResult, Confidence, Evidence } from "./types.js";

export interface SearchHit {
  id: string;
  kind: "finding" | "symbol" | "file" | "co-change";
  title: string;
  subtitle: string;
  confidence: Confidence;
  confidenceReason: string;
  score: number;
  evidence: Evidence[];
}

export interface CodebaseSearchResult {
  query: string;
  hits: SearchHit[];
}

function tokenizeQuery(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function scoreTextMatch(haystack: string, tokens: readonly string[], fullQuery: string): number {
  const lower = haystack.toLowerCase();
  let score = 0;
  if (lower === fullQuery) {
    score += 20;
  } else if (lower.includes(fullQuery)) {
    score += 10;
  }
  for (const token of tokens) {
    if (lower.includes(token)) {
      score += 4;
    }
  }
  return score;
}

/**
 * Deterministic "Ask your codebase" keyword & symbol search over the graph,
 * symbols, co-changes, and findings, returning ranked evidence labelled
 * confirmed or possible (zero LLM required).
 */
export function searchCodebase(
  analysis: AnalysisResult,
  queryRaw: string,
  limit = 20
): CodebaseSearchResult {
  const fullQuery = queryRaw.trim().toLowerCase();
  const tokens = tokenizeQuery(queryRaw);
  if (fullQuery.length === 0 || tokens.length === 0) {
    return { query: queryRaw, hits: [] };
  }

  const hits: SearchHit[] = [];

  // 1. Search Findings (carrying their exact verified evidence)
  for (const f of analysis.findings) {
    const score = scoreTextMatch(`${f.kind} ${f.claim} ${f.id}`, tokens, fullQuery);
    if (score > 0) {
      hits.push({
        id: `hit:finding:${f.id}`,
        kind: "finding",
        title: f.claim,
        subtitle: `Finding (${f.kind})`,
        confidence: f.confidence,
        confidenceReason: f.confidenceReason,
        score: score + 3,
        evidence: [...f.evidence]
      });
    }
  }

  // 2. Search Symbols
  for (const sym of analysis.symbols) {
    const score = scoreTextMatch(`${sym.name} ${sym.file}`, tokens, fullQuery);
    if (score > 0) {
      hits.push({
        id: `hit:symbol:${sym.id}`,
        kind: "symbol",
        title: `${sym.name} (${sym.kind})`,
        subtitle: `${sym.file}:${sym.startLine}-${sym.endLine}`,
        confidence: "confirmed",
        confidenceReason: "Confirmed AST symbol declaration extracted by the TypeScript Compiler API.",
        score: score + (sym.exported ? 2 : 0),
        evidence: [
          {
            source: "code",
            file: sym.file,
            startLine: sym.startLine,
            endLine: sym.endLine,
            snippet: `${sym.kind} ${sym.name}`
          }
        ]
      });
    }
  }

  // 3. Search Files
  for (const file of analysis.files) {
    const score = scoreTextMatch(`${file.path} ${file.role}`, tokens, fullQuery);
    if (score > 0) {
      const stats = analysis.gitStats[file.path];
      const evidence: Evidence[] = [
        {
          source: "metric",
          file: file.path,
          name: "branch-complexity",
          value: file.complexity,
          threshold: 1
        }
      ];
      if (stats && stats.recentCommits.length > 0) {
        evidence.push({
          source: "git",
          file: file.path,
          commits: stats.recentCommits.slice(0, 5),
          summary: `${stats.commitCount} commits, churn=${stats.churn}`
        });
      }
      hits.push({
        id: `hit:file:${file.path}`,
        kind: "file",
        title: file.path,
        subtitle: `role=${file.role}, lines=${file.lineCount}, complexity=${file.complexity}`,
        confidence: "confirmed",
        confidenceReason: "Confirmed file node and static complexity metric from repository scan.",
        score,
        evidence
      });
    }
  }

  hits.sort(
    (a, b) => b.score - a.score || compareStringsDeterministic(a.id, b.id)
  );

  return {
    query: queryRaw,
    hits: hits.slice(0, Math.max(1, limit))
  };
}
