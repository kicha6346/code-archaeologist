# Code Archaeologist — Implementation Plan (Amended)

## 1. Architecture Overview

Code Archaeologist is a local-first static + Git analysis pipeline backed by an **evidence-first** data model. Everything flows from a pure TypeScript engine (`packages/engine`) into thin consumers (`packages/cli`, `packages/server`, `packages/web`), with each analysis saved as a single deterministic JSON file on disk (no database, no user accounts, JavaScript/TypeScript only).

1. **Repo Scanner & Guardrails (`packages/engine`)**
   - Walks a target repository safely, skipping `node_modules`, `.git`, `dist`, `build`, `coverage`, symlinks (preventing symlink loops), oversized files, and binary/non-UTF8 files—recording skipped items as structured `AnalysisWarning` entries instead of crashing.
   - Normalizes all internal file IDs and paths to repo-relative POSIX paths (`/`) so Windows and Linux/Docker outputs match identically.
2. **Parser & Resolver (`packages/engine`)**
   - Uses the **TypeScript Compiler API** (`typescript`, `allowJs: true`) to parse `.ts`, `.tsx`, `.js`, and `.jsx` files without executing target code.
   - Extracts imports (ESM `import`, dynamic `import()`, CommonJS `require`), exports (`export`, `export default`, re-exports, `module.exports`, `exports.*`), top-level functions/classes/methods with exact 1-indexed line ranges, call expressions, and per-file branch/cyclomatic complexity.
   - Resolves module specifiers using `tsconfig.json` (`baseUrl`, `paths`), relative extensions, and `index.*` files. Unresolved specifiers (external packages, missing files, computed dynamic imports) are recorded explicitly in `unresolvedImports`.
3. **Dependency Graph & Entry-Point Detector (`packages/engine`)**
   - Builds a typed graph of **file nodes** and **symbol nodes** connected by **import edges** and **call edges** (sorted deterministically).
   - **Call-edge strategy & limitation (Amendment 4):** Call edges use the TypeScript Compiler API `TypeChecker` where static types resolve cleanly (e.g., TypeScript files in `hono`) combined with same-file/imported-symbol AST binding. For dynamic CommonJS code like `express` (`app[method]`, prototype mixins, runtime `require` mutations), `TypeChecker` cannot resolve dynamic dispatch; therefore **file-level impact is primary for `express`**, and symbol-level call limitations are documented explicitly on the graph/UI.
   - Marks entry points from `package.json` (`main`, `module`, `bin`, `exports`), conventional roots, and zero in-degree files. Exports reachable from `package.json` `main`/`module`/`exports`/`bin` (including barrel re-exports) are marked entry-reachable and **excluded from unused-export findings** (Amendment 3).
4. **Git CLI Miner (`packages/engine`)**
   - Invokes `git` CLI safely via `execFile` (no shell interpolation, graceful degradation if `.git` is missing or history is empty/shallow).
   - Computes per-file commit count, distinct authors, last change timestamp, churn (added + deleted lines), and co-change coupling pairs.
5. **Evidence-First Findings Engine (`packages/engine`)**
   - Every `Finding` is constructed via a guarded `createFinding` factory enforcing non-empty `evidence` (`[Evidence, ...Evidence[]]`) and validating that every `code` evidence range exists (`1 <= startLine <= endLine <= fileLineCount`) (Amendments 1 & 8).
   - **Single confidence per finding (Amendment 2):** Each `Finding` has a single `confidence`: `'confirmed'` or `'possible'` (never both). Verifiable facts sit in `evidence` (and `'confirmed'` claims), while interpretive/heuristic claims are marked `'possible'` with the reason stated in `confidenceReason`.
   - Detectors:
     - **Circular dependencies** (`confirmed`) — cycles in the resolved import graph with `code` evidence for every cycle edge.
     - **Unused exports** (`possible`) — exported symbols not referenced internally and not reachable from `package.json` `main`/`module`/`exports`/`bin`; marked `possible` because external/runtime consumers cannot be ruled out statically.
     - **Hotspots** (`possible` risk classification backed by `metric` + `git` evidence) — files exceeding complexity and churn thresholds.
     - **Hidden coupling** (`possible` architectural coupling backed by `git` co-change evidence) — distant-folder file pairs changing together frequently in Git with no direct import edge.
