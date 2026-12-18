# Code Olympics 2026 (FREESTYLE) — Submission Checklist

- [x] **Public GitHub repository:** `https://github.com/kicha6346/code-archaeologist`
- [x] **Discipline named in README:** Code Olympics 2026 — **FREESTYLE** discipline ([`README.md`](../README.md))
- [x] **Differentiation explained:** Evidence-first `Finding` invariant (`confirmed` vs `possible`, zero invented facts) vs Grasp, CodeMap, and DeepWiki
- [x] **One-command Docker setup:** `docker compose up --build` serves UI + API on `http://localhost:3000` with `git`, cloned `express`/`hono`, pre-generated analyses, and healthcheck
- [x] **Clean-checkout plain-npm instructions:** `npm install && npm run build && npm run fetch-demos && npm start`
- [x] **Automated test suites:** `npm test` (fast fixture/API/hardening/UI suite) and `npm run test:full` (includes full `express` and `hono` determinism & evidence invariants)
- [x] **Fallback CLI demo:** `packages/cli` produces JSON, Markdown, HTML reports and impact queries ([`docs/hono-sample-report.md`](hono-sample-report.md))
- [x] **Design decisions & known limits documented:** [`README.md`](../README.md) & [`docs/IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md)
- [x] **Honest AI disclosure:** Included in [`README.md`](../README.md)
- [x] **Demo & video scripts:** [`docs/DEMO_SCRIPT.md`](DEMO_SCRIPT.md) and [`docs/VIDEO_SCRIPT.md`](VIDEO_SCRIPT.md)
- [ ] **Record & attach demo video / live link:** Record 2–3 min screencast using [`docs/VIDEO_SCRIPT.md`](VIDEO_SCRIPT.md) before final form submission
