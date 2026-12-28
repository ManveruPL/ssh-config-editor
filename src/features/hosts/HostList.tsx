import { type Ref, useState } from "react";

import { Button } from "../../components/Button";
import {
  type Block,
  GLOBAL_BLOCK_ID,
  isCatchAll,
  lineValue,
  type Warning,
} from "../../core/config";
import { useEditor } from "../../editor/store";
import { type MainKeyword, readOption } from "./options";

type Props = {
  selectedId: string;
  warnings: Warning[];
  onAdd: () => void;
  searchRef: Ref<HTMLInputElement>;
  canEdit: boolean;
};

export function HostList({ selectedId, warnings, onAdd, searchRef, canEdit }: Props) {
  const document = useEditor((state) => state.document);
  const select = useEditor((state) => state.select);
  const [query, setQuery] = useState("");

  const option = (block: Block, keyword: MainKeyword) => readOption(document, block.id, keyword);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const items = document.blocks
    .map((block) => {
      const user = option(block, "User");
      const host = option(block, "HostName");
      const port = option(block, "Port");
      const address = `${user && host ? `${user}@` : user}${host}${host && port ? `:${port}` : ""}`;
      return { block, title: blockTitle(block), address };
    })
    .filter(({ block, title, address }) => {
      const text = `${title} ${address}`.toLowerCase();
      return words.length === 0
        ? true
        : block.kind !== "global" && words.every((word) => text.includes(word));
    });

  return (
    <nav
      aria-label="Hosts"
      className="relative flex w-72 shrink-0 flex-col border-r border-neutral-200 bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950"
    >
      <div className="flex gap-2 p-3">
        <input
          ref={searchRef}
          type="search"
          aria-label="Search hosts"
          placeholder="Search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full min-w-0 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm placeholder:text-neutral-500 dark:border-neutral-600 dark:bg-neutral-800 dark:placeholder:text-neutral-400"
        />
        <Button
          disabled={!canEdit}
          onClick={() => {
            setQuery("");
            onAdd();
          }}
        >
          Add host
        </Button>
      </div>
      <ul className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {items.map(({ block, title, address }) => (
          <li key={block.id}>
            <button
              type="button"
              aria-current={block.id === selectedId ? "true" : undefined}
              onClick={() => select(block.id)}
              className="w-full rounded-md px-3 py-2 text-left hover:bg-neutral-200/60 aria-[current]:bg-teal-100 dark:hover:bg-neutral-800 dark:aria-[current]:bg-teal-900"
            >
              <span className="flex items-center gap-2">
                <span className="truncate text-sm font-medium">{title}</span>
                <BlockLabel block={block} />
                {warnings.some((warning) => warning.blockId === block.id) && (
                  <span
                    title="Has a warning"
                    className="ml-auto size-2 shrink-0 rounded-full bg-amber-500"
                  >
                    <span className="sr-only">Has a warning</span>
                  </span>
                )}
              </span>
              {address && (
                <span className="block truncate text-xs text-neutral-600 dark:text-neutral-400">
                  {address}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {items.length === 0 && (
        <p className="absolute mt-16 px-5 text-sm text-neutral-600 dark:text-neutral-400">
          No host matches “{query}”.
        </p>
      )}
    </nav>
  );
}

export function blockTitle(block: Block): string {
  if (block.id === GLOBAL_BLOCK_ID || !block.header) return "General options";
  return lineValue(block.header) || "(no name)";
}

function BlockLabel({ block }: { block: Block }) {
  const text = isCatchAll(block) ? "All hosts" : block.kind === "match" ? "Match" : undefined;
  if (!text) return null;
  return (
    <span className="shrink-0 rounded-full bg-neutral-200 px-2 py-0.5 text-xs dark:bg-neutral-700">
      {text}
    </span>
  );
}
