# Code Archaeologist — 3-Minute Live Demo Script

**Setup before starting:** Run `docker compose up --build` (or `npm start`), wait for `http://localhost:3000`, and confirm **Hono** and **Express** appear in the top repository selector.

---

### 1. Landing & Evidence-First Thesis (0:00 – 0:35)
- Open **http://localhost:3000**. Point out **Code Archaeologist** with **Hono** (`399` files) pre-loaded—no waiting, no API key, no database.
- Highlight the KPI strip: **Confirmed** vs **Possible** findings, **Runtime vs Type-Only Cycle SCCs** (`3` runtime / `5` type-only), and the **Warnings** count (`1` — click **Overview & Warnings** to show `DECLARATION_FILE_SKIPPED` for `adapters/deno/src/deno.d.ts`, proving nothing is silently dropped).

### 2. Interactive Graph on 399 Files (0:35 – 1:10)
- Switch back to **Dependency Graph**. Point out folder compound nodes are **collapsed by default** and test files are hidden by default so 399 files remain readable.
- Click the **`src/jsx`** folder node (or chip) to expand it—notice red cycle borders and larger orange-tinted hotspot nodes (`churn × complexity`).
- Click **`src/jsx/base.ts`** to open it in **Investigate & Code**.

### 3. Findings -> Exact Monaco Evidence (1:10 – 1:50)
- Click **Findings** on the right pane and filter by **Cycles** (`Confirmed`).
- Point out the runtime cycle claim (`src/jsx/base.ts -> src/jsx/context.ts -> src/jsx/base.ts`) and read `confidenceReason`: the cycle existence is `confirmed`; whether it causes issues is `possible`.
- Click **`CODE src/jsx/base.ts:10`** — Monaco opens immediately, scrolled to and highlighting line `10` (`from './context'`).
- Filter Findings by **Unused Exports** (`Possible`) to show the three explicit sub-cases (*only used inside its own file*, *referenced only by test/example files*, *not referenced anywhere*).

### 4. Git History, Coupling & Impact Analysis (1:50 – 2:35)
- Filter Findings by **Hotspots**, click **`src/context.ts`** (or `src/jsx/dom/render.ts`), and open **Investigate & Code -> History & Coupling**.
  - Show `242` commits, `4,798` churn, distinct authors, commit hashes, and co-changing files.
- Open **Impact Analysis** on `src/context.ts` (**File Impact**):
  - Show transitive dependents across `source`, `test`, and `example` roles with exact import paths and clickable line citations.
- Switch to **Overview & Warnings** and point to **Hidden Co-Change Coupling**, highlighting `cross-module` pairs ranked before `sibling-pattern` parallel implementations.

### 5. Express CommonJS Comparison & Report Export (2:35 – 3:00)
- Switch the top dropdown to **Express** (`142` files, `6,186` commits).
- Show `lib/response.js` as the top hotspot (`112` branch complexity) and show **Impact Analysis -> File Impact** vs **Symbol Impact** (explaining honestly why dynamic CommonJS dispatch favors file-level impact).
- Click **Export Markdown** or **Export HTML** in the top bar (or show [`docs/hono-sample-report.md`](hono-sample-report.md)) to conclude with a portable, evidence-cited report.
