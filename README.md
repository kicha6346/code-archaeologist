# Code Archaeologist

**Code Olympics 2026 — FREESTYLE Discipline**

## Why This Exists

Most architecture visualizers and AI codebase summaries produce plausible-looking diagrams or prose that break down the moment an engineer asks *"which exact line proves this?"* or *"will this break if I edit it?"*. **Code Archaeologist** analyzes JavaScript and TypeScript repositories locally to show how a codebase is wired, how it evolved in Git, and what breaks when you change a file or symbol—grounded in an **evidence-first data model** where every finding cites verifiable source lines, Git commits, or measured metrics.

## How It Differs (Grasp, CodeMap, DeepWiki)

- **Evidence-first `Finding` invariant:** Unlike prose-first tools (DeepWiki) or graph-only visualizers (CodeMap, Grasp), Code Archaeologist makes it impossible at compile time and runtime to construct a `Finding` without non-empty `Evidence` (`code` file + line range + snippet, `git` commit hashes + summary, or `metric` value + cutoff).
- **Explicit `confirmed` vs `possible` separation:** Verifiable static/Git facts are labelled `confirmed`, while unprovable static inferences (such as unused exports) are labelled `possible` with the heuristic limitation stated in `confidenceReason`. A finding never mixes both labels or invents facts.
- **Zero API keys, zero database:** Runs 100% deterministically and offline from a single JSON analysis file per repository.

## Architecture

```mermaid
flowchart LR
  Repo["JS / TS Repository + .git"] --> Scanner["Scanner & Guardrails (UTF-8, Symlinks, Size)"]
  Scanner --> Parser["TypeScript Compiler API Parser (.ts/.tsx/.js/.jsx)"]
  Parser --> Resolver["Module Resolver (tsconfig paths, index, package.json)"]
  Resolver --> Graph["Dependency Graph & TypeChecker Calls"]
  Repo --> GitMiner["Git CLI Miner (git log --numstat -M --no-merges --use-mailmap)"]
  Graph --> Findings["Evidence-Enforced Findings Engine"]
  GitMiner --> Findings
  Graph --> Impact["Reverse-Path Change Impact"]
  Findings --> JsonOut["Single Analysis JSON"]
  Impact --> JsonOut
  JsonOut --> CLI["packages/cli (JSON, Markdown, HTML, Impact)"]
  JsonOut --> Server["packages/server (Express API + Path Confinement)"]
  Server --> Web["packages/web (React, Cytoscape.js, Monaco Editor)"]
```

- **`packages/engine`**: Pure TypeScript library (no web/DOM/HTTP dependencies). Exposes `@code-archaeologist/engine/types` as a types-only entry point so `packages/web` never bundles Node code.
- **`packages/cli`**: CLI (`analyze`, `impact`, `report`) outputting JSON, Markdown, and self-contained HTML reports.
- **`packages/server`**: Thin Express 5 API with strict repository-root path confinement for reading source files, impact queries, report downloads, and static UI serving.
- **`packages/web`**: Dark-themed React + Vite + Tailwind + Cytoscape.js + Monaco Editor UI.

## Quick Start (Clean Checkout)

### Option 1: Docker Compose (Recommended — One Command, Pre-Loaded Demos)

Works on **Windows, macOS, and Linux** from a clean checkout. The Docker build includes `git`, clones `express` and `hono` in full, pre-generates their analyses, and serves the UI + API on port `3000`:

```bash
docker compose up --build
```

Then open **http://localhost:3000** in your browser. (`Hono` and `Express` are pre-loaded immediately; you can also analyze any directory mounted inside the container.)

### Option 2: Plain npm (Windows PowerShell, macOS, or Linux)

Prerequisites: **Node.js 22+**, **npm 10+**, and **Git**.

```bash
git clone https://github.com/kicha6346/code-archaeologist.git
cd code-archaeologist
npm install
npm run build
npm run fetch-demos
npm start
```

Open **http://localhost:3000** (`npm start` automatically pre-computes `express` and `hono` into `.archaeologist-cache/` on first boot if `demo-targets/` is present).

