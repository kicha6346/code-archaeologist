import { useEffect, useRef, useState, type ComponentType } from "react";
import type * as MonacoNS from "monaco-editor";
import type { EditorProps, OnMount } from "@monaco-editor/react";

interface MonacoCodeViewerProps {
  filePath: string;
  content: string;
  highlightStart?: number | null;
  highlightEnd?: number | null;
}

function getMonacoLanguage(filePath: string): string {
  if (filePath.endsWith(".ts") || filePath.endsWith(".tsx")) {
    return "typescript";
  }
  return "javascript";
}

interface LoadedMonaco {
  Editor: ComponentType<EditorProps>;
  monaco: typeof MonacoNS;
}

let cachedMonacoPromise: Promise<LoadedMonaco> | null = null;

function loadMonacoClient(): Promise<LoadedMonaco> {
  if (!cachedMonacoPromise) {
    cachedMonacoPromise = Promise.all([
      import("monaco-editor"),
      import("@monaco-editor/react")
    ]).then(([monaco, reactMonaco]) => {
      (
        window as unknown as {
          MonacoEnvironment?: { getWorker: (_: unknown, label: string) => Worker };
        }
      ).MonacoEnvironment = {
        getWorker(_moduleId: unknown, label: string): Worker {
          if (
            label === "typescript" ||
            label === "javascript" ||
            label === "ts" ||
            label === "js"
          ) {
            return new Worker(
              new URL("monaco-editor/language/typescript/ts.worker.js", import.meta.url),
              { type: "module" }
            );
          }
          return new Worker(
            new URL("monaco-editor/editor/editor.worker.js", import.meta.url),
            { type: "module" }
          );
        }
      };
      reactMonaco.loader.config({ monaco });
      return { Editor: reactMonaco.default, monaco };
    });
  }
  return cachedMonacoPromise;
}

export function MonacoCodeViewer({
  filePath,
  content,
  highlightStart,
  highlightEnd
}: MonacoCodeViewerProps) {
  const isJsdom =
    typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);

  const [loaded, setLoaded] = useState<LoadedMonaco | null>(null);
  const editorRef = useRef<MonacoNS.editor.IStandaloneCodeEditor | null>(null);
  const decorationsRef =
    useRef<MonacoNS.editor.IEditorDecorationsCollection | null>(null);

  useEffect(() => {
    if (isJsdom) {
      return;
    }
    let cancelled = false;
    void loadMonacoClient().then((mod) => {
      if (!cancelled) {
        setLoaded(mod);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isJsdom]);

  const applyHighlight = () => {
    const editor = editorRef.current;
    if (!editor || !loaded) {
      return;
    }
    if (decorationsRef.current) {
      decorationsRef.current.clear();
    }
    if (highlightStart && highlightStart >= 1) {
      const end = Math.max(highlightStart, highlightEnd ?? highlightStart);
      decorationsRef.current = editor.createDecorationsCollection([
        {
          range: new loaded.monaco.Range(highlightStart, 1, end, 1),
          options: {
            isWholeLine: true,
            className: "ca-evidence-highlight",
            linesDecorationsClassName: "ca-evidence-glyph"
          }
        }
      ]);
      editor.revealLineInCenter(highlightStart);
    }
  };

  useEffect(() => {
    applyHighlight();
  }, [filePath, content, highlightStart, highlightEnd, loaded]);

  const handleMount: OnMount = (editor) => {
    editorRef.current = editor;
    applyHighlight();
  };

  if (isJsdom || !loaded) {
    const lines = content.split(/\r?\n/);
    return (
      <div
        data-testid="code-viewer-fallback"
        className="h-full overflow-auto rounded border border-slate-800 bg-slate-950 p-3 font-mono text-[13px]"
      >
        {lines.map((line, idx) => {
          const lineNo = idx + 1;
          const highlighted =
            Boolean(highlightStart) &&
            lineNo >= (highlightStart ?? 0) &&
            lineNo <= (highlightEnd ?? highlightStart ?? 0);
          return (
            <div
              key={lineNo}
              className={`flex gap-3 px-2 py-0.5 ${
                highlighted ? "bg-sky-500/20 border-l-2 border-sky-400" : ""
              }`}
            >
              <span className="w-8 shrink-0 select-none text-right text-slate-500">
                {lineNo}
              </span>
              <span className="whitespace-pre text-slate-200">{line}</span>
            </div>
          );
        })}
      </div>
    );
  }

  const EditorComponent = loaded.Editor;
  return (
    <div className="h-full w-full overflow-hidden rounded border border-slate-800">
      <EditorComponent
        height="100%"
        theme="vs-dark"
        path={filePath}
        language={getMonacoLanguage(filePath)}
        value={content}
        onMount={handleMount}
        options={{
          readOnly: true,
          minimap: { enabled: false },
          fontSize: 13,
          scrollBeyondLastLine: false,
          lineNumbers: "on",
          renderLineHighlight: "gutter"
        }}
      />
    </div>
  );
}
