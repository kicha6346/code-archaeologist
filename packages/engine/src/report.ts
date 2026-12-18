import type { AnalysisResult, Evidence, Finding, FindingKind } from "./types.js";

function formatEvidenceBullet(ev: Evidence): string {
  if (ev.source === "code") {
    const oneLineSnippet = ev.snippet.replace(/\r?\n/g, " ⏎ ").slice(0, 140);
    return `- **[code]** \`${ev.file}:${ev.startLine}-${ev.endLine}\` — \`${oneLineSnippet}\``;
  }
  if (ev.source === "git") {
    const hashes = ev.commits.slice(0, 5).map((h) => `\`${h.slice(0, 8)}\``).join(", ");
    const fileLabel = ev.file ? ` (${ev.file})` : "";
    return `- **[git]**${fileLabel} ${ev.summary}${hashes ? ` (commits: ${hashes})` : ""}`;
  }
  const fileLabel = ev.file ? ` (${ev.file})` : "";
  return `- **[metric]**${fileLabel} \`${ev.name}\` = \`${ev.value}\` (threshold: \`${ev.threshold}\`)`;
}

const KIND_TITLES: Record<FindingKind, string> = {
  "circular-dependency": "Circular Dependencies",
  hotspot: "Hotspots (Churn × Complexity)",
  "hidden-coupling": "Hidden Co-Change Coupling",
  "unused-export": "Unused Exports",
  "high-complexity": "High Branch Complexity (Top 10%)"
};

const KIND_ORDER: readonly FindingKind[] = [
  "circular-dependency",
  "hotspot",
  "hidden-coupling",
  "unused-export",
  "high-complexity"
];

/**
 * Renders a deterministic Markdown report from an AnalysisResult, preserving
 * every finding's confidence classification, rationale, and evidence citations.
 */
export function renderMarkdownReport(analysis: AnalysisResult): string {
  const lines: string[] = [];

  lines.push(`# Code Archaeologist Report — ${analysis.repoName}`);
  lines.push("");
  lines.push(`- **Analyzed at:** ${analysis.analyzedAt}`);
  lines.push(`- **Git history available:** ${analysis.gitAvailable ? "yes" : "no"}`);
  lines.push(`- **Call resolution policy:** ${analysis.callResolutionNote}`);
  lines.push(`- **Git mining policy:** ${analysis.gitNote}`);
  lines.push("");

  lines.push("## Summary Metrics");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| :--- | ---: |");
  lines.push(`| Source/test/example/config files | ${analysis.stats.totalFiles} |`);
  lines.push(`| Extracted symbols | ${analysis.stats.totalSymbols} |`);
  lines.push(`| Resolved import edges | ${analysis.stats.totalImportEdges} |`);
  lines.push(`| Resolved call edges | ${analysis.stats.totalCallEdges} |`);
  lines.push(`| Unresolved calls (external/built-in) | ${analysis.stats.externalOrBuiltinCallsCount} |`);
  lines.push(`| Unresolved calls (dynamic/unresolved) | ${analysis.stats.dynamicOrUnresolvedCallsCount} |`);
  lines.push(`| Unresolved imports | ${analysis.stats.totalUnresolvedImports} |`);
  lines.push(`| Excluded package-entry exports | ${analysis.stats.excludedPackageEntryExportsCount} |`);
  lines.push(`| Runtime cycle SCCs | ${analysis.stats.runtimeCycleSccs} |`);
  lines.push(`| Type-only cycle SCCs | ${analysis.stats.typeOnlyCycleSccs} |`);
  lines.push(`| Total findings | ${analysis.stats.totalFindings} |`);
  lines.push(`| Warnings | ${analysis.stats.totalWarnings} |`);
  lines.push("");

  lines.push("### Findings by Kind");
  lines.push("");
  lines.push("| Kind | Count |");
  lines.push("| :--- | ---: |");
  for (const kind of KIND_ORDER) {
    lines.push(`| ${kind} | ${analysis.stats.findingsByKind[kind]} |`);
  }
  lines.push("");

  const hotspots = analysis.findings
    .filter((f) => f.kind === "hotspot")
    .map((f) => {
      const file = f.evidence.find((e) => e.file)?.file ?? f.id;
      const stats = analysis.gitStats[file];
      const complexity =
        analysis.files.find((fn) => fn.path === file)?.complexity ?? 0;
      const score = (stats?.churn ?? 0) * complexity;
      return { file, stats, complexity, score };
    })
    .sort((a, b) => b.score - a.score);
  if (hotspots.length > 0) {
    lines.push("## Top Hotspots (Churn × Complexity)");
    lines.push("");
    lines.push("| File | Commits | Churn | Complexity | Score |");
    lines.push("| :--- | ---: | ---: | ---: | ---: |");
    for (const h of hotspots.slice(0, 10)) {
      lines.push(
        `| \`${h.file}\` | ${h.stats?.commitCount ?? 0} | ${h.stats?.churn ?? 0} | ${h.complexity} | ${h.score} |`
      );
    }
    lines.push("");
  }

  const couplings = analysis.findings
    .filter((f) => f.kind === "hidden-coupling")
    .map((f) => {
      const rel = f.relations[0];
      return analysis.coChanges.find(
        (c) => c.fileA === rel?.fromFile && c.fileB === rel?.toFile
      );
    })
    .filter((pair): pair is NonNullable<typeof pair> => Boolean(pair))
    .sort(
      (a, b) =>
        Number(a.siblingPattern) - Number(b.siblingPattern) ||
        b.sharedCommits - a.sharedCommits ||
        b.jaccard - a.jaccard
    );
  if (couplings.length > 0) {
    lines.push("## Top Hidden Co-Change Coupling Pairs");
    lines.push("");
    lines.push(
      "_Non-sibling cross-module pairs are ranked ahead of `sibling-pattern` parallel implementations (same filename in sibling folders)._"
    );
    lines.push("");
    lines.push("| File A | File B | Pattern | Shared Commits | Jaccard | Folder Distance |");
    lines.push("| :--- | :--- | :--- | ---: | ---: | ---: |");
    for (const pair of couplings.slice(0, 10)) {
      lines.push(
        `| \`${pair.fileA}\` | \`${pair.fileB}\` | ${
          pair.siblingPattern ? "sibling-pattern" : "cross-module"
        } | ${pair.sharedCommits} | ${pair.jaccard.toFixed(3)} | ${pair.folderDistance} |`
      );
    }
    lines.push("");
  }

  lines.push("## Findings (Evidence-First)");
  lines.push("");

  for (const kind of KIND_ORDER) {
    const group: Finding[] = analysis.findings.filter((f) => f.kind === kind);
    if (group.length === 0) {
      continue;
    }
    lines.push(`### ${KIND_TITLES[kind]} (${group.length})`);
    lines.push("");
    for (const f of group) {
      lines.push(`#### [${f.confidence.toUpperCase()}] ${f.claim}`);
      lines.push(`- **ID:** \`${f.id}\``);
      lines.push(`- **Confidence rationale:** ${f.confidenceReason}`);
      for (const ev of f.evidence) {
        lines.push(formatEvidenceBullet(ev));
      }
      lines.push("");
    }
  }

  if (analysis.warnings.length > 0) {
    lines.push(`## Warnings (${analysis.warnings.length})`);
    lines.push("");
    for (const w of analysis.warnings.slice(0, 30)) {
      lines.push(`- \`${w.code}\`${w.file ? ` (${w.file})` : ""}: ${w.message}`);
    }
    if (analysis.warnings.length > 30) {
      lines.push(`- ... and ${analysis.warnings.length - 30} more warnings`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
