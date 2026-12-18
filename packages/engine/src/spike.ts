import { resolve } from "node:path";
import { parseSourceFile } from "./parser.js";
import { scanRepository } from "./scanner.js";

const targetArg = process.argv[2] ?? "demo-targets/express";
const targetPath = resolve(process.cwd(), targetArg);

const start = performance.now();
const scan = scanRepository(targetPath);

let totalImports = 0;
let totalExports = 0;
let totalSymbols = 0;
let totalCalls = 0;
const warnings = [...scan.warnings];
const parsedFiles = [];

for (const file of scan.files) {
  const result = parseSourceFile(file);
  parsedFiles.push(result.parsed);
  warnings.push(...result.warnings);
  totalImports += result.parsed.imports.length;
  totalExports += result.parsed.exports.length;
  totalSymbols += result.parsed.symbols.length;
  totalCalls += result.parsed.calls.length;
}

const elapsedMs = Math.round(performance.now() - start);
const topComplex = [...parsedFiles]
  .sort((a, b) => b.complexity - a.complexity || (a.path < b.path ? -1 : 1))
  .slice(0, 5);

console.log(`=== Parser Spike: ${targetPath} ===`);
console.log(`Scanned source files : ${scan.files.length}`);
console.log(`Warnings             : ${warnings.length}`);
console.log(`Extracted imports    : ${totalImports}`);
console.log(`Extracted exports    : ${totalExports}`);
console.log(`Extracted symbols    : ${totalSymbols}`);
console.log(`Extracted calls      : ${totalCalls}`);
console.log(`Elapsed              : ${elapsedMs} ms`);
console.log("Top 5 files by branch complexity:");
for (const f of topComplex) {
  console.log(
    `  - ${f.path} (complexity=${f.complexity}, lines=${f.lineCount}, imports=${f.imports.length}, exports=${f.exports.length}, symbols=${f.symbols.length})`
  );
}
if (warnings.length > 0) {
  console.log("Warnings sample:");
  for (const w of warnings.slice(0, 10)) {
    console.log(`  [${w.code}] ${w.message}`);
  }
}
