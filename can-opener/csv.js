// Copyright 2026 Khalil Estell and the libhal contributors
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

/**
 * @returns {string} the text as a CSV field, in quotes if it needs them
 */
function toCsvField(text) {
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Read a CSV file whose first line names its columns. Blank lines are skipped.
 *
 * @param {string} text - the file's text
 * @returns an array with an object for each row: `line`, its number in the
 * file, and `fields`, its text by column name in lower case. A field that the
 * row doesn't have is an empty string.
 */
function parseCsv(text) {
  const rows = [];
  let fields = [];
  let line = 1;
  let row_line = 1;
  // A field, in quotes or not, and what ends it
  for (const [whole, quoted, plain, end] of text.matchAll(
    /(?:"((?:[^"]|"")*)"[ \t]*|([^,\r\n]*))(,|\r\n|\r|\n|$)/g
  )) {
    fields.push((quoted?.replaceAll('""', '"') ?? plain).trim());
    line += whole.match(/\r\n|\r|\n/g)?.length ?? 0;
    if (end !== ",") {
      if (fields.some((field) => field !== "")) {
        rows.push({ line: row_line, fields });
      }
      fields = [];
      row_line = line;
    }
  }

  const columns = rows.shift()?.fields.map((name) => name.toLowerCase()) ?? [];
  return rows.map((row) => ({
    line: row.line,
    fields: Object.fromEntries(
      columns.map((name, i) => [name, row.fields[i] ?? ""])
    ),
  }));
}

/**
 * Download a CSV file with the current time in its name
 *
 * @param {string} name - start of the file's name
 * @param {string[]} lines - the file's lines, each ending with `\n`
 */
function downloadCsv(name, lines) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(lines, { type: "text/csv" }));
  const now = new Date().toISOString().substring(0, 19).replaceAll(":", "-");
  link.download = `${name}-${now}.csv`;
  link.click();
  // Not at once: the download reads it first
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
