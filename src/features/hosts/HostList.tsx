import { type Ref, useState } from "react";

import { Button } from "../../components/Button";
import {
  type Block,
  GLOBAL_BLOCK_ID,
  isCatchAll,
  lineValue,
  type Warning,
} from "../../core/config";
import { type EditorFile, fileName, useEditor } from "../../editor/store";
import { type MainKeyword, readOption } from "./options";

type Props = {
  /** The block in the selected file. */
  selectedId: string;
  /** By file id. */
  warnings: ReadonlyMap<string, Warning[]>;
  onAddHost: () => void;
  onAddMatch: () => void;
  searchRef: Ref<HTMLInputElement>;
  canEdit: boolean;
};

export function HostList({
  selectedId,
  warnings,
  onAddHost,
  onAddMatch,
  searchRef,
  canEdit,
}: Props) {
  const files = useEditor((state) => state.files);
  const activeId = useEditor((state) => state.selected.fileId);
  const [query, setQuery] = useState("");

  const groups = files.map((file, index) => ({ file, items: listItems(file, index > 0, query) }));
  const active = files.find((file) => file.fileId === activeId);
  const isEmpty = groups.every(({ items }) => items.length === 0);

  function addWith(action: () => void) {
    setQuery("");
    action();
  }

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
        <Button disabled={!canEdit} onClick={() => addWith(onAddHost)}>
          Add host
        </Button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {groups
          .filter(({ items }) => items.length > 0)
          .map(({ file, items }) => (
            <section key={file.fileId} aria-label={file.path}>
              {files.length > 1 && (
                <h2
                  title={file.path}
                  className="truncate px-3 pt-3 pb-1 text-xs font-semibold text-neutral-600 dark:text-neutral-400"
                >
                  {fileName(file)}
                </h2>
              )}
              <ul>
                {items.map((item) => (
                  <ListItem
                    key={item.block.id}
                    {...item}
                    fileId={file.fileId}
                    isSelected={file.fileId === activeId && item.block.id === selectedId}
                    hasWarning={(warnings.get(file.fileId) ?? []).some(
                      (warning) => warning.blockId === item.block.id,
                    )}
                  />
                ))}
              </ul>
            </section>
          ))}
        {isEmpty && (
          <p className="px-3 text-sm text-neutral-600 dark:text-neutral-400">
            No host matches “{query}”.
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-neutral-200 p-3 dark:border-neutral-700">
        <Button disabled={!canEdit} onClick={() => addWith(onAddMatch)}>
          Add Match rule
        </Button>
        {active && files.length > 1 && (
          <span className="min-w-0 truncate text-xs text-neutral-600 dark:text-neutral-400">
            Adds to {fileName(active)}
          </span>
        )}
      </div>
    </nav>
  );
}

type Item = { block: Block; title: string; address: string };

function listItems({ document }: EditorFile, isIncluded: boolean, query: string): Item[] {
  const option = (block: Block, keyword: MainKeyword) => readOption(document, block.id, keyword);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return document.blocks
    .map((block) => {
      const user = option(block, "User");
      const host = option(block, "HostName");
      const port = option(block, "Port");
      const address = `${user && host ? `${user}@` : user}${host}${host && port ? `:${port}` : ""}`;
      return { block, title: blockTitle(block), address };
    })
    .filter(({ block, title, address }) => {
      if (words.length > 0) {
        const text = `${title} ${address}`.toLowerCase();
        return block.kind !== "global" && words.every((word) => text.includes(word));
      }
      // Files with one host each are common, and an empty entry for each would be in the way.
      const isEmpty = !block.body.some((line) => line.keyword);
      return !(isIncluded && block.kind === "global" && isEmpty && document.blocks.length > 1);
    });
}

type ListItemProps = Item & { fileId: string; isSelected: boolean; hasWarning: boolean };

function ListItem({ block, title, address, fileId, isSelected, hasWarning }: ListItemProps) {
  const select = useEditor((state) => state.select);
  return (
    <li>
      <button
        type="button"
        aria-current={isSelected ? "true" : undefined}
        onClick={() => select(fileId, block.id)}
        className="w-full rounded-md px-3 py-2 text-left hover:bg-neutral-200/60 aria-[current]:bg-teal-100 dark:hover:bg-neutral-800 dark:aria-[current]:bg-teal-900"
      >
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{title}</span>
          <BlockLabel block={block} />
          {hasWarning && (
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
