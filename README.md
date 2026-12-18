# Code Archaeologist

**Code Olympics 2026 — FREESTYLE Discipline**

Code Archaeologist analyses JavaScript and TypeScript repositories to show how a codebase works, how it evolved, and what breaks if you change it—backed by **evidence-first findings** that cite exact files, line ranges, and Git history.

## Demo Targets

To fetch the full Git history of our two benchmark demo repositories (`express` and `hono`) into `demo-targets/` (which is gitignored):

```bash
node scripts/fetch-demo-targets.mjs
```

- **Primary target:** `express` (JavaScript)
- **Secondary target:** `hono` (TypeScript)

> Full setup, architecture, and Docker instructions will be added as the implementation progresses.