6. **Change Impact Analyzer (`packages/engine`)**
   - Reverse breadth-first traversal from a selected file or symbol across import and call edges, returning sorted dependents with exact paths and `code` edge evidence.
7. **Deterministic JSON & Reports (`packages/engine`)**
   - Outputs deterministic, sorted `AnalysisResult` JSON (with reproducible ordering for golden snapshots) and Markdown / self-contained HTML reports preserving all findings, confidence labels, and evidence citations.
8. **Consumers (`packages/cli`, `packages/server`, `packages/web`)**
   - **Types-only export (Amendment 6):** `packages/engine` exposes `@code-archaeologist/engine/types` containing pure TypeScript types and zero Node-only imports so `packages/web` never bundles Node modules.
   - **CLI (`packages/cli`):** Produces full JSON and Markdown/HTML reports (ready on `express` and `hono` by end of Phase D as a fallback demo — Amendment 9).
   - **Server & Web (`packages/server`, `packages/web`):** Thin Express API + React/Vite/Tailwind/Cytoscape.js/Monaco Editor UI. Docker image includes `git` and pre-generated analyses of `express` and `hono` (Amendment 7).

---

## 2. Package Layout

- **Root (`/`)**: `package.json` (npm workspaces), `tsconfig.base.json`, `vitest.config.ts`, `Dockerfile`, `docker-compose.yml`, `.gitignore`, `README.md`, `scripts/fetch-demo-targets.mjs`
- **`packages/engine`**: Pure library (`src/types.ts` as types-only entry point; scanner, parser, resolver, graph, git-miner, findings, impact, report, deterministic serialization).
- **`packages/cli`**: CLI binary (`analyze`, `impact`, `report`) outputting JSON, Markdown, or HTML.
- **`packages/server`**: Thin Express API wrapping `packages/engine` and serving built UI + pre-generated demo analyses.
- **`packages/web`**: React + Vite + Tailwind + Cytoscape.js + Monaco Editor SPA (imports types only from `@code-archaeologist/engine/types`).
- **`fixtures/`**: Deterministic small test repos with exact expected answers and malformed-input edge cases.
- **`docs/`**: Implementation plan, demo script, and sample generated report.

---

## 3. Shared TypeScript Types (Amendments 1, 2, 6)

Exported from `@code-archaeologist/engine/types` (pure types, zero runtime Node dependencies):

- **`Confidence`**: `'confirmed' | 'possible'` (single value per `Finding`, never both)
- **`Evidence`** (discriminated union on `source`):
  - **`CodeEvidence`**: `source: 'code'`, `file: string`, `startLine: number`, `endLine: number`, `snippet: string` (validated by line-range-exists invariant)
  - **`GitEvidence`**: `source: 'git'`, `file?: string`, `commits: string[]`, `summary: string`
  - **`MetricEvidence`**: `source: 'metric'`, `file?: string`, `name: string`, `value: number`, `threshold: number`
- **`NonEmptyEvidence`**: `[Evidence, ...Evidence[]]` (compile-time + runtime minimum 1 evidence record)
- **`FindingKind`**: `'circular-dependency' | 'unused-export' | 'hotspot' | 'hidden-coupling'`
- **`FindingRelation`**: `fromFile`, `toFile`, `kind: 'imports' | 'calls' | 'co-changes'`, optional `fromSymbol`, optional `toSymbol`
- **`FindingHistorySummary`**: `commits`, `authors`, `lastChangedAt`, `churn`
- **`FindingImpactSummary`**: `dependentFilesCount`, `samplePaths`
- **`Finding`**: `id`, `kind`, `claim`, `confidence` (`'confirmed' | 'possible'`), `confidenceReason`, `evidence` (`NonEmptyEvidence`), `relations`, `history`, `impact`
- **Graph & Analysis Types**: `FileNode`, `SymbolNode`, `DependencyEdge`, `UnresolvedImport`, `FileGitStats`, `CoChangePair`, `ImpactDependent`, `ImpactResult`, `AnalysisWarning`, `AnalysisResult`.

---

## 4. Milestones & Definition of Done

