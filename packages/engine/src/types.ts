/**
 * Pure TypeScript type definitions for Code Archaeologist.
 *
 * IMPORTANT: This module must remain 100% types-only (zero runtime imports from
 * Node built-ins or engine modules) so frontend packages can import it safely.
 */

export type SourceLanguage = "ts" | "tsx" | "js" | "jsx";

export type FileRole = "source" | "test" | "example" | "config";

export type Confidence = "confirmed" | "possible";

export interface CodeEvidence {
  source: "code";
  file: string;
  startLine: number;
  endLine: number;
  snippet: string;
}

export interface GitEvidence {
  source: "git";
  file?: string;
  commits: string[];
  summary: string;
}

export interface MetricEvidence {
  source: "metric";
  file?: string;
  name: string;
  value: number;
  threshold: number;
}

export type Evidence = CodeEvidence | GitEvidence | MetricEvidence;

export type NonEmptyEvidence = [Evidence, ...Evidence[]];

export type FindingKind =
  | "circular-dependency"
  | "unused-export"
  | "high-complexity"
  | "hotspot"
  | "hidden-coupling";

export interface FindingRelation {
  fromFile: string;
  toFile: string;
  kind: "imports" | "calls" | "co-changes";
  fromSymbol?: string;
  toSymbol?: string;
}

export interface FindingHistorySummary {
  commits: number;
  authors: string[];
  lastChangedAt: string | null;
  churn: number;
}

export interface FindingImpactSummary {
  dependentFilesCount: number;
  samplePaths: string[][];
}

export interface Finding {
  id: string;
  kind: FindingKind;
  claim: string;
  confidence: Confidence;
  confidenceReason: string;
  evidence: NonEmptyEvidence;
  relations: FindingRelation[];
  history: FindingHistorySummary | null;
  impact: FindingImpactSummary | null;
}

export type ImportStyle =
  | "esm-static"
  | "esm-reexport"
  | "esm-dynamic"
  | "cjs-require";

export interface RawImportRecord {
  specifier: string | null;
  style: ImportStyle;
  importedNames: string[];
  isTypeOnly: boolean;
  isDynamicExpression: boolean;
  line: number;
  snippet: string;
}

export type ExportStyle =
  | "esm-named"
  | "esm-default"
  | "esm-reexport"
  | "esm-reexport-all"
  | "cjs-module-exports"
  | "cjs-named-export"
  | "cjs-reexport";

export interface RawExportRecord {
  name: string;
  style: ExportStyle;
  isTypeOnly: boolean;
  sourceSpecifier?: string;
  line: number;
  snippet: string;
}

export type SymbolKind = "function" | "class" | "method" | "variable";

export interface RawSymbolRecord {
  name: string;
  kind: SymbolKind;
  startLine: number;
  endLine: number;
  exported: boolean;
}

export interface RawCallRecord {
  calleeName: string;
  receiverName?: string;
  enclosingSymbol?: string;
  line: number;
  snippet: string;
}

export interface ParsedFile {
  path: string;
  folder: string;
  role: FileRole;
  language: SourceLanguage;
  lineCount: number;
  complexity: number;
  imports: RawImportRecord[];
  exports: RawExportRecord[];
  symbols: RawSymbolRecord[];
  calls: RawCallRecord[];
}

export interface ScannedFile {
  path: string;
  absolutePath: string;
  language: SourceLanguage;
  content: string;
  lineCount: number;
}

export interface AnalysisWarning {
  code: string;
  file?: string;
  message: string;
}

export interface ScanResult {
  repoPath: string;
  files: ScannedFile[];
  warnings: AnalysisWarning[];
}

export interface FileNode {
  id: string;
  path: string;
  folder: string;
  role: FileRole;
  language: SourceLanguage;
  lineCount: number;
  complexity: number;
  isEntryPoint: boolean;
  entryPointReason?: string;
  reachableFromPackageEntry: boolean;
}

export interface SymbolNode {
  id: string;
  file: string;
  name: string;
  kind: SymbolKind;
  startLine: number;
  endLine: number;
  exported: boolean;
  complexity: number;
}

export interface DependencyEdge {
  id: string;
  kind: "import" | "call";
  fromFile: string;
  toFile: string;
  fromSymbol?: string;
  toSymbol?: string;
  line: number;
  snippet: string;
  isTypeOnly: boolean;
  resolutionMethod?: "import" | "typechecker" | "static-binding";
}

