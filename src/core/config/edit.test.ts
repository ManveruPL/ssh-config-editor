import { describe, expect, test } from "vitest";

import { type ConfigDocument, parseConfig, stringifyConfig } from "./document";
import {
  addBlock,
  addOption,
  ConfigEditError,
  deleteBlock,
  duplicateBlock,
  moveBlock,
  removeOption,
  renameHost,
  replaceEditorText,
  replaceText,
  setOption,
  toEditorText,
  addMatch,
  shiftBlock,
} from "./edit";

const lineId = (document: ConfigDocument, text: string) =>
  document.lines.find((line) => line.raw.includes(text))!.id;

const THREE = "Host a\n  User u\n\nHost b\n  User v\n\nHost *\n  Port 22\n";

const withOption = (text: string, block: number, keyword: string, value: string) => {
  const document = parseConfig(text);
  return stringifyConfig(addOption(document, document.blocks[block]!.id, { keyword, value }));
};

const withHost = (text: string) => {
  const result = addBlock(parseConfig(text), ["new"], [{ keyword: "User", value: "n" }]);
  expect(result.document.blocks.some((block) => block.id === result.blockId)).toBe(true);
  return stringifyConfig(result.document);
};

describe("setOption", () => {
  test.each([
    ["  Port = 22  # why\r\n", "2222", "  Port = 2222  # why\r\n"],
    ["Port", "22", "Port 22"],
    ["Port # why\n", "22", "Port 22 # why\n"],
    ["Port=\n", "22", "Port=22\n"],
    ['User "open\n', "u", "User u\n"],
    ["ProxyCommand nc # x\n", "ssh -W %h:%p j", "ProxyCommand ssh -W %h:%p j\n"],
  ])("%j with %j", (text, value, expected) => {
    const document = parseConfig(text);
    expect(stringifyConfig(setOption(document, document.lines[0]!.id, value))).toBe(expected);
  });

  test.each(["", "  ", "22\nUser root", "22 # x", '"open', "=22", "#22"])("rejects %j", (value) => {
    const document = parseConfig("Port 1\n");
    expect(() => setOption(document, document.lines[0]!.id, value)).toThrow(ConfigEditError);
  });

  test("leaves the previous document alone and keeps ids", () => {
    const before = parseConfig(THREE);
    const after = setOption(before, lineId(before, "User u"), "new");
    expect(stringifyConfig(before)).toBe(THREE);
    expect(after.lines.map((line) => line.id)).toEqual(before.lines.map((line) => line.id));
  });
});

describe("addOption and removeOption", () => {
  test("copies the indentation and line ending", () => {
    expect(withOption("Host a\r\n\tUser u\r\n\r\nHost b\r\n", 2, "Port", "1")).toBe(
      "Host a\r\n\tUser u\r\n\r\nHost b\r\n\tPort 1\r\n",
    );
  });

  test("keeps repeated options together", () => {
    expect(withOption("Host a\n  IdentityFile x\n  User u\n", 1, "identityfile", "y")).toBe(
      "Host a\n  IdentityFile x\n  identityfile y\n  User u\n",
    );
  });

  test("completes a last line without a newline", () => {
    expect(withOption("Host a\n  User u", 1, "Port", "1")).toBe("Host a\n  User u\n  Port 1\n");
  });

  test("puts a first global option above the hosts", () => {
    expect(withOption("Host a\n", 0, "User", "u")).toBe("User u\n\nHost a\n");
    expect(withOption("# Mine\n\nHost a\n", 0, "User", "u")).toBe("# Mine\n\nUser u\n\nHost a\n");
    expect(withOption("", 0, "User", "u")).toBe("User u\n");
  });

  test("rejects names that would change the structure", () => {
    for (const keyword of ["Host", "match", "", "A b", "#x"]) {
      expect(() => withOption("Host a\n", 1, keyword, "x")).toThrow(ConfigEditError);
    }
  });

  test("removes one line, but never a header", () => {
    const document = parseConfig(THREE);
    expect(stringifyConfig(removeOption(document, lineId(document, "User v")))).toBe(
      THREE.replace("  User v\n", ""),
    );
    expect(() => removeOption(document, lineId(document, "Host a"))).toThrow(ConfigEditError);
  });
});