- **Phase A — Project Setup & Parser Spike on Express**
  - Setup npm workspaces, TS configs, Vitest, `packages/engine` types-only entry point, safe scanner, and TS Compiler API parser.
  - *DoD:* `npm test` passes unit + malformed-input fixture tests; spike parses all 142 `express` files cleanly without crashing and reports extracted files, imports, exports, symbols, and unresolved imports.
- **Phase B — Resolver & Dependency Graph**
  - Implement module resolution (`tsconfig` `paths`, `index.*`, ESM/CJS), entry-point reachability from `package.json`, `TypeChecker`-assisted call edges (plus documented limitations), deterministic sorting, and JSON serialization.
  - *DoD:* Fixture tests assert exact counts and `tsconfig` path resolution; report exact cycle counts, unused-export candidates, and co-change pair counts observed on `express` and `hono` (Amendment 5).
- **Phase C — Evidence Model & Findings Engine**
  - Implement guarded `createFinding` factory and all 4 finding detectors with discriminated-union `Evidence` (`code`, `git`, `metric`) and `package.json` export exclusion.
  - *DoD:* Fixture tests assert exact finding counts and exact `code` evidence line numbers; invariant suite passes on fixtures AND on full `express` and `hono` outputs (no finding lacks evidence, every `code` evidence line range exists, deterministic output for golden snapshots — Amendment 8).
- **Phase D — Git Miner, Change Impact Analysis & CLI**
  - Implement Git CLI miner, wire `git`/`metric` evidence into hotspot & hidden-coupling findings, build reverse-path impact analysis, and finish `packages/cli` (JSON + Markdown report).
  - *DoD:* Git miner runs cleanly on `express` (6,186 commits) and `hono` (3,063 commits), gracefully warns when `.git` is missing; impact tests assert exact dependent paths; CLI generates full JSON and Markdown reports on both `express` and `hono` (Amendment 9).
- **Phase E — Web UI**
  - Build `packages/server` thin API + `packages/web` (Cytoscape.js folder-collapsible graph, Monaco Editor highlighting `CodeEvidence` lines, Git history panel, impact explorer, findings list).
  - *DoD:* Clicking nodes, findings, and impact paths opens the file in Monaco scrolled to and highlighted at `startLine..endLine`; folder collapse/expand works smoothly on `express` and `hono`; `packages/web` bundles zero Node modules.
- **Phase F — Report Exporter, Docker & Hardening**
  - Add HTML export, edge-case hardening (circular re-exports, symlinks, non-UTF8, oversized files), and `Dockerfile` + `docker-compose.yml` including `git` and pre-generated analyses of `express` and `hono` (Amendment 7).
  - *DoD:* `docker compose up` starts the full app in one command; `npm test` passes all unit, invariant, and full-repo golden snapshot tests. *(Stretch goal only if core is stable before feature freeze.)*
- **Phase G — Documentation, Demo Script & Submission Checklist**
  - Complete `README.md`, sample report in `docs/`, demo video script, and clean-checkout verification.
  - *DoD:* A judge can fetch demo targets, run `docker compose up` and `npm test`, and execute the demo script without author assistance.

---

## 5. Risk List & Mitigations

1. **Dynamic CommonJS in Express vs TypeScript in Hono:** `TypeChecker` resolves typed calls in `hono` but cannot trace Express's dynamic `app[method]` or prototype mixins; mitigate by defaulting Express impact to file-level and documenting symbol-level limits clearly.
2. **Evidence/Finding schema drift across packages:** Mitigate via `@code-archaeologist/engine/types` types-only export and runtime `createFinding` + invariant tests on full `express` and `hono` runs.
3. **Windows vs Linux path mismatches:** Normalize all paths to POSIX `/` at ingestion and strip/parameterize timestamps in deterministic snapshot comparisons.
4. **Git mining performance (`express` 6,186 commits):** Single-pass `git log --numstat` via `execFile`, capping huge bulk commits from co-change pairing.
5. **Malformed repo inputs:** Enforce file-size limits, symlink tracking, UTF-8 checks, and cycle guards.
6. **Graph readability on 400-file `hono`:** Folder-grouped collapsible Cytoscape nodes by default.
7. **Docker Desktop currently stopped locally:** Launch and verify `docker compose up` in Phase F.
