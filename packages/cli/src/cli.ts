#!/usr/bin/env node
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  analyzeImpact,
  analyzeRepository,
  renderHtmlReport,
  renderMarkdownReport,
  type AnalysisResult
} from "@code-archaeologist/engine";

function writeTextFileEnsuringDir(filePath: string, content: string): void {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function printUsage(): void {
  console.log(
    [
      "Code Archaeologist CLI",
      "",
      "Usage:",
      "  code-archaeologist analyze <repoPath> [--out <analysis.json>] [--markdown <report.md>] [--html <report.html>] [--fixed-timestamp <iso>]",
      "  code-archaeologist impact <repoOrAnalysisJson> --target <fileOrSymbol> [--mode auto|file|symbol] [--json]",
      "  code-archaeologist report <analysisJsonPath> [--format markdown|html|json] [--out <file>]"
    ].join("\n")
  );
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) {
    return undefined;
  }
  return args[idx + 1];
}

function hasFlag(args: readonly string[], flag: string): boolean {
  return args.includes(flag);
}

function loadAnalysisFromArg(pathArg: string): AnalysisResult {
  const abs = resolve(pathArg);
  const stat = statSync(abs);
  if (stat.isDirectory()) {
    return analyzeRepository(abs);
  }
  return JSON.parse(readFileSync(abs, "utf8")) as AnalysisResult;
}

export function runCli(argv: readonly string[]): number {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h") {
    printUsage();
    return 0;
  }

  try {
    if (command === "analyze") {
      const targetArg = rest.find((a) => !a.startsWith("-"));
      if (!targetArg) {
        console.error("Error: 'analyze' requires <repoPath>.");
        return 1;
      }
      const outJson = getFlagValue(rest, "--out");
      const outMd = getFlagValue(rest, "--markdown");
      const outHtml = getFlagValue(rest, "--html");
      const fixedTs = getFlagValue(rest, "--fixed-timestamp");

      const analysis = analyzeRepository(
        targetArg,
        fixedTs ? { analyzedAt: fixedTs } : {}
      );

      if (outJson) {
        writeTextFileEnsuringDir(outJson, JSON.stringify(analysis, null, 2) + "\n");
        console.log(`Wrote JSON analysis to ${resolve(outJson)}`);
      }
      if (outMd) {
        writeTextFileEnsuringDir(outMd, renderMarkdownReport(analysis));
        console.log(`Wrote Markdown report to ${resolve(outMd)}`);
      }
      if (outHtml) {
        writeTextFileEnsuringDir(outHtml, renderHtmlReport(analysis));
        console.log(`Wrote HTML report to ${resolve(outHtml)}`);
      }
      if (!outJson && !outMd && !outHtml) {
        process.stdout.write(JSON.stringify(analysis, null, 2) + "\n");
      } else {
        console.log(
          `Summary: files=${analysis.stats.totalFiles}, findings=${analysis.stats.totalFindings}, warnings=${analysis.stats.totalWarnings}`
        );
      }
      return 0;
    }

    if (command === "impact") {
      const sourceArg = rest.find((a) => !a.startsWith("-"));
      const target = getFlagValue(rest, "--target");
      const modeRaw = getFlagValue(rest, "--mode") ?? "auto";
      const asJson = hasFlag(rest, "--json");

      if (!sourceArg || !target) {
        console.error(
          "Error: 'impact' requires <repoOrAnalysisJson> and --target <fileOrSymbol>."
        );
        return 1;
      }
      if (modeRaw !== "auto" && modeRaw !== "file" && modeRaw !== "symbol") {
        console.error(`Error: invalid --mode '${modeRaw}'. Expected auto|file|symbol.`);
        return 1;
      }

      const analysis = loadAnalysisFromArg(sourceArg);
      const impact = analyzeImpact(analysis, target, { mode: modeRaw });

      if (asJson) {
        process.stdout.write(JSON.stringify(impact, null, 2) + "\n");
        return 0;
      }

      console.log(
        `Impact for ${impact.root} (${impact.rootKind}) — ${impact.dependents.length} dependent(s)${
          impact.truncated ? " [TRUNCATED]" : ""
        }`
      );
      if (impact.note) {
        console.log(`Note: ${impact.note}`);
      }
      for (const dep of impact.dependents) {
        const lastEv = dep.edgeEvidence[dep.edgeEvidence.length - 1];
        const cite = lastEv ? ` (${lastEv.file}:${lastEv.startLine})` : "";
        console.log(
          `  [d=${dep.distance}] [${dep.role}] ${dep.target} :: ${dep.path.join(" -> ")}${cite}`
        );
      }
      return 0;
    }

    if (command === "report") {
      const jsonArg = rest.find((a) => !a.startsWith("-"));
      const format = getFlagValue(rest, "--format") ?? "markdown";
      const outFile = getFlagValue(rest, "--out");

      if (!jsonArg) {
        console.error("Error: 'report' requires <analysisJsonPath>.");
        return 1;
      }
      if (format !== "markdown" && format !== "html" && format !== "json") {
        console.error(`Error: unsupported --format '${format}'. Expected markdown|html|json.`);
        return 1;
      }

      const analysis = JSON.parse(readFileSync(resolve(jsonArg), "utf8")) as AnalysisResult;
      const rendered =
        format === "markdown"
          ? renderMarkdownReport(analysis)
          : format === "html"
            ? renderHtmlReport(analysis)
            : JSON.stringify(analysis, null, 2) + "\n";

      if (outFile) {
        writeTextFileEnsuringDir(outFile, rendered);
        console.log(`Wrote ${format} report to ${resolve(outFile)}`);
      } else {
        process.stdout.write(rendered);
      }
      return 0;
    }

    console.error(`Unknown command: ${command}`);
    printUsage();
    return 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

const invokedAsScript =
  process.argv[1] &&
  resolve(process.argv[1]).toLowerCase().endsWith("cli.js");
if (invokedAsScript) {
  process.exitCode = runCli(process.argv.slice(2));
}
