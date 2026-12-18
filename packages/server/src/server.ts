import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeRepository } from "@code-archaeologist/engine";
import { createApp } from "./app.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");

const port = Number(process.env.PORT) || 3000;
const analysesDir = process.env.CA_ANALYSES_DIR
  ? resolve(process.env.CA_ANALYSES_DIR)
  : resolve(repoRoot, ".archaeologist-cache");
const webDistDir = process.env.CA_WEB_DIST_DIR
  ? resolve(process.env.CA_WEB_DIST_DIR)
  : resolve(here, "../../web/dist");

// Auto-seed Express & Hono analyses if demo-targets/ exists locally and cache is empty.
mkdirSync(analysesDir, { recursive: true });
for (const demoName of ["express", "hono"]) {
  const cachedFile = join(analysesDir, `${demoName}.json`);
  const demoDir = resolve(repoRoot, "demo-targets", demoName);
  if (!existsSync(cachedFile) && existsSync(demoDir)) {
    console.log(`[server] Pre-computing analysis for demo target '${demoName}'...`);
    const result = analyzeRepository(demoDir);
    writeFileSync(cachedFile, JSON.stringify(result, null, 2) + "\n", "utf8");
  }
}

const app = createApp({ analysesDir, webDistDir });
app.listen(port, "0.0.0.0", () => {
  console.log(`Code Archaeologist server listening on http://localhost:${port}`);
});