### CLI Usage (Fallback Demo)

```bash
# Analyze a repo to JSON, Markdown, and self-contained HTML
node packages/cli/dist/cli.js analyze demo-targets/hono --out hono.json --markdown report.md --html report.html

# Query file or symbol change impact
node packages/cli/dist/cli.js impact hono.json --target src/context.ts

# Render Markdown or HTML from an existing analysis JSON
node packages/cli/dist/cli.js report hono.json --format html --out report.html
```

A generated sample report for Hono is committed at [`docs/hono-sample-report.md`](docs/hono-sample-report.md).

## Running Tests

- **Fast suite (~20s, no `demo-targets/` required):**
  ```bash
  npm test
  ```
  Runs unit, fixture, Git-history, impact, hardening, CLI, server security/API, and React UI smoke tests.

- **Full suite (includes full `express` and `hono` determinism & invariant checks):**
  ```bash
  npm run fetch-demos
  npm run test:full
  ```
  *(Full-target tests skip automatically if `demo-targets/` is absent.)*

## Key Design Decisions

1. **Types-only boundary (`@code-archaeologist/engine/types`):** Verified by automated test so `packages/web` never pulls `node:fs`, `node:child_process`, or `typescript` into the browser bundle.
2. **File roles (`source` | `test` | `example` | `config`):** Findings (cycles, unused exports, hotspots, hidden coupling) focus on `source` files, while `test` and `example` files remain tagged dependents in Change Impact analysis.
3. **Runtime vs type-only cycles:** Import edges preserve `isTypeOnly` (`import type` / `export type`), separating runtime cycles from erased compile-time type cycles and grouping findings by Strongly Connected Component (SCC).
4. **Call-edge honesty:** Call edges are added only when resolved via the TypeScript `TypeChecker` or an explicit static local/imported binding. Unresolved calls are split into external/built-in vs dynamic/unresolved instead of guessing edges.
5. **Percentile ranking & `sibling-pattern` tagging:** Complexity and `churn × complexity` hotspots keep only the top 10% of source files as findings (raw metrics remain on every `FileNode`). Co-change pairs sharing the same filename in parallel sibling folders are tagged `sibling-pattern` and ranked after cross-module pairs.
6. **Single-pass Git miner (`execFileSync`):** Runs `git log --numstat -M --no-merges --use-mailmap` once with no shell interpolation, tracks renames into current graph files, honours `.mailmap` and merges authors sharing normalized emails or accent/case-folded names, excludes merge commits, and skips bulk commits (`> 20` graph files) from co-change pairing.
7. **CommonJS self-export & namespace access tracking:** Counts property reads on a file's own `exports`/`module.exports` object (e.g. `exports.etag`, `exports.wetag`) and on `require()` namespace aliases (e.g. `utils.etag`) as references, and cites the most complex function and line range on complexity/hotspot findings.

## Known Limits

- **JavaScript & TypeScript only:** Other languages are out of scope.
- **Dynamic CommonJS dispatch:** Express patterns such as `app[method]`, prototype mixins, and untyped middleware callbacks cannot be resolved statically to symbol call edges; use **File Impact** for dynamic CommonJS repositories.
- **Static unused-export blind spots:** Public exports reachable from `package.json` (`main`, `module`, `bin`, `exports`) and workspace manifests (`adapters/*`, `packages/*`) are excluded, and remaining exports are split into *test/example-only*, *over-exported (defining file only)*, and *unreferenced in repo*. Runtime reflection or external callers cannot be ruled out statically, so all remain `possible`.
- **Single-user local tool:** No authentication, accounts, or database; each analysis is stored as a standalone JSON file.

## AI Tools Disclosure

This project was built with the assistance of Google DeepMind's Antigravity AI coding assistant under human engineering direction: every phase was reviewed against explicit architectural amendments, hand-verified against `expressjs/express` and `honojs/hono` source files, and validated with independent fixture suites, path-confinement security tests, and automated evidence invariants.