describe("addBlock", () => {
  test("goes above the first catch-all block and its comments", () => {
    expect(withHost("Host a\n  User u\n\n# Defaults\nHost *\n  Port 22\n")).toBe(
      "Host a\n  User u\n\nHost new\n  User n\n\n# Defaults\nHost *\n  Port 22\n",
    );
  });

  test("goes at the end when there is no catch-all", () => {
    expect(withHost("Host a\n    User u")).toBe("Host a\n    User u\n\nHost new\n    User n\n");
    expect(withHost("")).toBe("Host new\n  User n\n");
    expect(withHost("# Mine\n")).toBe("# Mine\n\nHost new\n  User n\n");
  });

  test("follows files that do not separate blocks", () => {
    expect(withHost("Host a\nUser u\nHost b\nUser v\n")).toBe(
      "Host a\nUser u\nHost b\nUser v\nHost new\nUser n\n",
    );
  });

  test("quotes patterns and rejects empty ones", () => {
    const { document } = addBlock(parseConfig(""), ["my host", "b"]);
    expect(stringifyConfig(document)).toBe('Host "my host" b\n');
    for (const patterns of [[], [""], ["a", " "], ["a\nb"]]) {
      expect(() => addBlock(parseConfig(""), patterns)).toThrow(ConfigEditError);
    }
  });
});

describe("whole blocks", () => {
  const SECTIONS =
    "# About a\nHost a\n  User u\n  # User old\n\n# ---- Work ----\n\nHost b\n  User v\n";

  test("deletes a block with its own comments, not the next section's", () => {
    const document = parseConfig(SECTIONS);
    expect(stringifyConfig(deleteBlock(document, document.blocks[1]!.id))).toBe(
      "# ---- Work ----\n\nHost b\n  User v\n",
    );
  });

  test("leaves no trailing blank line after deleting the last block", () => {
    const document = parseConfig(THREE);
    expect(stringifyConfig(deleteBlock(document, document.blocks[3]!.id))).toBe(
      "Host a\n  User u\n\nHost b\n  User v\n",
    );
  });

  test("duplicates below the original under a new name", () => {
    const document = parseConfig(SECTIONS);
    const copy = duplicateBlock(document, document.blocks[1]!.id, ["c"]);
    expect(copy.document.blocks[2]?.id).toBe(copy.blockId);
    expect(stringifyConfig(copy.document)).toBe(
      SECTIONS.replace("old\n\n", "old\n\n# About a\nHost c\n  User u\n  # User old\n\n"),
    );
  });

  test("moves a block and back again", () => {
    const document = parseConfig(THREE);
    const [, a, b, all] = document.blocks.map((block) => block.id);
    const moved = moveBlock(document, b!, a!);
    expect(stringifyConfig(moved)).toBe(
      "Host b\n  User v\n\nHost a\n  User u\n\nHost *\n  Port 22\n",
    );
    expect(stringifyConfig(moveBlock(moved, b!, all!))).toBe(THREE);
    expect(stringifyConfig(moveBlock(document, a!, null))).toBe(
      "Host b\n  User v\n\nHost *\n  Port 22\n\nHost a\n  User u\n",
    );
  });

  test("does nothing when a block is already in place", () => {
    const document = parseConfig(THREE);
    const [, a, b, all] = document.blocks.map((block) => block.id);
    expect(moveBlock(document, a!, b!)).toBe(document);
    expect(moveBlock(document, all!, null)).toBe(document);
  });

  test("renames only the patterns", () => {
    const document = parseConfig("Host  a b  # why\n  User u\nMatch all\n");
    expect(stringifyConfig(renameHost(document, document.blocks[1]!.id, ["c"]))).toBe(
      "Host  c  # why\n  User u\nMatch all\n",
    );
    expect(() => renameHost(document, document.blocks[2]!.id, ["c"])).toThrow(ConfigEditError);
  });

  test("refuses to delete or move the global section", () => {
    const document = parseConfig(THREE);
    expect(() => deleteBlock(document, "global")).toThrow(ConfigEditError);
    expect(() => moveBlock(document, "global", null)).toThrow(ConfigEditError);
  });
});

