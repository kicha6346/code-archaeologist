# Code Archaeologist

**Code Olympics 2026 — FREESTYLE Discipline**

Code Archaeologist analyses JavaScript and TypeScript repositories to show how a codebase works, how it evolved, and what breaks if you change it—backed by **evidence-first findings** that cite exact files, line ranges, Git commits, and complexity metrics.

## Demo Targets

To fetch the full Git history of our two benchmark demo repositories (`express` and `hono`) into `demo-targets/` (which is gitignored):

```bash
npm run fetch-demos
```

- **Primary target:** `express` (JavaScript)
- **Secondary target:** `hono` (TypeScript)

## Building & Testing

```bash
npm install
npm run build
```

- **Fast test suite (`npm test`):** Runs unit, fixture, Git-history, impact, and CLI tests (`< 15s`, does not require `demo-targets/`).
- **Full test suite (`npm run test:full`):** Runs the fast suite plus full-repository determinism and evidence-invariant verification on `demo-targets/express` and `demo-targets/hono` (automatically skipped if `demo-targets/` is absent).

## CLI Usage (Fallback Demo)

```bash
# Produce full JSON analysis and Markdown report
node packages/cli/dist/cli.js analyze demo-targets/express --out .cache/express.json --markdown .cache/express-report.md
node packages/cli/dist/cli.js analyze demo-targets/hono --out .cache/hono.json --markdown docs/hono-sample-report.md

# Query change impact for a file or symbol
node packages/cli/dist/cli.js impact .cache/hono.json --target src/context.ts

# Render Markdown from an existing JSON analysis
node packages/cli/dist/cli.js report .cache/hono.json --format markdown --out report.md
```

> Web UI and Docker Compose instructions will be added in Phases E–G.
