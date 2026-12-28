import { useId, useState } from "react";

import { Button } from "../../components/Button";
import { addOption, ConfigEditError, KNOWN_KEYWORDS, sameKeyword } from "../../core/config";
import { useEditor } from "../../editor/store";

const SUGGESTIONS = KNOWN_KEYWORDS.filter((name) => name !== "Host" && name !== "Match");

const INPUT =
  "min-w-0 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-sm placeholder:font-sans placeholder:text-neutral-500 dark:border-neutral-600 dark:bg-neutral-800 dark:placeholder:text-neutral-400";

export function AddOption({ blockId }: { blockId: string }) {
  const id = useId();
  const edit = useEditor((state) => state.edit);
  const [keyword, setKeyword] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");

  function submit() {
    const name = keyword.trim();
    const spelling = KNOWN_KEYWORDS.find((known) => sameKeyword(known, name)) ?? name;
    try {
      edit((document) => addOption(document, blockId, { keyword: spelling, value }));
    } catch (thrown) {
      if (!(thrown instanceof ConfigEditError)) throw thrown;
      setError(thrown.message);
      return;
    }
    setKeyword("");
    setValue("");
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
      <input
        aria-label="New option"
        placeholder="Option"
        list={`${id}-names`}
        autoComplete="off"
        spellCheck={false}
        value={keyword}
        onChange={(event) => setKeyword(event.target.value)}
        className={`w-52 ${INPUT}`}
      />
      <datalist id={`${id}-names`}>
        {SUGGESTIONS.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </datalist>
      <input
        aria-label="New value"
        placeholder="Value"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        className={`flex-1 ${INPUT}`}
      />
      <Button type="submit" disabled={!keyword.trim() || !value.trim()}>
        Add option
      </Button>
      {error && (
        <p role="alert" className="w-full text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </form>
  );
}
