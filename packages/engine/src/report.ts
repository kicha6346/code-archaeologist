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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Renders a self-contained HTML report with inline styles, preserving every
 * finding's confidence badge, confidenceReason, and evidence citations.
 */
export function renderHtmlReport(analysis: AnalysisResult): string {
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

  const findingsHtml = KIND_ORDER.map((kind) => {
    const group = analysis.findings.filter((f) => f.kind === kind);
    if (group.length === 0) {
      return "";
    }
    const items = group
      .map((f) => {
        const badgeClass =
          f.confidence === "confirmed" ? "badge-confirmed" : "badge-possible";
        const evidenceItems = f.evidence
          .map((ev) => {
            if (ev.source === "code") {
              return `<li><span class="ev-tag">CODE</span> <code>${escapeHtml(
                ev.file
              )}:${ev.startLine}-${ev.endLine}</code><pre>${escapeHtml(
                ev.snippet
              )}</pre></li>`;
            }
            if (ev.source === "git") {
              const hashes = ev.commits
                .slice(0, 6)
                .map((c) => `<code>${escapeHtml(c.slice(0, 8))}</code>`)
                .join(" ");
              return `<li><span class="ev-tag">GIT</span> ${escapeHtml(
                ev.summary
              )} ${hashes ? `(${hashes})` : ""}</li>`;
            }
            return `<li><span class="ev-tag">METRIC</span> <code>${escapeHtml(
              ev.name
            )}</code> = <strong>${ev.value}</strong> (threshold: ${
              ev.threshold
            })</li>`;
          })
          .join("\n");

        return `<article class="finding">
          <div class="finding-head">
            <span class="badge ${badgeClass}">${f.confidence.toUpperCase()}</span>
            <span class="finding-title">${escapeHtml(f.claim)}</span>
          </div>
          <p class="reason">${escapeHtml(f.confidenceReason)}</p>
          <ul class="evidence-list">${evidenceItems}</ul>
        </article>`;
      })
      .join("\n");

    return `<section><h3>${escapeHtml(KIND_TITLES[kind])} (${group.length})</h3>${items}</section>`;
  }).join("\n");

  const hotspotRows = hotspots
    .slice(0, 10)
    .map(
      (h) =>
        `<tr><td><code>${escapeHtml(h.file)}</code></td><td>${
          h.stats?.commitCount ?? 0
        }</td><td>${h.stats?.churn ?? 0}</td><td>${h.complexity}</td><td>${
          h.score
        }</td></tr>`
    )
    .join("");

  const couplingRows = couplings
    .slice(0, 10)
    .map(
      (c) =>
        `<tr><td><code>${escapeHtml(c.fileA)}</code></td><td><code>${escapeHtml(
          c.fileB
        )}</code></td><td>${
          c.siblingPattern ? "sibling-pattern" : "cross-module"
        }</td><td>${c.sharedCommits}</td><td>${c.jaccard.toFixed(3)}</td><td>${
          c.folderDistance
        }</td></tr>`
    )
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Code Archaeologist Report — ${escapeHtml(analysis.repoName)}</title>
  <style>
    :root { color-scheme: dark; --bg:#0b1020; --panel:#12192e; --border:#25314d; --text:#e2e8f0; --muted:#94a3b8; --cyan:#38bdf8; --ok:#22c55e; --warn:#f59e0b; }
    body { margin:0; padding:2rem; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background:var(--bg); color:var(--text); line-height:1.5; }
    main { max-width:1100px; margin:0 auto; }
    h1, h2, h3 { color:#f8fafc; }
    .meta { background:var(--panel); border:1px solid var(--border); border-radius:10px; padding:1rem 1.25rem; margin-bottom:1.5rem; font-size:0.92rem; color:var(--muted); }
    .grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap:0.75rem; margin-bottom:1.5rem; }
    .card { background:var(--panel); border:1px solid var(--border); border-radius:10px; padding:0.9rem 1rem; }
    .card .num { font-size:1.5rem; font-weight:700; color:var(--cyan); }
    table { width:100%; border-collapse:collapse; margin-bottom:1.5rem; background:var(--panel); border:1px solid var(--border); }
    th, td { padding:0.55rem 0.75rem; border-bottom:1px solid var(--border); text-align:left; font-size:0.88rem; }
    th { background:#18223d; color:#cbd5e1; }
    .finding { background:var(--panel); border:1px solid var(--border); border-radius:10px; padding:1rem; margin-bottom:0.85rem; }
    .finding-head { display:flex; align-items:center; gap:0.6rem; flex-wrap:wrap; }
    .finding-title { font-weight:600; color:#f1f5f9; }
    .badge { font-size:0.72rem; font-weight:700; padding:0.15rem 0.5rem; border-radius:999px; letter-spacing:0.04em; }
    .badge-confirmed { background:rgba(34,197,94,0.18); color:#86efac; border:1px solid rgba(34,197,94,0.45); }
    .badge-possible { background:rgba(245,158,11,0.18); color:#fcd34d; border:1px solid rgba(245,158,11,0.45); }
    .reason { margin:0.45rem 0 0.65rem; font-size:0.88rem; color:var(--muted); }
    .evidence-list { margin:0; padding-left:1.2rem; font-size:0.85rem; }
    .ev-tag { display:inline-block; font-size:0.7rem; font-weight:700; padding:0.05rem 0.35rem; border-radius:4px; background:#1e293b; color:var(--cyan); margin-right:0.35rem; }
    pre { background:#070b16; border:1px solid var(--border); border-radius:6px; padding:0.55rem; overflow:auto; margin:0.35rem 0; font-size:0.8rem; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color:#bae6fd; }
  </style>
</head>
<body>
  <main>
    <h1>Code Archaeologist Report — ${escapeHtml(analysis.repoName)}</h1>
    <div class="meta">
      <div><strong>Analyzed at:</strong> ${escapeHtml(analysis.analyzedAt)}</div>
      <div><strong>Git history:</strong> ${analysis.gitAvailable ? "available" : "unavailable"}</div>
      <div><strong>Call resolution:</strong> ${escapeHtml(analysis.callResolutionNote)}</div>
      <div><strong>Git policy:</strong> ${escapeHtml(analysis.gitNote)}</div>
    </div>
    <div class="grid">
      <div class="card"><div>Files</div><div class="num">${analysis.stats.totalFiles}</div></div>
      <div class="card"><div>Symbols</div><div class="num">${analysis.stats.totalSymbols}</div></div>
      <div class="card"><div>Import Edges</div><div class="num">${analysis.stats.totalImportEdges}</div></div>
      <div class="card"><div>Call Edges</div><div class="num">${analysis.stats.totalCallEdges}</div></div>
      <div class="card"><div>Findings</div><div class="num">${analysis.stats.totalFindings}</div></div>
      <div class="card"><div>Warnings</div><div class="num">${analysis.stats.totalWarnings}</div></div>
    </div>
    ${
      hotspotRows
        ? `<h2>Top Hotspots (Churn × Complexity)</h2><table><thead><tr><th>File</th><th>Commits</th><th>Churn</th><th>Complexity</th><th>Score</th></tr></thead><tbody>${hotspotRows}</tbody></table>`
        : ""
    }
    ${
      couplingRows
        ? `<h2>Top Hidden Co-Change Coupling Pairs</h2><p class="reason">Non-sibling cross-module pairs are ranked ahead of sibling-pattern parallel implementations.</p><table><thead><tr><th>File A</th><th>File B</th><th>Pattern</th><th>Shared</th><th>Jaccard</th><th>Distance</th></tr></thead><tbody>${couplingRows}</tbody></table>`
        : ""
    }
    <h2>Evidence-First Findings</h2>
    ${findingsHtml}
  </main>
</body>
</html>`;
}
