/**
 * Writes THIRD-PARTY-NOTICES.txt: the licences of all packages that end up in the app.
 * Run it with `pnpm notices` after changing dependencies.
 */
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const TARGETS = [
  "x86_64-pc-windows-msvc",
  "x86_64-unknown-linux-gnu",
  "aarch64-apple-darwin",
  "x86_64-apple-darwin",
];

const BSD = `Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/** Parts of the app that no package manager lists. */
const OTHERS = [
  {
    name: "Rust standard library",
    license: "MIT OR Apache-2.0",
    holder: "The Rust Project contributors",
  },
  {
    name: "Microsoft WebView2 loader (Windows)",
    license: "BSD-3-Clause",
    holder: "Microsoft Corporation",
  },
];

const run = (command) => execSync(command, { encoding: "utf8", maxBuffer: 2 ** 28 });

/** What is linked into the app, so without build tools, macros and tests. */
function cratesFor(target) {
  const { packages, resolve } = JSON.parse(
    run(
      `cargo metadata --format-version 1 --locked --filter-platform ${target} --manifest-path src-tauri/Cargo.toml`,
    ),
  );
  const byId = new Map(packages.map((item) => [item.id, item]));
  const nodes = new Map(resolve.nodes.map((node) => [node.id, node]));
  const isMacro = (id) => byId.get(id).targets.some(({ kind }) => kind.includes("proc-macro"));
  const seen = new Set([resolve.root]);
  // The set grows while the loop runs over it.
  for (const id of seen) {
    for (const dependency of nodes.get(id).deps) {
      const isLinked = dependency.dep_kinds.some(({ kind }) => kind === null);
      if (isLinked && !isMacro(dependency.pkg)) seen.add(dependency.pkg);
    }
  }
  seen.delete(resolve.root);
  return [...seen].map((id) => byId.get(id));
}

function rustPackages() {
  const crates = new Map(TARGETS.flatMap(cratesFor).map((item) => [item.id, item]));
  return [...crates.values()].map((item) => ({
    name: `${item.name} ${item.version}`,
    license: item.license,
    holder: item.authors.map((author) => author.replace(/ *<.*>/, "")).join(", "),
    source: item.repository ?? `https://crates.io/crates/${item.name}`,
    folder: path.dirname(item.manifest_path),
  }));
}

function npmPackages() {
  return Object.values(JSON.parse(run("pnpm licenses list --prod --json")))
    .flat()
    .flatMap((item) =>
      item.versions.map((version, index) => ({
        name: `${item.name} ${version}`,
        license: item.license,
        holder: item.author,
        source: item.homepage ?? `https://www.npmjs.com/package/${item.name}`,
        folder: item.paths[index],
      })),
    );
}

const tidy = (text) =>
  text
    .replaceAll("\r\n", "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/^\n+|\n+$/g, "");

/** The licence files of a package. Where it offers a choice that includes MIT, only that one. */
function licenseTexts({ name, license, holder, folder }) {
  const files = folder
    ? readdirSync(folder, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isFile() && /^(licen[sc]e|copying|copyright|notice|unlicense)/i.test(entry.name),
        )
        .map((entry) => entry.name)
        .filter((file) => !file.endsWith(".spdx"))
        .toSorted()
    : [];
  const hasMitFile = files.some((file) => /mit/i.test(file));
  const isChoice = !/\bAND\b/.test(license) && /\bMIT\b/.test(license);
  const used =
    hasMitFile && isChoice
      ? files.filter((file) => !/apache|zlib|0bsd|unlicense|bsd/i.test(file))
      : files;
  if (used.some((file) => /licen|copying/i.test(file))) {
    return used.map((file) => tidy(readFileSync(path.join(folder, file), "utf8")));
  }
  const copyright = `Copyright (c) ${holder || `the ${name.split(" ")[0]} contributors`}`;
  if (/\bMIT\b/.test(license)) return [`${copyright}\n\n${MIT}`];
  if (license === "BSD-3-Clause") return [`${copyright}\n\n${BSD}`];
  if (license === "MPL-2.0") return ["Mozilla Public License 2.0: https://mozilla.org/MPL/2.0/"];
  throw new Error(`${name} (${license}) has no licence text`);
}

const byText = new Map();
for (const item of [...npmPackages(), ...rustPackages(), ...OTHERS]) {
  if (!item.license) throw new Error(`${item.name} does not name its licence`);
  const text = licenseTexts(item).join("\n\n");
  byText.set(text, [...(byText.get(text) ?? []), item]);
}

const line = "=".repeat(80);
const compare = (a, b) => (a < b ? -1 : Number(a > b));
const sections = [...byText]
  .map(([text, items]) => {
    const names = items
      .map(({ name, license, source }) => `${name} (${license})${source ? `\n  ${source}` : ""}`)
      .toSorted(compare);
    return `${names.join("\n")}\n\n${text}`;
  })
  .toSorted(compare);

const intro = `SSH Config Editor contains the packages below. Their source code is available
at the listed addresses. The app itself is under the GNU General Public License,
version 3. Its source is at https://github.com/ManveruPL/ssh-config-editor`;
writeFileSync("THIRD-PARTY-NOTICES.txt", `${[intro, ...sections].join(`\n\n${line}\n\n`)}\n`);
