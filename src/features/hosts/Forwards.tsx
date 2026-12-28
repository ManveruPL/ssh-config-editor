import { useState } from "react";

import { Button } from "../../components/Button";
import {
  addOption,
  type Block,
  type ConfigDocument,
  ConfigEditError,
  findForwards,
  type Forward,
  FORWARD_KEYWORDS,
  type ForwardKeyword,
  formatForward,
  removeOption,
  setOption,
} from "../../core/config";
import { useEditor } from "../../editor/store";
import { findBlock } from "./options";
import { TextField } from "./TextField";

const TYPES: Record<ForwardKeyword, { name: string; target: string }> = {
  LocalForward: { name: "Local", target: "Such as localhost:80" },
  RemoteForward: { name: "Remote", target: "Such as localhost:80" },
  DynamicForward: { name: "SOCKS proxy", target: "Anywhere" },
};

const INPUT =
  "min-w-0 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm placeholder:text-neutral-500 disabled:opacity-60 dark:border-neutral-600 dark:bg-neutral-800 dark:placeholder:text-neutral-400";

export function Forwards({ block }: { block: Block }) {
  const edit = useEditor((state) => state.edit);
  return (
    <section aria-label="Port forwarding" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Port forwarding</h3>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Local listens on this computer and connects from the server. Remote listens on the server
        and connects from here.
      </p>
      {findForwards(block).map((forward, index) => {
        const { line, keyword } = forward;
        const name = `${TYPES[keyword].name} forward ${index + 1}`;
        const field = (part: "listen" | "target") => ({
          label: `${name} ${part === "listen" ? "listens on" : "goes to"}`,
          hideLabel: true,
          fieldKey: `${line.id} ${part}`,
          read: (document: ConfigDocument) => find(document, block.id, line.id)?.[part] ?? "",
          write(document: ConfigDocument, text: string) {
            const current = find(document, block.id, line.id);
            if (!current) return document;
            const listen = part === "listen" ? text : current.listen;
            const target = part === "target" ? text : current.target;
            return setOption(document, line.id, formatForward(keyword, listen, target));
          },
        });
        return (
          <div key={line.id} className="flex items-start gap-2">
            <span className="w-28 shrink-0 py-1.5 text-sm">{TYPES[keyword].name}</span>
            <TextField {...field("listen")} />
            {keyword === "DynamicForward" ? (
              <span className="flex-1 py-1.5 text-sm text-neutral-600 dark:text-neutral-400">
                {TYPES[keyword].target}
              </span>
            ) : (
              <TextField
                {...field("target")}
                placeholder={keyword === "RemoteForward" ? "Anywhere, as a SOCKS proxy" : undefined}
              />
            )}
            <Button
              aria-label={`Remove ${name}`}
              onClick={() => edit((document) => removeOption(document, line.id))}
            >
              Remove
            </Button>
          </div>
        );
      })}
      <AddForward blockId={block.id} />
    </section>
  );
}

function find(document: ConfigDocument, blockId: string, lineId: string): Forward | undefined {
  const block = findBlock(document, blockId);
  return block && findForwards(block).find((forward) => forward.line.id === lineId);
}

function AddForward({ blockId }: { blockId: string }) {
  const edit = useEditor((state) => state.edit);
  const [keyword, setKeyword] = useState<ForwardKeyword>("LocalForward");
  const [listen, setListen] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  const hasTarget = keyword !== "DynamicForward";

  function submit() {
    try {
      const value = formatForward(keyword, listen, target);
      edit((document) => addOption(document, blockId, { keyword, value }));
    } catch (thrown) {
      if (!(thrown instanceof ConfigEditError)) throw thrown;
      setError(thrown.message);
      return;
    }
    setListen("");
    setTarget("");
    setError("");
  }

  return (
    <form
      className="flex flex-wrap items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <select
        aria-label="New forward type"
        value={keyword}
        onChange={(event) => {
          const chosen = FORWARD_KEYWORDS.find((name) => name === event.target.value);
          if (chosen) setKeyword(chosen);
        }}
        className={`w-28 shrink-0 ${INPUT}`}
      >
        {FORWARD_KEYWORDS.map((name) => (
          <option key={name} value={name}>
            {TYPES[name].name}
          </option>
        ))}
      </select>
      <input
        aria-label="New forward listens on"
        placeholder="Listen on, such as 8080"
        autoComplete="off"
        spellCheck={false}
        value={listen}
        onChange={(event) => setListen(event.target.value)}
        className={`flex-1 ${INPUT}`}
      />
      <input
        aria-label="New forward goes to"
        placeholder={TYPES[keyword].target}
        autoComplete="off"
        spellCheck={false}
        disabled={!hasTarget}
        value={hasTarget ? target : ""}
        onChange={(event) => setTarget(event.target.value)}
        className={`flex-1 ${INPUT}`}
      />
      <Button type="submit" disabled={!listen.trim()}>
        Add forward
      </Button>
      {error && (
        <p role="alert" className="w-full text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </form>
  );
}
