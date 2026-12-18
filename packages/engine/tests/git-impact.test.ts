import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  analyzeImpact,
  analyzeRepository,
  renderMarkdownReport,
  verifyAnalysisInvariants
} from "../src/index.js";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");
const FIXED_TIMESTAMP = "2026-01-01T00:00:00.000Z";
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("git miner, hotspots, hidden coupling, and change impact (Phase D)", () => {
  it("mines real git history with .mailmap, renames, merge exclusion, co-change pairs, hotspots, and invariants", () => {
    const repo = createTempDir("ca-git-");
    mkdirSync(join(repo, "src/auth"), { recursive: true });
    mkdirSync(join(repo, "src/billing"), { recursive: true });
    mkdirSync(join(repo, "tests"), { recursive: true });

    git(repo, ["init"]);
    git(repo, ["config", "user.name", "Alice Alt"]);
    git(repo, ["config", "user.email", "alice-alt@example.com"]);

    // .mailmap normalizes Alice Alt -> Alice Canonical
    writeFileSync(
      join(repo, ".mailmap"),
      "Alice Canonical <alice@example.com> Alice Alt <alice-alt@example.com>\n",
      "utf8"
    );
    writeFileSync(
      join(repo, "package.json"),
      JSON.stringify({ name: "git-fixture", main: "./src/index.ts" }),
      "utf8"
    );
    writeFileSync(
      join(repo, "src/index.ts"),
      'import { login } from "./auth/old-session";\nexport function main() { return login(); }\n',
      "utf8"
    );
    writeFileSync(
      join(repo, "src/auth/old-session.ts"),
      "export function login() { return 1; }\n",
      "utf8"
    );
    writeFileSync(
      join(repo, "src/billing/invoice.ts"),
      [
        "export function overExportedHelper(): number { return 7; }",
        "export function bill() { return overExportedHelper(); }"
      ].join("\n"),
      "utf8"
    );
    writeFileSync(
      join(repo, "tests/only-test.test.ts"),
      'import { testOnlyHelper } from "../src/billing/invoice";\nvoid testOnlyHelper;\n',
      "utf8"
    );

    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "initial commit"]);

    // Rename old-session.ts -> session.ts and update import in src/index.ts
    git(repo, ["mv", "src/auth/old-session.ts", "src/auth/session.ts"]);
    writeFileSync(
      join(repo, "src/index.ts"),
      'import { login } from "./auth/session";\nexport function main() { return login(); }\n',
      "utf8"
    );
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "rename session file"]);

    // 3 co-change commits touching both src/auth/session.ts and src/billing/invoice.ts
    // (no import edge between them, folderDistance = 2)
    for (let i = 1; i <= 3; i += 1) {
      writeFileSync(
        join(repo, "src/auth/session.ts"),
        [
          "export function login(x: number): number {",
          `  if (x === ${i}) return ${i};`,
          "  if (x > 10) return 10;",
          "  if (x > 20) return 20;",
          "  return 0;",
          "}"
        ].join("\n"),
        "utf8"
      );
      writeFileSync(
        join(repo, "src/billing/invoice.ts"),
        [
          "export function overExportedHelper(): number { return 7; }",
          "export function bill(n: number): number {",
          `  return n + ${i} + overExportedHelper();`,
          "}",
          "export function testOnlyHelper(): number {",
          "  return 42;",
          "}"
        ].join("\n"),
        "utf8"
      );
      git(repo, ["add", "src/auth/session.ts", "src/billing/invoice.ts"]);
      git(repo, ["commit", "-m", `co-change ${i}`]);
    }

    // Create a branch merge commit to verify --no-merges excludes merge commit double-counting
    const defaultBranch = git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]);
    git(repo, ["checkout", "-b", "feature-x"]);
    writeFileSync(
      join(repo, "src/billing/invoice.ts"),
      [
        "export function overExportedHelper(): number { return 7; }",
        "export function bill(n: number): number {",
        "  return n + 99 + overExportedHelper();",
        "}",
        "export function testOnlyHelper(): number {",
        "  return 42;",
        "}"
      ].join("\n"),
      "utf8"
    );
    git(repo, ["add", "src/billing/invoice.ts"]);
    git(repo, ["commit", "-m", "feature billing update"]);
    git(repo, ["checkout", defaultBranch]);
    git(repo, ["merge", "--no-ff", "feature-x", "-m", "merge feature-x"]);

    const analysis = analyzeRepository(repo, { analyzedAt: FIXED_TIMESTAMP });
    expect(analysis.gitAvailable).toBe(true);

    // Rename attribution: old-session.ts commit + rename + 3 co-change commits = 5 commits on src/auth/session.ts
    const sessionStats = analysis.gitStats["src/auth/session.ts"];
    expect(sessionStats).toBeDefined();
    expect(sessionStats!.commitCount).toBe(5);
    // .mailmap normalization: Alice Alt -> Alice Canonical
    expect(sessionStats!.authors).toEqual(["Alice Canonical"]);

    // Hidden coupling finding between src/auth/session.ts and src/billing/invoice.ts
    const coupling = analysis.findings.filter((f) => f.kind === "hidden-coupling");
    expect(coupling).toHaveLength(1);
    expect(coupling[0]!.confidence).toBe("confirmed");
    expect(coupling[0]!.claim).toContain("src/auth/session.ts");
    expect(coupling[0]!.claim).toContain("src/billing/invoice.ts");

    // Top 10% hotspot: ceil(3 * 0.10) = 1 -> src/auth/session.ts (highest complexity * churn)
    const hotspots = analysis.findings.filter((f) => f.kind === "hotspot");
    expect(hotspots).toHaveLength(1);
    expect(hotspots[0]!.id).toBe("hotspot:src/auth/session.ts");
    expect(hotspots[0]!.confidence).toBe("confirmed");
    expect(hotspots[0]!.claim).toContain("most complex function: login, lines 1-6");

    // Test-only referenced export explicit sub-case + over-exported sub-case
    const testOnlyUnused = analysis.findings.find(
      (f) => f.id.includes("testOnlyHelper")
    );
    expect(testOnlyUnused).toBeDefined();
    expect(testOnlyUnused!.confidence).toBe("possible");
    expect(testOnlyUnused!.claim).toContain("referenced only by test/example files");

    const overExportedUnused = analysis.findings.find(
      (f) => f.id.includes("overExportedHelper")
    );
    expect(overExportedUnused).toBeDefined();
    expect(overExportedUnused!.confidence).toBe("possible");
    expect(overExportedUnused!.claim).toContain("only used inside its own file (over-exported)");

    // Full invariants including git commit hash verification
    const inv = verifyAnalysisInvariants(analysis, repo);
    expect(inv.valid).toBe(true);
    expect(inv.errors).toEqual([]);
    expect(inv.checkedGitCommits).toBeGreaterThan(0);

    // Markdown report renders findings and evidence citations cleanly
    const md = renderMarkdownReport(analysis);
    expect(md).toContain("Hotspots (Churn × Complexity)");
    expect(md).toContain("src/auth/session.ts");
  });

  it("handles missing .git gracefully without crashing", () => {
    const noGitDir = resolve(REPO_ROOT, "fixtures/ts-paths-and-barrels");
    // Ensure it behaves gracefully even if no .git sits directly inside the fixture
    // (copy into a temp folder outside the parent git repo!)
    const isolated = createTempDir("ca-nogit-");
    writeFileSync(join(isolated, "index.ts"), "export const x = 1;\n", "utf8");

    const analysis = analyzeRepository(isolated, { analyzedAt: FIXED_TIMESTAMP });
    expect(analysis.gitAvailable).toBe(false);
    expect(analysis.warnings).toContainEqual(
      expect.objectContaining({ code: "GIT_UNAVAILABLE" })
    );
    expect(analysis.gitStats).toEqual({});
    expect(analysis.coChanges).toEqual([]);
    void noGitDir;
  });

  it("computes cycle-safe file and symbol impact paths with role tags and truncation", () => {
    const fixturePath = resolve(REPO_ROOT, "fixtures/ts-paths-and-barrels");
    const analysis = analyzeRepository(fixturePath, {
      analyzedAt: FIXED_TIMESTAMP,
      skipGit: true
    });

    const fileImpact = analyzeImpact(analysis, "src/core/math/ops.ts", {
      mode: "file"
    });
    expect(fileImpact.rootKind).toBe("file");
    expect(fileImpact.dependents.map((d) => ({ target: d.target, role: d.role, distance: d.distance }))).toEqual([
      { target: "src/core/math/index.ts", role: "source", distance: 1 },
      { target: "examples/demo.ts", role: "example", distance: 2 },
      { target: "src/index.ts", role: "source", distance: 2 },
      { target: "tests/math.test.ts", role: "test", distance: 3 }
    ]);
    expect(fileImpact.truncated).toBe(false);

    // Truncation flag when maxResults < dependents
    const truncatedImpact = analyzeImpact(analysis, "src/core/math/ops.ts", {
      mode: "file",
      maxResults: 2
    });
    expect(truncatedImpact.truncated).toBe(true);
    expect(truncatedImpact.dependents).toHaveLength(2);

    // Symbol-level impact via call edges
    const symImpact = analyzeImpact(analysis, "src/core/math/ops.ts#multiply", {
      mode: "symbol"
    });
    expect(symImpact.rootKind).toBe("symbol");
    expect(symImpact.dependents).toEqual([
      expect.objectContaining({
        target: "examples/demo.ts#demoValue",
        kind: "symbol",
        role: "example",
        distance: 1
      })
    ]);

    // Cycle-safe file impact on cyclic fixture
    const cyclicAnalysis = analyzeRepository(
      resolve(REPO_ROOT, "fixtures/cycles-and-exports"),
      { analyzedAt: FIXED_TIMESTAMP, skipGit: true }
    );
    const cyclicImpact = analyzeImpact(cyclicAnalysis, "src/rt-a.ts", {
      mode: "file"
    });
    expect(cyclicImpact.dependents.map((d) => d.target)).toEqual(["src/rt-b.ts"]);
  });

  it("normalizes authors sharing email or accent/case-folded name even without .mailmap", () => {
    const repo = createTempDir("ca-author-norm-");
    git(repo, ["init"]);

    writeFileSync(join(repo, "app.ts"), "export const v = 1;\n", "utf8");
    git(repo, ["config", "user.name", "TJ Holowaychuk"]);
    git(repo, ["config", "user.email", "tj@example.com"]);
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "c1"]);

    writeFileSync(join(repo, "app.ts"), "export const v = 2;\n", "utf8");
    git(repo, ["config", "user.name", "visionmedia"]);
    git(repo, ["config", "user.email", "tj@example.com"]);
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "c2"]);

    writeFileSync(join(repo, "app.ts"), "export const v = 3;\n", "utf8");
    git(repo, ["config", "user.name", "Ulises Gascón"]);
    git(repo, ["config", "user.email", "ulises@example.com"]);
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "c3"]);

    writeFileSync(join(repo, "app.ts"), "export const v = 4;\n", "utf8");
    git(repo, ["config", "user.name", "Ulises Gascon"]);
    git(repo, ["config", "user.email", "ulises+gh@example.com"]);
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "c4"]);

    const analysis = analyzeRepository(repo, { analyzedAt: FIXED_TIMESTAMP });
    expect(analysis.gitStats["app.ts"]?.commitCount).toBe(4);
    expect(analysis.gitStats["app.ts"]?.authors).toHaveLength(2);
  });
});
