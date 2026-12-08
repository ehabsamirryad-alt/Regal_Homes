import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../supabase/functions/regal-listing-admin/index.ts", import.meta.url), "utf8");

test("Supabase listing admin parses JSON payload before finalize_import", () => {
  const payloadIndex = source.indexOf("const payload = req.method === \"GET\" || isMultipart ? {} : await req.json().catch(() => ({}));");
  const finalizeIndex = source.indexOf('action === "finalize_import"');
  assert.ok(payloadIndex >= 0, "request payload parser exists");
  assert.ok(finalizeIndex > payloadIndex, "finalize_import runs after payload parsing");
});

test("Supabase listing admin does not consume multipart bodies as JSON", () => {
  assert.match(source, /const isMultipart = req\.headers\.get\("content-type"\)\?\.includes\("multipart\/form-data"\) \|\| false;/);
  assert.match(source, /req\.method === "GET" \|\| isMultipart \? \{\} : await req\.json\(\)/);
});

test("Supabase listing admin keeps timestamped shared-secret authentication", () => {
  assert.match(source, /x-regal-sync-secret/);
  assert.match(source, /x-regal-sync-timestamp/);
  assert.match(source, /Math\.abs\(Date\.now\(\) - ts\) > 300000/);
  assert.match(source, /safeEqual\(await sha256\(secret\), String\(row\.secret_sha256/);
});

test("Supabase listing admin limits image uploads to approved formats and 8 MiB", () => {
  assert.match(source, /image\/jpeg/);
  assert.match(source, /image\/png/);
  assert.match(source, /image\/webp/);
  assert.match(source, /image\/avif/);
  assert.match(source, /file\.size > 8388608/);
});
