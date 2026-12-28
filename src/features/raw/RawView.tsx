import { defaultKeymap } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { Annotation, EditorState } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef } from "react";

import { Notice } from "../../components/Notice";
import {
  type ConfigDocument,
  replaceEditorText,
  toEditorText,
  type Warning,
} from "../../core/config";
import { activeFile, useEditor } from "../../editor/store";

/** A pause in typing this long starts a new undo step. */
const UNDO_PAUSE = 1000;

/** Marks updates that come from the document, so that they are not sent back to it. */
const fromDocument = Annotation.define<boolean>();

const language = StreamLanguage.define<{ inValue: boolean }>({
  startState: () => ({ inValue: false }),
  token(stream, state) {
    if (stream.sol()) state.inValue = false;
    if (stream.eatSpace()) return null;
    if (state.inValue) {
      stream.skipToEnd();
      return null;
    }
    if (stream.peek() === "#") {
      stream.skipToEnd();
      return "comment";
    }
    state.inValue = true;
    const word = /^[^\s=]+/.exec(stream.string.slice(stream.pos))?.[0] ?? "=";
    stream.pos += word.length;
    return /^(host|match)$/i.test(word) ? "heading" : "keyword";
  },
});

const colors = HighlightStyle.define([
  { tag: tags.comment, color: "light-dark(#57606a, #9ca3af)" },
  { tag: tags.keyword, color: "light-dark(#0f766e, #5eead4)" },
  { tag: tags.heading, color: "light-dark(#9a3412, #fdba74)", fontWeight: "600" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13px" },
  "&.cm-focused": { outline: "none" },
  ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "inherit", opacity: 0.6 },
  ".cm-activeLine": { backgroundColor: "light-dark(#0000000a, #ffffff0d)" },
  ".cm-panels": { backgroundColor: "light-dark(#f5f5f5, #262626)", color: "inherit" },
  ".cm-panels .cm-textfield, .cm-panels .cm-button": {
    backgroundColor: "light-dark(#ffffff, #404040)",
    backgroundImage: "none",
    border: "1px solid light-dark(#a3a3a3, #737373)",
    borderRadius: "4px",
    color: "inherit",
    fontSize: "12px",
  },
  ".cm-cursor": { borderLeftColor: "currentColor" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
    { backgroundColor: "light-dark(#99f6e4, #115e59)" },
});

type Props = { warnings: Warning[]; canEdit: boolean };

/** Edits the same document as the form, with the same undo history. */
export function RawView({ warnings, canEdit }: Props) {
  const document = useEditor((state) => activeFile(state).document);
  const selectedId = useEditor((state) => state.selected.blockId);
  const container = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);

  useEffect(() => {
    if (!container.current) return undefined;
    const editor = createEditor(container.current, canEdit);
    view.current = editor;
    return () => {
      editor.destroy();
      useEditor.getState().stopTyping();
    };
  }, [canEdit]);

  // Undo, a reload and similar change the document from outside this editor.
  useEffect(() => {
    if (view.current) showText(view.current, toEditorText(document));
  }, [document]);

  useEffect(() => {
    const { blocks, lines } = activeFile(useEditor.getState()).document;
    const block = blocks.find((candidate) => candidate.id === selectedId);
    if (!block || !view.current) return;
    scrollToLine(view.current, block.header ? lines.indexOf(block.header) + 1 : 1);
  }, [selectedId]);

  return (
    <div className="flex h-full flex-col gap-3">
      <div
        ref={container}
        className="min-h-0 flex-1 overflow-hidden rounded-md border border-neutral-300 focus-within:border-teal-600 dark:border-neutral-600"
      />
      {warnings.length > 0 && (
        <Notice look="warning">
          <ul className="max-h-28 overflow-y-auto">
            {warnings.map((warning) => (
              <li key={`${warning.lineId} ${warning.message}`}>
                {lineLabel(document, warning)}
                {warning.message}
              </li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  );
}

function lineLabel(document: ConfigDocument, warning: Warning): string {
  const index = document.lines.findIndex((line) => line.id === warning.lineId);
  return index === -1 ? "" : `Line ${index + 1}: `;
}

function createEditor(parent: HTMLElement, canEdit: boolean): EditorView {
  let step = 0;
  let lastChange = 0;
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: toEditorText(activeFile(useEditor.getState()).document),
      extensions: [
        // Without this, a stray carriage return inside a line would count as a line break.
        EditorState.lineSeparator.of("\n"),
        EditorState.readOnly.of(!canEdit),
        EditorView.contentAttributes.of({ "aria-label": "Config text", spellcheck: "false" }),
        lineNumbers(),
        drawSelection(),
        highlightActiveLine(),
        search({ top: true }),
        keymap.of([...searchKeymap, ...defaultKeymap]),
        language,
        syntaxHighlighting(colors),
        theme,
        EditorView.updateListener.of((update) => {
          const own = update.transactions.some((change) => change.annotation(fromDocument));
          if (!update.docChanged || own) return;
          const now = Date.now();
          if (now - lastChange > UNDO_PAUSE) step++;
          lastChange = now;
          const text = update.state.sliceDoc();
          const { edit } = useEditor.getState();
          edit((document) => replaceEditorText(document, text), `text ${step}`);
        }),
      ],
    }),
  });
}

/** Changes only the part that differs, which keeps the cursor and scroll position. */
function showText(view: EditorView, text: string) {
  const shown = view.state.sliceDoc();
  if (shown === text) return;
  const shortest = Math.min(shown.length, text.length);
  let start = 0;
  while (start < shortest && shown[start] === text[start]) start++;
  let end = 0;
  while (end < shortest - start && shown.at(-1 - end) === text.at(-1 - end)) end++;
  view.dispatch({
    changes: {
      from: start,
      to: shown.length - end,
      insert: view.state.toText(text.slice(start, text.length - end)),
    },
    annotations: fromDocument.of(true),
  });
}

function scrollToLine(view: EditorView, number: number) {
  const { from } = view.state.doc.line(Math.min(number, view.state.doc.lines));
  view.dispatch({
    selection: { anchor: from },
    effects: EditorView.scrollIntoView(from, { y: "start", yMargin: 24 }),
  });
}
