# Code Archaeologist — Video Narration Script (2:45)

- **[0:00 – 0:25] Hook & Differentiation**
  > "Architecture visualizers look impressive until you ask a simple question: *which exact line proves this?* Most tools either dump a giant hairball graph or summarize files with an LLM that can hallucinate. Code Archaeologist is built around one rule: **evidence first**. Every finding must cite exact source lines, Git commits, or measured metrics, and separate `confirmed` facts from `possible` interpretations."

- **[0:25 – 0:55] Clean UI & Honest Graph**
  > "Here we've loaded Hono—399 TypeScript files and over 3,000 commits—running locally in Docker with zero API keys. By default, folders stay collapsed and tests are hidden so the graph stays readable. Expanding `src/jsx` immediately highlights runtime circular imports in red and high-churn, high-complexity hotspots in orange. Even skipped `.d.ts` files appear transparently in Warnings."

- **[0:55 – 1:35] Evidence -> Monaco & Confidence Model**
  > "Switching to Findings, we filter to Cycles. Notice the claim states only the verified fact that a runtime cycle exists between `src/jsx/base.ts` and `src/jsx/context.ts`—and clicking the code badge jumps Monaco straight to line 10. For unused exports, every finding is marked `possible`, excludes `package.json` entry points, and tells you whether an export is over-exported inside its own file, used only by tests, or unreferenced anywhere."

- **[1:35 – 2:15] Git History, Hidden Coupling & Change Impact**
  > "Clicking `src/context.ts` opens its full Git history—242 commits, churn, normalized authors—and Change Impact analysis, tracing every dependent file across source, tests, and examples with clickable import lines. In Hidden Coupling, pairs without an import edge that change together in Git are detected, with parallel `sibling-pattern` implementations tagged and ranked after true cross-module coupling."

- **[2:15 – 2:45] Express Comparison, Export & Close**
  > "Switching to Express—142 JavaScript files and over 6,100 commits—shows CommonJS `module.exports` support, `lib/response.js` as the top hotspot, and honest documentation of where dynamic CommonJS calls can't be resolved statically. Finally, one click exports a self-contained HTML or Markdown report—and the same engine powers our CLI and automated invariant suite. Thanks for watching."
