import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startTestServer(analysesDir: string) {
  const app = createApp({ analysesDir, maxRepoFiles: 100 });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolveServer) => {
    const s = app.listen(0, "127.0.0.1", () => resolveServer(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      })
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("server API and security confinement (Phase E)", () => {
  it("analyzes a repo, lists it, queries impact, exports Markdown/HTML, and rejects traversal/non-source reads", async () => {
    const analysesDir = createTempDir("ca-srv-cache-");
    const repoDir = createTempDir("ca-srv-repo-");
    const outsideDir = createTempDir("ca-srv-outside-");

    mkdirSync(join(repoDir, "src"), { recursive: true });
    writeFileSync(
      join(repoDir, "package.json"),
      JSON.stringify({ name: "srv-fixture", main: "./src/index.ts" }),
      "utf8"
    );
    writeFileSync(join(repoDir, ".env"), "SECRET=do_not_expose\n", "utf8");
    writeFileSync(
      join(repoDir, "src/util.ts"),
      "export function ping(): string { return 'pong'; }\n",
      "utf8"
    );
    writeFileSync(
      join(repoDir, "src/index.ts"),
      'import { ping } from "./util";\nexport function run() { return ping(); }\n',
      "utf8"
    );
    writeFileSync(join(outsideDir, "secret.ts"), "export const secret = 1;\n", "utf8");

    let symlinkCreated = false;
    try {
      symlinkSync(join(outsideDir, "secret.ts"), join(repoDir, "src/escape.ts"));
      symlinkCreated = true;
    } catch {
      // Unprivileged Windows accounts without Developer Mode cannot create file symlinks.
    }

    const srv = await startTestServer(analysesDir);
    try {
      const health = await fetch(`${srv.baseUrl}/api/health`);
      expect(health.status).toBe(200);

      // Analyze the fixture repo
      const analyzeRes = await fetch(`${srv.baseUrl}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoPath: repoDir, id: "srv-fixture" })
      });
      expect(analyzeRes.status).toBe(200);

      // List analyses
      const listRes = await fetch(`${srv.baseUrl}/api/analyses`);
      const listJson = (await listRes.json()) as { analyses: Array<{ id: string }> };
      expect(listJson.analyses.map((a) => a.id)).toContain("srv-fixture");

      // Valid source file read
      const okFile = await fetch(
        `${srv.baseUrl}/api/analyses/srv-fixture/file?path=src/util.ts`
      );
      expect(okFile.status).toBe(200);
      const okFileJson = (await okFile.json()) as { content: string };
      expect(okFileJson.content).toContain("ping");

      // Reject path traversal
      const trav1 = await fetch(
        `${srv.baseUrl}/api/analyses/srv-fixture/file?path=../outside/secret.ts`
      );
      expect(trav1.status).toBe(403);

      const trav2 = await fetch(
        `${srv.baseUrl}/api/analyses/srv-fixture/file?path=%2e%2e%2fsecret.ts`
      );
      expect(trav2.status).toBe(403);

      // Reject non-JS/TS files (.env, package.json)
      const envRes = await fetch(
        `${srv.baseUrl}/api/analyses/srv-fixture/file?path=.env`
      );
      expect(envRes.status).toBe(403);

      const pkgRes = await fetch(
        `${srv.baseUrl}/api/analyses/srv-fixture/file?path=package.json`
      );
      expect(pkgRes.status).toBe(403);

      // Reject symlink escape if OS permitted symlink creation
      if (symlinkCreated) {
        const symRes = await fetch(
          `${srv.baseUrl}/api/analyses/srv-fixture/file?path=src/escape.ts`
        );
        expect(symRes.status).toBe(403);
      }

      // Impact query
      const impactRes = await fetch(
        `${srv.baseUrl}/api/analyses/srv-fixture/impact`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ target: "src/util.ts", mode: "file" })
        }
      );
      expect(impactRes.status).toBe(200);
      const impactJson = (await impactRes.json()) as {
        dependents: Array<{ target: string }>;
      };
      expect(impactJson.dependents.map((d) => d.target)).toEqual(["src/index.ts"]);

      // Markdown & HTML report downloads
      const mdRes = await fetch(
        `${srv.baseUrl}/api/analyses/srv-fixture/report?format=markdown`
      );
      expect(mdRes.status).toBe(200);
      expect(await mdRes.text()).toContain("# Code Archaeologist Report");

      const htmlRes = await fetch(
        `${srv.baseUrl}/api/analyses/srv-fixture/report?format=html`
      );
      expect(htmlRes.status).toBe(200);
      expect(await htmlRes.text()).toContain("<!doctype html>");

      const searchRes = await fetch(
        `${srv.baseUrl}/api/analyses/srv-fixture/search?q=ping`
      );
      expect(searchRes.status).toBe(200);
      const searchJson = (await searchRes.json()) as { hits: Array<{ id: string }> };
      expect(searchJson.hits.length).toBeGreaterThanOrEqual(1);
    } finally {
      await srv.close();
    }
  });

  it("handles bad analyze inputs and empty repositories gracefully", async () => {
    const analysesDir = createTempDir("ca-srv-bad-cache-");
    const emptyRepo = createTempDir("ca-srv-empty-");
    const srv = await startTestServer(analysesDir);

    try {
      const missingBody = await fetch(`${srv.baseUrl}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      expect(missingBody.status).toBe(400);

      const nonExistent = await fetch(`${srv.baseUrl}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoPath: resolve(REPO_ROOT, "does-not-exist-999") })
      });
      expect(nonExistent.status).toBe(400);

      const emptyRes = await fetch(`${srv.baseUrl}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoPath: emptyRepo, id: "empty-repo" })
      });
      expect(emptyRes.status).toBe(200);
      const emptyJson = (await emptyRes.json()) as {
        analysis: { warnings: Array<{ code: string }> };
      };
      expect(emptyJson.analysis.warnings.map((w) => w.code)).toContain(
        "EMPTY_SOURCE_SET"
      );
    } finally {
      await srv.close();
    }
  });
});
