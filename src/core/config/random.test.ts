import * as fc from "fast-check";
import { expect, test } from "vitest";

import { type Block, type ConfigDocument, parseConfig, stringifyConfig } from "./document";
import {
  addBlock,
  addOption,
  deleteBlock,
  duplicateBlock,
  moveBlock,
  removeOption,
  replaceEditorText,
  replaceText,
  setOption,
  toEditorText,
} from "./edit";
import { quoteArgument, splitArguments } from "./syntax";

const lineText = fc.oneof(
  fc.constantFrom(
    "",
    "  ",
    "# note",
    "  # note",
    "Host a",
    "Host b c",
    "  Host d",
    "Host *",
    "Host",
    "Match all",
    'Match exec "x"',
    "User u",
    "  User u",
    "\tPort = 22 # why",
    "  Port",
    '  IdentityFile "a b"',
    '  IdentityFile "open',
    "  ProxyCommand x # y",
    "= z",
  ),
  fc.string({ maxLength: 12 }).filter((text) => !/[\r\n]/.test(text)),
);
const configText = fc
  .tuple(
    fc.array(fc.tuple(lineText, fc.constantFrom("\n", "\r\n")), { maxLength: 25 }),
    fc.option(lineText, { nil: "" }),
  )
  .map(([lines, last]) => lines.map((line) => line.join("")).join("") + last);

const shape = (document: ConfigDocument) =>
  document.blocks.map((block) => ({
    kind: block.kind,
    leading: block.leading.map((line) => line.raw),
    header: block.header?.raw,
    body: block.body.map((line) => line.raw),
  }));

const settings = (block: Block) =>
  [block.header, ...block.body].flatMap((line) =>
    line?.kind === "directive" || line?.kind === "invalid" ? line.raw : [],
  );

const settingsOf = (document: ConfigDocument, id: string) =>
  document.blocks.filter((block) => block.id === id).flatMap(settings);

const settingsWithout = (document: ConfigDocument, id: string) =>
  document.blocks.filter((block) => block.id !== id).map(settings);

test("any text comes back unchanged", async () => {
  await fc.assert(
    fc.property(fc.oneof(configText, fc.string({ unit: "binary", maxLength: 200 })), (text) => {
      expect(stringifyConfig(parseConfig(text))).toBe(text);
    }),
    { numRuns: 2000 },
  );
});

test("any argument survives quoting", async () => {
  const unit = fc.constantFrom("a", " ", "\t", '"', "'", "\\", "#", "=");
  await fc.assert(
    fc.property(fc.string({ unit, maxLength: 10 }), (arg) => {
      expect(splitArguments(quoteArgument(arg))).toMatchObject({ args: [arg], unbalanced: false });
    }),
    { numRuns: 5000 },
  );
});

test("replacing text gives the same result as opening it", async () => {
  await fc.assert(
    fc.property(configText, configText, (before, after) => {
      const document = replaceText(parseConfig(before), after);
      expect(stringifyConfig(document)).toBe(after);
      expect(shape(document)).toEqual(shape(parseConfig(after)));
      expect(new Set(document.lines.map((line) => line.id)).size).toBe(document.lines.length);
    }),
    { numRuns: 1000 },
  );
});

const at = <T>(items: readonly T[], n: number) => items[n % items.length];

/** Runs every edit that applies, and says which block each one was meant to change. */
function editEverything(document: ConfigDocument, first: number, second: number) {
  const option = { keyword: "Compression", value: "yes" };
  const edits = [{ edited: addOption(document, "global", option), blockId: "global" }];
  const sameSettings: [string[], string[]][] = [];

  const added = addBlock(document, ["new"], [option]);
  edits.push({ edited: added.document, blockId: added.blockId });

  const options = document.blocks.flatMap((block) =>
    block.body.filter((line) => line.kind === "directive").map((line) => ({ block, line })),
  );
  const chosen = at(options, first);
  if (chosen) {
    const { block, line } = chosen;
    edits.push({ edited: setOption(document, line.id, "x"), blockId: block.id });
    edits.push({ edited: removeOption(document, line.id), blockId: block.id });
  }

  const block = at(document.blocks.slice(1), first);
  const target = at(document.blocks.slice(1), second);
  if (block && target) {
    edits.push({ edited: addOption(document, block.id, option), blockId: block.id });
    edits.push({ edited: deleteBlock(document, block.id), blockId: block.id });
    const moved = moveBlock(document, block.id, target.id);
    edits.push({ edited: moved, blockId: block.id });
    sameSettings.push([settingsOf(moved, block.id), settings(block)]);
    const copy = duplicateBlock(document, block.id);
    edits.push({ edited: copy.document, blockId: copy.blockId });
    sameSettings.push([settingsOf(copy.document, copy.blockId), settings(block)]);
  }
  return { edits, sameSettings };
}

test("editing as text only changes what was typed", async () => {
  const anyText = fc.oneof(configText, fc.string({ unit: "binary", maxLength: 100 }));
  await fc.assert(
    fc.property(anyText, configText, (before, after) => {
      const document = parseConfig(before);
      const same = replaceEditorText(document, toEditorText(document));
      expect(stringifyConfig(same)).toBe(before);
      const typed = after.replaceAll("\r\n", "\n");
      const edited = replaceEditorText(document, typed);
      expect(toEditorText(edited)).toBe(typed);
      expect(shape(edited)).toEqual(shape(parseConfig(typed)));
    }),
    { numRuns: 1000 },
  );
});

test("edits leave the options of every other block alone", async () => {
  await fc.assert(
    fc.property(configText, fc.nat(), fc.nat(), (text, first, second) => {
      const document = parseConfig(text);
      const { edits, sameSettings } = editEverything(document, first, second);
      for (const { edited, blockId } of edits) {
        expect(settingsWithout(edited, blockId)).toEqual(settingsWithout(document, blockId));
        // What the app shows must be what the next program to open the file will read.
        expect(shape(parseConfig(stringifyConfig(edited)))).toEqual(shape(edited));
      }
      for (const [actual, expected] of sameSettings) expect(actual).toEqual(expected);
    }),
    { numRuns: 2000 },
  );
});
