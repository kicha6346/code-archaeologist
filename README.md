# Code Archaeologist

**Code Olympics 2026 — FREESTYLE Discipline**

> **Live demo (video):** https://youtu.be/VIDEO_ID_PLACEHOLDER *(unlisted walkthrough video link — update before submission)*

![Hono dependency graph and evidence split view](docs/screenshots/hono-initial-1366x768.png)

## Why This Exists

Most architecture visualizers and AI codebase summaries produce plausible-looking diagrams or prose that break down the moment an engineer asks *"which exact line proves this?"* or *"will this break if I edit it?"*. **Code Archaeologist** analyzes JavaScript and TypeScript repositories locally to show how a codebase is wired, how it evolved in Git, and what breaks when you change a file or symbol—grounded in an **evidence-first data model** where every finding cites verifiable source lines, Git commits, or measured metrics.

## How It Differs (Grasp, CodeMap, DeepWiki)

- **Evidence-first `Finding` invariant:** Unlike prose-first tools (DeepWiki) or graph-only visualizers (CodeMap, Grasp), Code Archaeologist makes it impossible at compile time and runtime to construct a `Finding` without non-empty `Evidence` (`code` file + line range + snippet, `git` commit hashes + summary, or `metric` value + cutoff).
- **Explicit `confirmed` vs `possible` separation:** Verifiable static/Git facts are labelled `confirmed`, while unprovable static inferences (such as unused exports) are labelled `possible` with the heuristic limitation stated in `confidenceReason`. A finding never mixes both labels or invents facts.
- **Zero API keys, zero database:** Runs 100% deterministically and offline from a single JSON analysis file per repository.

## Quick Start (Clean Checkout)

### Option 1: Docker Compose (Recommended — One Command, Pre-Loaded Demos)

Works on **Windows, macOS, and Linux** from a clean checkout. The Docker build includes `git`, attempts to clone the pinned `express` and `hono` commits in full (falling back automatically to the committed [`precomputed/`](precomputed) JSON files if offline), and serves the UI + API on port `3000`:

```bash
git clone https://github.com/kicha6346/code-archaeologist.git
cd code-archaeologist
docker compose up --build
```

Then open **http://localhost:3000** in your browser. **Hono** and **Express** are pre-loaded on first paint.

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

Then open **http://localhost:3000**. Even without `npm run fetch-demos`, [`npm start`](package.json) seeds from [`precomputed/express.json`](precomputed/express.json) and [`precomputed/hono.json`](precomputed/hono.json).

### Running Tests

- **Fast suite (~20–30s, fixtures, unit, API security, UI smoke tests, README check — no `demo-targets/` required):**
  ```bash
  npm test
  ```
- **Full suite (includes full pinned `express` and `hono` determinism & evidence invariant checks):**
  ```bash
  npm run fetch-demos
  npm run test:full
  ```
  *(Full-target tests skip automatically if `demo-targets/` is absent.)*

### CLI Usage (Fallback Demo)

```bash
# Analyze a repo to JSON, Markdown, and self-contained HTML
npm run cli -- analyze demo-targets/hono --out hono.json --markdown report.md --html report.html

# Query file or symbol change impact
npm run cli -- impact precomputed/hono.json --target src/context.ts

# Render Markdown or HTML from an existing analysis JSON
npm run cli -- report precomputed/hono.json --format html --out hono-report.html
```

A generated Markdown sample report for Hono is committed at [`docs/hono-sample-report.md`](docs/hono-sample-report.md).

## Pinned Demo Targets & What Each Shows

[`scripts/fetch-demo-targets.mjs`](scripts/fetch-demo-targets.mjs) clones and detaches both open-source targets at exact commits (also used in [`Dockerfile`](Dockerfile), `npm run test:full`, and [`precomputed/`](precomputed)):

| Target | Pinned Commit | Files / Findings | Best Used For |
| --- | --- | --- | --- |
| **honojs/hono** | `aa9467bcdbb4fc82e2b94c12d6d7cf2692c432d6` | `399` files, `181` findings (`8` cycles: `3` runtime / `5` type-only, `133` possible unused exports, `14` complexity, `20` hotspots, `6` hidden coupling) | Dependency graph, runtime & type cycles, hotspots, hidden coupling, and change impact analysis |
| **expressjs/express** | `43fca52d28a422c8be48fd489cbd4f2d6152bab6` | `142` files, `2` findings (`1` high-complexity, `1` hotspot on `lib/response.js`) | CommonJS resolution (`module.exports = require(...)`) and multi-thousand-commit Git history |

![Impact analysis on Hono dom/render.ts](docs/screenshots/hono-impact-1366x768.png)

![Express CommonJS hotspot evidence](docs/screenshots/express-1366x768.png)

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

