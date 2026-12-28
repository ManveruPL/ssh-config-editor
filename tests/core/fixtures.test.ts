// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { parse as parseWithSshConfig } from "ssh-config";
import { describe, expect, test } from "vitest";

import {
  addOption,
  lineArguments,
  parseConfig,
  setOption,
  stringifyConfig,
} from "../../src/core/config";

const folder = path.join(import.meta.dirname, "../fixtures");
const fixtures = readdirSync(folder).map((name) => ({
  name,
  bytes: readFileSync(path.join(folder, name)),
}));

const read = (name: string) => fixtures.find((fixture) => fixture.name === name)?.bytes;

// Guards against Git or an editor changing line endings in the samples.
test("fixtures keep their special bytes", () => {
  expect(read("crlf.conf")?.includes("\r\n")).toBe(true);
  expect(read("bom.conf")?.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
});

describe.each(fixtures)("$name", ({ bytes }) => {
  const text = bytes.toString("utf8");

  test("comes back byte for byte", () => {
    const written = Buffer.from(stringifyConfig(parseConfig(text)), "utf8");
    expect(written.equals(bytes)).toBe(true);
  });

  test("changing any option touches only its line", () => {
    const document = parseConfig(text);
    for (const [index, line] of document.lines.entries()) {
      if (line.kind !== "directive") continue;
      const edited = setOption(document, line.id, "changed");
      const others = (lines: typeof document.lines) => lines.toSpliced(index, 1);
      expect(others(edited.lines)).toEqual(others(document.lines));
      expect(lineArguments(edited.lines[index]!)).toEqual(["changed"]);
    }
  });

  test("adding an option to a block only inserts one line", () => {
    const document = parseConfig(text);
    for (const block of document.blocks.filter((candidate) => candidate.header)) {
      const edited = addOption(document, block.id, { keyword: "Compression", value: "yes" });
      const index = edited.lines.findIndex((line) => !document.lines.some((l) => l.id === line.id));
      const kept = edited.lines.toSpliced(index, 1);
      expect(kept.map((line) => line.raw)).toEqual(document.lines.map((line) => line.raw));
    }
  });
});

// ssh-config throws on malformed lines and takes a byte order mark as part of the first keyword.
const comparable = fixtures.filter(({ name }) => !["malformed.conf", "bom.conf"].includes(name));

test.each(comparable)("$name has the options that ssh-config finds", ({ bytes }) => {
  const text = bytes.toString("utf8");
  type Entry = { param?: string; config?: Iterable<Entry> };
  const flatten = (entries: Iterable<Entry>): string[] =>
    [...entries].flatMap((entry) => [
      ...(entry.param ? [entry.param] : []),
      ...(entry.config ? flatten(entry.config) : []),
    ]);
  const ours = parseConfig(text).lines.flatMap((line) => line.keyword ?? []);
  expect(ours).toEqual(flatten(parseWithSshConfig(text) as Iterable<Entry>));
});
