import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
const match = source.match(/const ADMIN = "((?:\\.|[^"\\])*)";/s);

test("Admin page string decodes and every inline script parses", () => {
  assert.ok(match, "ADMIN HTML string was not found");
  const html = JSON.parse('"' + match[1] + '"');
  assert.match(html, /id="username"/);
  assert.match(html, /data-admin-panel="users"/);
  assert.match(html, /data-admin-tab="users"/);\n  assert.match(html, /id="ownCurrentPassword"/);\n  assert.match(html, /changeOwnPassword/);
  const scriptStart = html.indexOf("<script>");
  const scriptEnd = html.lastIndexOf("</script>");
  const scripts = scriptStart >= 0 && scriptEnd > scriptStart ? [html.slice(scriptStart + 8, scriptEnd)] : [];
  assert.ok(scripts.length > 0, "no inline admin scripts found");
  for (const script of scripts) assert.doesNotThrow(() => new Function(script), "admin inline script syntax error");
});
