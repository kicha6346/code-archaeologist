# Code Archaeologist — 3-Minute Live Demo Script

**Setup before starting:** Run `docker compose up --build` (or `npm start`), open **http://localhost:3000**, and confirm **Hono** and **Express** appear in the top repository selector.

---

### 1. Landing & Auto-Selected Evidence Split View (0:00 – 0:40)
- Point out **Code Archaeologist** loads directly onto **Hono** (`399` files, `181` findings) with no waiting, no API key, and no database.
- Notice on first load:
  - Left pane shows the collapsed folder-grouped **Dependency Graph** (clean top-to-bottom layers, `(root)` renamed clearly, red borders highlighting cycle folders, edge thickness scaled by import count).
  - Top-right **Findings** auto-selects the top **Confirmed** runtime cycle (`src/jsx/base.ts -> src/jsx/context.ts -> src/jsx/base.ts`).
  - Bottom-right **Code** pane immediately opens `src/jsx/base.ts` scrolled to and highlighting `line 10` (`from './context'`), alongside **`Evidence 1 of 2` Prev/Next** controls and a draggable divider between Findings and Code.
- Point out the KPI counts in the **Start here** bar: `Confirmed: 48` vs `Possible: 133`, `Cycles (RT/Type): 3/5`, and `Warnings: 1` (click **Overview & Warnings** briefly to show `DECLARATION_FILE_SKIPPED` on `adapters/deno/src/deno.d.ts`).

### 2. Guided Investigation & Interactive Graph (0:40 – 1:25)
- Click **Start here -> Runtime Cycle**: the graph expands `src/jsx`, zooms with padding around the cycle, turns unrelated files into quiet background dots, shows blue dependency edges vs red cycle edges, and highlights `line 10` in Monaco.
- Click **`Evidence 1 of 2 -> Next`** (or click **`CODE src/jsx/context.ts:4`**) to verify the reverse hop directly in `src/jsx/context.ts`.
- Filter **Findings** to **Unused Exports (`Possible`)** to show the three explicit sub-cases (*only used inside its own file*, *referenced only by test/example files*, *not referenced anywhere*) and why every unreferenced export stays `possible`.

### 3. Hotspots, Hidden Coupling & Change Impact (1:25 – 2:20)
- Click **Start here -> Impact: render.ts** (`src/jsx/dom/render.ts`):
  - The graph spotlights `dom/render.ts` and its direct neighbors cleanly without overlapping or cropped folders.
  - The **Impact** tab sorts **`SOURCE`** dependents ahead of **`TEST`** and **`EXAMPLE`** dependents (`50` total dependents with clickable line evidence).
- Switch to the **History** tab to inspect commit count, churn, normalized authors, commit hashes, and co-changing files.
- Open **Overview & Warnings** (or click **Start here -> Hidden Coupling**) to show co-change pairs with zero import edges and `cross-module` pairs ranked before `sibling-pattern` files.

### 4. Express CommonJS Comparison & Export (2:20 – 3:00)
- Switch the top repository dropdown to **Express** (`142` files, `2` findings).
- Point out Express's CommonJS entry graph (`(root) (1)` -> `lib (6)`) and why Express yields `2` confirmed findings (`lib/response.js` complexity `112` and churn×complexity hotspot citing `res.send`, `Highlighting evidence lines 126-222`).
- Open **History** on `lib/response.js` to show multi-thousand-commit Express Git history (`397` commits on `response.js`), and contrast **File Impact** vs **Symbol Impact** (explaining honestly why dynamic CommonJS dispatch favors file-level impact).
- Click **Export Markdown** or **Export HTML** in the top bar (or show [`docs/hono-sample-report.md`](hono-sample-report.md)) to finish with a portable, evidence-cited report.
