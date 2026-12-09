import fs from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

function splitCsv(source) {
  const values = [];
  let start = 0, quote = "", depth = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) {
        if (source[i + 1] === quote) { i++; continue; }
        quote = "";
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === "(") { depth++; continue; }
    if (ch === ")") { depth--; continue; }
    if (ch === "," && depth === 0) {
      values.push(source.slice(start, i).trim());
      start = i + 1;
    }
  }
  values.push(source.slice(start).trim());
  return values;
}

function decodeSqlString(value) {
  if (value.length < 2 || value[0] !== "'" || value.at(-1) !== "'") return null;
  return value.slice(1, -1).replace(/''/g, "'");
}

function quoteSql(value) {
  return "'" + value.replace(/'/g, "''") + "'";
}

function transformInsert(line, lineNumber, options, stats) {
  if (line.length <= options.maxStatementChars) return line;
  const match = line.match(/^INSERT INTO "([^"]+)"\\s*\\(([\\s\\S]*?)\\)\\s*VALUES/i);
  if (!match) throw new Error("Unexpected oversized SQL statement at line " + lineNumber);
  const table = match[1];
  const columns = splitCsv(match[2]).map(x => x.replace(/^"|"$/g, ""));
  if (columns[0] !== "id") throw new Error("Expected id as first primary-key column in " + table);
  const valuesIndex = line.indexOf("VALUES", match[0].length - 6);
  if (valuesIndex < 0) throw new Error("VALUES clause missing at line " + lineNumber);
  let open = valuesIndex + 6;
  while (/\\s/.test(line[open] || "")) open++;
  if (line[open] !== "(") throw new Error("VALUES tuple missing at line " + lineNumber);

  let depth = 0, quote = "", close = -1;
  for (let i = open; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) {
        if (line[i + 1] === quote) { i++; continue; }
        quote = "";
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) { close = i; break; }
  }
  if (close < 0) throw new Error("Unclosed VALUES tuple at line " + lineNumber);
  if (line.slice(close + 1).trim() !== ";") {
    throw new Error("Expected one VALUES row per oversized INSERT at line " + lineNumber);
  }

  const values = splitCsv(line.slice(open + 1, close));
  if (values.length !== columns.length) throw new Error("Column/value count mismatch in " + table);
  const id = decodeSqlString(values[0]);
  if (id === null) throw new Error("Expected a text primary key in " + table);

  const insertValues = [...values], updates = [];
  for (let i = 0; i < values.length; i++) {
    const value = decodeSqlString(values[i]);
    if (value === null || value.length <= options.maxValueChars) continue;
    insertValues[i] = "''";
    stats.largeTextFields++;
    const codePoints = Array.from(value);
    for (let offset = 0; offset < codePoints.length; offset += options.chunkCodePoints) {
      const chunk = codePoints.slice(offset, offset + options.chunkCodePoints).join("");
      updates.push(
        'UPDATE "' + table + '" SET "' + columns[i] + '" = "' + columns[i] +
        '" || ' + quoteSql(chunk) + ' WHERE "id" = ' + quoteSql(id) + ";"
      );
      stats.chunkedUpdates++;
    }
  }
  if (!updates.length) throw new Error("Oversized statement has no large text field at line " + lineNumber);
  const insert = line.slice(0, open + 1) + insertValues.join(",") + line.slice(close);
  stats.changedStatements++;
  stats.maxOutputStatementChars = Math.max(stats.maxOutputStatementChars, insert.length, ...updates.map(x => x.length));
  return [insert, ...updates].join("\\n");
}

export function transformSqlDump(input, overrides = {}) {
  const options = {
    maxStatementChars: 50000,
    maxValueChars: 12000,
    chunkCodePoints: 2048,
    ...overrides
  };
  const stats = {
    changedStatements: 0,
    largeTextFields: 0,
    chunkedUpdates: 0,
    maxInputStatementChars: 0,
    maxOutputStatementChars: 0
  };
  const lines = input.split("\\n");
  const output = lines.map((line, index) => {
    stats.maxInputStatementChars = Math.max(stats.maxInputStatementChars, line.length);
    return transformInsert(line, index + 1, options, stats);
  }).join("\\n");
  stats.maxOutputLineChars = Math.max(...output.split("\\n").map(line => line.length));
  return { sql: output, stats };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inputPath = process.argv[2], outputPath = process.argv[3];
  if (!inputPath || !outputPath) {
    console.error("Usage: node scripts/d1-restore-compatible.mjs <input.sql> <output.sql>");
    process.exit(2);
  }
  const source = fs.readFileSync(inputPath, "utf8");
  const { sql, stats } = transformSqlDump(source);
  fs.writeFileSync(outputPath, sql, { mode: 0o600 });
  console.log(JSON.stringify({
    ok: true,
    inputBytes: Buffer.byteLength(source),
    outputBytes: Buffer.byteLength(sql),
    ...stats
  }));
}
