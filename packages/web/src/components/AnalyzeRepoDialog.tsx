interface AnalyzeRepoDialogProps {
  repoPathInput: string;
  analyzing: boolean;
  error: string | null;
  onChangePath: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

export function AnalyzeRepoDialog({
  repoPathInput,
  analyzing,
  error,
  onChangePath,
  onSubmit,
  onClose
}: AnalyzeRepoDialogProps) {
  return (
    <div className="mx-auto mt-2 max-w-[1800px] space-y-1.5 rounded border border-slate-800 bg-slate-950 p-2">
      <form onSubmit={onSubmit} className="flex items-center gap-2">
        <input
          type="text"
          aria-label="Local repository path"
          value={repoPathInput}
          onChange={(e) => onChangePath(e.target.value)}
          placeholder="Enter local repository folder path (e.g. demo-targets/express)..."
          className="flex-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[13px] text-slate-100 placeholder:text-slate-400"
        />
        <button
          type="submit"
          disabled={analyzing}
          className="rounded bg-sky-600 px-3 py-1 text-[13px] font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {analyzing ? "Analyzing..." : "Run Analysis"}
        </button>
        <button
          type="button"
          aria-label="Close analyze dialog"
          onClick={onClose}
          className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
        >
          Cancel
        </button>
      </form>
      {error && (
        <div
          role="alert"
          className="rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs text-rose-200"
        >
          {error}
        </div>
      )}
    </div>
  );
}