- [`packages/engine`](packages/engine): Pure TypeScript analysis library (no web/DOM/HTTP dependencies). Exposes `@code-archaeologist/engine/types` as a types-only entry point so `packages/web` never bundles Node code.
- [`packages/cli`](packages/cli): CLI (`analyze`, `impact`, `report`) outputting JSON, Markdown, and self-contained HTML reports.
- [`packages/server`](packages/server): Thin Express 5 API with strict repository-root path confinement for reading source files, impact queries, report downloads, and serving static UI assets.
- [`packages/web`](packages/web): Dark-themed React + Vite + Tailwind + Cytoscape.js + Monaco Editor UI with evidence split view, resizable divider, and interactive Start Here strip.

## Key Design Decisions

1. **Types-only boundary (`@code-archaeologist/engine/types`):** Verified by automated test in [`packages/web/tests/app.test.tsx`](packages/web/tests/app.test.tsx) so `packages/web` never imports `node:*` or engine runtime code.
2. **File roles (`source` | `test` | `example` | `config`):** Findings focus on `source` files, while `test` and `example` files remain tagged dependents in Change Impact analysis (sorted `source` first, then `config`, `test`, `example`).
3. **Runtime vs type-only cycles:** Import edges preserve `isTypeOnly` (`import type` / `export type`), separating runtime cycles from erased compile-time type cycles and grouping findings by Strongly Connected Component (SCC).
4. **Call-edge honesty:** Call edges are added only when resolved via the TypeScript `TypeChecker` or an explicit static local/imported binding. Unresolved calls are split into external/built-in vs dynamic/unresolved instead of guessing edges.
5. **Percentile ranking & `sibling-pattern` tagging:** Complexity and `churn × complexity` hotspots keep only the top 10% of source files as findings (raw metrics remain on every `FileNode`). Co-change pairs sharing the same filename in parallel sibling folders are tagged `sibling-pattern` and ranked after cross-module pairs.
6. **Single-pass Git miner (`execFileSync`):** Runs `git log --numstat -M --no-merges --use-mailmap` once with no shell interpolation, tracks renames into current graph files, honours `.mailmap` and merges authors sharing normalized emails or accent/case-folded names, excludes merge commits, and skips bulk commits (`> 20` graph files) from co-change pairing.
7. **CommonJS self-export & namespace access tracking:** Counts property reads on a file's own `exports`/`module.exports` object (e.g., `exports.etag`, `exports.wetag` in Express `lib/utils.js`) and on `require()` namespace aliases, and cites the most complex function and line range on complexity/hotspot findings.

## Known Limits

- **JavaScript & TypeScript only:** Other languages are out of scope.
- **Author counts are approximate:** Even after `.mailmap` resolution, email matching, and accent/case-folded name normalization, committers using completely separate emails and display names cannot be merged automatically.
- **Unused-export findings are `possible`, not `confirmed`:** Public exports reachable from `package.json` (`main`, `module`, `bin`, `exports`) and workspace manifests are excluded, and remaining exports are separated into *test/example-only*, *over-exported (defining file only)*, and *unreferenced in repo*. Dynamic reflection or out-of-repo consumers cannot be ruled out statically, so every unused-export finding remains `possible`.
- **Dynamic CommonJS dispatch:** Express patterns such as `app[method]`, prototype mixins, and untyped middleware callbacks cannot be resolved statically to symbol call edges; use **File Impact** for dynamic CommonJS repositories (`2` static findings on Express: complexity and hotspot on `lib/response.js`).
- **Single-user local tool:** No authentication, accounts, or database; each analysis is stored as one standalone JSON file.

## Troubleshooting

- **Docker is not running:** Start Docker Desktop (Windows/macOS) or the `dockerd` service (Linux) until `docker info` succeeds, or run without Docker via **Option 2: Plain npm** (`npm install && npm run build && npm start`).
- **Port `3000` is already in use:** Stop the conflicting container/process (`docker compose down`) or start on another port:
  - Plain npm: `$env:PORT=3001; npm start` (PowerShell) or `PORT=3001 npm start` (macOS/Linux).
  - Docker: run `docker run --rm -p 3001:3000 <image>` or adjust the `ports` mapping in [`docker-compose.yml`](docker-compose.yml).
- **No network access during Docker build:** If `git clone` cannot reach GitHub inside `docker compose up --build`, the `Dockerfile` catches the clone error and keeps the committed [`precomputed/express.json`](precomputed/express.json) and [`precomputed/hono.json`](precomputed/hono.json) analyses so the container still boots with both demos loaded.
- **Slow first run:** Cloning full Git histories for `express` and `hono` plus running TypeScript Compiler API analysis during `docker compose up --build` takes ~1–2 minutes depending on network speed. Once built, startup is under a second, and local `npm start` falls back immediately to [`precomputed/`](precomputed) without cloning.

## AI Tools Disclosure

This project was built with the assistance of Google DeepMind's Antigravity AI coding assistant under human engineering direction: every phase was reviewed against explicit architectural amendments, hand-verified against `expressjs/express` and `honojs/hono` source files, and validated with independent fixture suites, path-confinement security tests, browser layout checks, and automated evidence invariants.
