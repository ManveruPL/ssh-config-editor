import { expect, test } from "vitest";

import { parseConfig } from "./document";
import { findWarnings } from "./validate";

const messages = (text: string) => findWarnings(parseConfig(text)).map((found) => found.message);

test("accepts an ordinary config", () => {
  const text =
    "AddKeysToAgent yes\nHost bastion\n  Port 22\nHost app-* !app-1\n  ProxyJump bastion\nHost app-*\n";
  expect(messages(text)).toEqual([]);
});

test.each([
  ["\ufeffHost a\n", "byte order mark"],
  ["Host a\nHost b a\n", "“a” is also set further up"],
  ["Prot 22\n", "Prot is not a known option"],
  ["Port 70000\n", "Port must be a number"],
  ["Port\n", "Port has no value"],
  ['User "x\n', "quote that is not closed"],
  ["= x\n", "cannot read this line"],
  ["Host a\n  ProxyJump u@gone:22\nHost *\n", "No host here is named “gone”"],
])("%j gives a warning", (text, expected) => {
  expect(messages(text)).toEqual([expect.stringContaining(expected)]);
});

test.each(["none", "jump.example.com", "192.0.2.1", "ssh://u@jump.example.com:22"])(
  "does not mistake the jump host %s for an alias",
  (jump) => expect(messages(`ProxyJump ${jump}\n`)).toEqual([]),
);

test("does not guess about jump hosts when other files are included", () => {
  expect(messages("Include more\nProxyJump gone\n")).toEqual([]);
});

test.each([
  ["all host a", "“all” must be the last"],
  ["bogus x", "“bogus” is not a known"],
  ["!user", "“user” has no value"],
  ["host=", "“host” has no value"],
])("warns about Match %s", (condition, expected) => {
  expect(messages(`Match ${condition}\n`)).toEqual([expect.stringContaining(expected)]);
});

test("looks for names in the other files", () => {
  const main = parseConfig("Include a\nHost bastion app\n");
  const included = parseConfig("Host app\n  ProxyJump bastion\nHost db\n  ProxyJump gone\n");
  const check = (complete: boolean) =>
    findWarnings(included, { others: [main], complete }).map((found) => found.message);
  const alsoSet = expect.stringContaining("“app” is also set in another file");
  expect(check(true)).toEqual([alsoSet, expect.stringContaining("“gone”")]);
  expect(check(false)).toEqual([alsoSet]);
});