export type CycleKind = "runtime" | "type-only";

export interface CycleRecord {
  sccId: string;
  sccFiles: string[];
  cycleKind: CycleKind;
  files: string[];
  roles: FileRole[];
  edgeEvidence: CodeEvidence[];
}

export interface FileExportRecord {
  file: string;
  name: string;
  style: ExportStyle;
  isTypeOnly: boolean;
  usedInDefiningFile: boolean;
  sourceSpecifier?: string;
  resolvedTargetFile?: string;
  line: number;
  snippet: string;
}

export interface ImportReferenceRecord {
  fromFile: string;
  toFile: string;
  importedNames: string[];
  isTypeOnly: boolean;
  isNamespaceLike: boolean;
  accessedProperties: string[];
  line: number;
}

export interface DependencyGraph {
  repoPath: string;
  files: FileNode[];
  symbols: SymbolNode[];
  edges: DependencyEdge[];
  exports: FileExportRecord[];
  importReferences: ImportReferenceRecord[];
  packageEntryPoints: string[];
  unresolvedImports: UnresolvedImport[];
  cycles: CycleRecord[];
  runtimeCycleCount: number;
  typeOnlyCycleCount: number;
  warnings: AnalysisWarning[];
  externalOrBuiltinCallsCount: number;
  dynamicOrUnresolvedCallsCount: number;
  unresolvedCallsCount: number;
  callResolutionNote: string;
  crossRoleImportEdges: number;
  crossRoleBreakdown: Record<string, number>;
}

export type UnresolvedImportReason =
  | "external-package"
  | "missing-file"
  | "unresolvable-dynamic";

export interface UnresolvedImport {
  fromFile: string;
  specifier: string;
  line: number;
  reason: UnresolvedImportReason;
}

export interface FileGitStats {
  file: string;
  commitCount: number;
  authors: string[];
  lastChangedAt: string | null;
  linesAdded: number;
  linesDeleted: number;
  churn: number;
  recentCommits: string[];
}

export interface CoChangePair {
  fileA: string;
  fileB: string;
  sharedCommits: number;
  totalCommitsA: number;
  totalCommitsB: number;
  jaccard: number;
  folderDistance: number;
  siblingPattern: boolean;
  sharedCommitHashes: string[];
}

export interface GitMineResult {
  gitAvailable: boolean;
  isShallow: boolean;
  mergePolicyNote: string;
  bulkCommitThreshold: number;
  skippedBulkCommitsCount: number;
  gitStats: Record<string, FileGitStats>;
  coChanges: CoChangePair[];
  warnings: AnalysisWarning[];
  elapsedMs: number;
}

export interface ImpactDependent {
  target: string;
  kind: "file" | "symbol";
  role: FileRole;
  distance: number;
  path: string[];
  edgeEvidence: CodeEvidence[];
}

export interface ImpactResult {
  root: string;
  rootKind: "file" | "symbol";
  dependents: ImpactDependent[];
  truncated: boolean;
  note?: string;
}

export interface SearchHitItem {
  id: string;
  kind: "finding" | "symbol" | "file" | "co-change";
  title: string;
  subtitle: string;
  confidence: Confidence;
  confidenceReason: string;
  score: number;
  evidence: Evidence[];
}

export interface CodebaseSearchResponse {
  query: string;
  hits: SearchHitItem[];
}

export interface AnalysisStats {
  totalFiles: number;
  totalSymbols: number;
  totalImportEdges: number;
  totalCallEdges: number;
  totalUnresolvedImports: number;
  externalOrBuiltinCallsCount: number;
  dynamicOrUnresolvedCallsCount: number;
  excludedPackageEntryExportsCount: number;
  runtimeCycleSccs: number;
  typeOnlyCycleSccs: number;
  totalFindings: number;
  findingsByKind: Record<FindingKind, number>;
  totalWarnings: number;
}

export interface AnalysisResult {
  schemaVersion: "1.0";
  repoName: string;
  repoPath: string;
  analyzedAt: string;
  gitAvailable: boolean;
  gitNote: string;
  callResolutionNote: string;
  stats: AnalysisStats;
  files: FileNode[];
  symbols: SymbolNode[];
  edges: DependencyEdge[];
  unresolvedImports: UnresolvedImport[];
  cycles: CycleRecord[];
  gitStats: Record<string, FileGitStats>;
  coChanges: CoChangePair[];
  findings: Finding[];
  warnings: AnalysisWarning[];
}
