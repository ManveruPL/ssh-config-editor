import { unifiedMergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "react";

const theme = EditorView.theme({
  "&": { fontSize: "13px" },
  "&.cm-focused": { outline: "none" },
  ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "inherit", opacity: 0.6 },
  "&.cm-merge-b .cm-changedLine, .cm-insertedLine": {
    backgroundColor: "light-dark(#dcfce7, #14402a)",
  },
  "&.cm-merge-b .cm-changedText": { background: "light-dark(#a7e8bd, #1f6b41)" },
  ".cm-deletedChunk": { backgroundColor: "light-dark(#fee2e2, #4a1d1d)" },
  ".cm-deletedChunk .cm-deletedText": { background: "light-dark(#fbb4b4, #7f2d2d)" },
  ".cm-collapsedLines": {
    color: "inherit",
    background: "light-dark(#f5f5f5, #262626)",
  },
});

/** Shows what changes between two texts, with long unchanged parts folded away. */
export function DiffView({ before, after }: { before: string; after: string }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!container.current) return undefined;
    const view = new EditorView({
      parent: container.current,
      state: EditorState.create({
        doc: after,
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.contentAttributes.of({ "aria-label": "Changes", tabindex: "0" }),
          EditorView.lineWrapping,
          lineNumbers(),
          theme,
          unifiedMergeView({
            original: before,
            mergeControls: false,
            collapseUnchanged: { margin: 3, minSize: 4 },
          }),
        ],
      }),
    });
    return () => view.destroy();
  }, [before, after]);

  return (
    <div
      ref={container}
      className="max-h-[45vh] overflow-auto rounded-md border border-neutral-300 dark:border-neutral-600"
    />
  );
}
