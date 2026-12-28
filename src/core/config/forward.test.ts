import { expect, test } from "vitest";

import { parseConfig } from "./document";
import { findForwards, formatForward } from "./forward";

test("reads the forwardings of a block", () => {
  const text = `LocalForward 80 db:81
remoteforward=[::1]:80
DynamicForward "1080"
LocalForward 1 a:1 extra
DynamicForward 1 2
User u`;
  const found = findForwards(parseConfig(text).blocks[0]!);
  expect(found.map(({ keyword, listen, target }) => [keyword, listen, target])).toEqual([
    ["LocalForward", "80", "db:81"],
    ["RemoteForward", "[::1]:80", ""],
    ["DynamicForward", "1080", ""],
  ]);
});

test.each([
  ["LocalForward", " 8080 ", "db:80", "8080 db:80"],
  ["LocalForward", "*:80", "[::1]:80", "*:80 [::1]:80"],
  ["LocalForward", "/tmp/my socket", "db:80", '"/tmp/my socket" db:80'],
  ["RemoteForward", "0", "db:80", "0 db:80"],
  ["RemoteForward", "80", "", "80"],
  ["DynamicForward", "127.0.0.1:1080", "", "127.0.0.1:1080"],
] as const)("%s from %j to %j", (keyword, listen, target, expected) => {
  expect(formatForward(keyword, listen, target)).toBe(expected);
});

test.each([
  ["LocalForward", "0", "db:80", "Listen on"],
  ["LocalForward", "", "db:80", "Listen on"],
  ["LocalForward", "70000", "db:80", "Listen on"],
  ["LocalForward", "::1:80", "db:80", "Listen on"],
  ["LocalForward", "80", "", "Forward to"],
  ["LocalForward", "80", "80", "Forward to"],
  ["LocalForward", "80", "db", "Forward to"],
  ["LocalForward", "80", "db:0", "Forward to"],
] as const)("%s rejects %j to %j", (keyword, listen, target, expected) => {
  expect(() => formatForward(keyword, listen, target)).toThrow(expected);
});