describe("replaceText", () => {
  test("keeps ids so the selected host stays selected", () => {
    const document = parseConfig(THREE);
    const text = THREE.replace("Host b", "Host bb").replace("User u\n", "User u\n  Port 1\n");
    const renamed = replaceText(document, THREE.replace("Host b", "Host bb"));
    expect(renamed.blocks.map((block) => block.id)).toEqual(
      document.blocks.map((block) => block.id),
    );
    const longer = replaceText(document, text);
    expect(stringifyConfig(longer)).toBe(text);
    expect(longer.blocks[1]?.id).toBe(document.blocks[1]?.id);
    expect(longer.blocks[3]?.id).toBe(document.blocks[3]?.id);
  });

  test("keeps the ids of hosts between changes in several places", () => {
    const document = parseConfig(THREE);
    const ids = document.blocks.map((block) => block.id);
    for (const text of [
      THREE.replace("User u\n", "User u\n  Port 1\n").replace("Port 22", "Port 23"),
      THREE.replace("  User u\n", "").replace("Port 22", "Port 23"),
      // As many lines as before, but the hosts in between moved up.
      THREE.replace("  User u\n", "").replace("Port 22\n", "Port 23\n  Tag t\n"),
    ]) {
      const changed = replaceText(document, text);
      expect(stringifyConfig(changed)).toBe(text);
      expect(changed.blocks.map((block) => block.id)).toEqual(ids);
      expect(new Set(changed.lines.map((line) => line.id)).size).toBe(changed.lines.length);
    }
  });
});

describe("replaceEditorText", () => {
  const MIXED = "\ufeffHost a\r\n  User u\n  Port 1\r\nHost b\r\r\n  User v";
  const change = (find: string, insert: string) => {
    const document = parseConfig(MIXED);
    const text = toEditorText(document).replace(find, insert);
    return stringifyConfig(replaceEditorText(document, text));
  };

  test("keeps every line ending when nothing changes", () => {
    expect(change("", "")).toBe(MIXED);
  });

  test("keeps the ending of a changed line and of all others", () => {
    expect(change("User u", "User x")).toBe(MIXED.replace("User u", "User x"));
    expect(change("Port 1", "Port 2")).toBe(MIXED.replace("Port 1", "Port 2"));
  });

  test("gives new and pasted lines the main ending", () => {
    expect(change("  Port 1\n", "  Port 1\r\n  Tag t\n")).toBe(
      MIXED.replace("  Port 1\r\n", "  Port 1\r\n  Tag t\r\n"),
    );
  });

  test("adds and removes the final newline", () => {
    expect(change("User v", "User v\n")).toBe(`${MIXED}\r\n`);
    const document = parseConfig("Host a\r\n");
    expect(stringifyConfig(replaceEditorText(document, "Host a"))).toBe("Host a");
    expect(stringifyConfig(replaceEditorText(document, ""))).toBe("");
  });
});

describe("shiftBlock", () => {
  const text =
    "Port 1\n\n# About a\nHost a\n  User a\n\nMatch user b\n  Port 2\n\nHost *\n  User c\n";
  const shift = (index: number, direction: "up" | "down") => {
    const document = parseConfig(text);
    return stringifyConfig(shiftBlock(document, document.blocks[index]!.id, direction));
  };
  const swapped =
    "Port 1\n\nMatch user b\n  Port 2\n\n# About a\nHost a\n  User a\n\nHost *\n  User c\n";

  test("swaps neighbours together with their comments", () => {
    expect(shift(1, "down")).toBe(swapped);
    expect(shift(2, "up")).toBe(swapped);
  });

  test("stops at both ends", () => {
    expect(shift(1, "up")).toBe(text);
    expect(shift(3, "down")).toBe(text);
  });

  test("moves to the end and back", () => {
    const document = parseConfig(text);
    const { id } = document.blocks[2]!;
    const down = shiftBlock(document, id, "down");
    expect(down.blocks.at(-1)?.id).toBe(id);
    expect(stringifyConfig(shiftBlock(down, id, "up"))).toBe(text);
  });
});

test("adds a Match block above the catch-all", () => {
  const { document, blockId } = addMatch(parseConfig("Host a\n\nHost *\n"), "user git");
  expect(stringifyConfig(document)).toBe("Host a\n\nMatch user git\n\nHost *\n");
  expect(document.blocks[2]?.id).toBe(blockId);
});
