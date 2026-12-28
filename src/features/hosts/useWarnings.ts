import { useMemo } from "react";

import { findWarnings, parseConfig, sameKeyword, type Warning } from "../../core/config";
import { type EditorFile, useEditor } from "../../editor/store";
import type { SkippedInclude } from "../../lib/tauri";
import { useMissingKeyFiles } from "./useMissingKeyFiles";

const REASONS: Record<SkippedInclude["reason"], string> = {
  unclear: "This app cannot tell which files this means, so their hosts are not shown",
  unreadable: "A file could not be read, so its hosts are not shown",
  loop: "This includes a file that leads back here, which ssh can reject",
  tooDeep: "ssh does not follow this many nested files",
};

/** The warnings of every file, by file id. */
export function useWarnings(): ReadonlyMap<string, Warning[]> {
  const files = useEditor((state) => state.files);
  const skipped = useEditor((state) => state.skipped);
  const missingKeys = useMissingKeyFiles(files);

  const own = useMemo(() => {
    // A new Include is only followed after saving, so until then some hosts may be unknown.
    const complete = skipped.length === 0 && files.every(hasSavedIncludes);
    return files.map((file) => {
      const others = files.filter((other) => other !== file).map((other) => other.document);
      return { file, warnings: findWarnings(file.document, { others, complete }) };
    });
  }, [files, skipped]);

  return useMemo(
    () =>
      new Map(
        own.map(({ file, warnings }) => [
          file.fileId,
          [...warnings, ...includeWarnings(file, skipped), ...missingKeys(file.fileId)],
        ]),
      ),
    [own, skipped, missingKeys],
  );
}

function includeWarnings(file: EditorFile, skipped: readonly SkippedInclude[]): Warning[] {
  return file.document.blocks.flatMap((block) =>
    block.body.flatMap((line) =>
      skipped
        .filter((entry) => entry.fileId === file.fileId && entry.line === line.raw.trim())
        .map((entry) => ({
          blockId: block.id,
          lineId: line.id,
          message: `${REASONS[entry.reason]}: ${entry.line}`,
        })),
    ),
  );
}

function hasSavedIncludes(file: EditorFile): boolean {
  return includeText(file.document) === includeText(parseConfig(file.savedText));
}

function includeText(document: EditorFile["document"]): string {
  const lines = document.lines.filter((line) => sameKeyword(line.keyword, "include"));
  return lines.map((line) => line.raw).join("\n");
}
