import { expect, test } from "vitest";

import { lineValue, parseConfig, stringifyConfig } from "../../core/config";
import { copyPatterns, otherLines, readOption, unusedAlias, writeOption } from "./options";

test("lists repeats that ssh ignores with the other options", () => {
  const block = parseConfig(
    "Host a\n  User u\n  User v\n  IdentityFile x\n  IdentityFile y\n  Tag t\n",
  ).blocks[1]!;
  expect(otherLines(block).map(lineValue)).toEqual(["v", "t"]);
});

test("shows values without quotes and adds them when needed", () => {
  const document = parseConfig('Host a\n  IdentityFile "my key"\n');
  const { id } = document.blocks[1]!;
  expect(readOption(document, id, "IdentityFile")).toBe("my key");
  const edited = writeOption(document, id, "IdentityFile", "other key#1", 0);
  expect(stringifyConfig(edited)).toBe('Host a\n  IdentityFile "other key#1"\n');
  expect(writeOption(document, id, "User", " ")).toBe(document);
});

test("finds free names", () => {
  const document = parseConfig("Host a a-copy\nHost *\nMatch all\n");
  const [, host, all, match] = document.blocks;
  expect(unusedAlias(document, "a-copy")).toBe("a-copy-2");
  expect(copyPatterns(document, host!)).toEqual(["a-copy-2"]);
  expect(copyPatterns(document, all!)).toEqual(["new-host"]);
  expect(copyPatterns(document, match!)).toBeUndefined();
});
