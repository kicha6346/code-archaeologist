#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const DEMO_TARGETS = [
  {
    name: "express",
    role: "primary",
    url: "https://github.com/expressjs/express.git",
    commit: "43fca52d28a422c8be48fd489cbd4f2d6152bab6"
  },
  {
    name: "hono",
    role: "secondary",
    url: "https://github.com/honojs/hono.git",
    commit: "aa9467bcdbb4fc82e2b94c12d6d7cf2692c432d6"
  }
];

function getHeadCommit(repoDir) {
  return execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], {
    encoding: "utf8"
  }).trim();
}

const targetRoot = resolve(process.cwd(), "demo-targets");
mkdirSync(targetRoot, { recursive: true });

for (const target of DEMO_TARGETS) {
  const dest = join(targetRoot, target.name);
  if (!existsSync(dest)) {
    console.log(
      `[clone] ${target.name} (${target.role}) -> ${dest} (full history)`
    );
    execFileSync("git", ["clone", target.url, dest], { stdio: "inherit" });
  } else {
    console.log(`[exists] ${target.name} (${target.role}) at ${dest}`);
  }

  const current = getHeadCommit(dest);
  if (current !== target.commit) {
    console.log(`[checkout] ${target.name} -> pinned commit ${target.commit}`);
    execFileSync("git", ["-C", dest, "checkout", "--detach", target.commit], {
      stdio: "inherit"
    });
  } else {
    console.log(`[pinned] ${target.name} already at ${target.commit}`);
  }
}

console.log("Done. Pinned demo targets are ready in demo-targets/.");
