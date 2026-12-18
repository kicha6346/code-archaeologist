#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const TARGETS = [
  {
    name: "express",
    role: "primary",
    url: "https://github.com/expressjs/express.git",
  },
  {
    name: "hono",
    role: "secondary",
    url: "https://github.com/honojs/hono.git",
  },
];

const targetRoot = resolve(process.cwd(), "demo-targets");
mkdirSync(targetRoot, { recursive: true });

for (const target of TARGETS) {
  const dest = join(targetRoot, target.name);
  if (existsSync(dest)) {
    console.log(`[skip] ${target.name} (${target.role}) already exists at ${dest}`);
    continue;
  }

  console.log(`[clone] ${target.name} (${target.role}) -> ${dest} (full history)`);
  execFileSync("git", ["clone", target.url, dest], { stdio: "inherit" });
}

console.log("Done. Demo targets are ready in demo-targets/.");
