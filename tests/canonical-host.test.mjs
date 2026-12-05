import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const worker = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
const liveHost = "https://www.regalhomes.workers.dev";
const obsoleteHost = "https://regalhomes.workers.dev";

assert.ok(html.includes('content="' + liveHost + '/"'), "Open Graph URL in index.html must use the live www host");
assert.ok(html.includes('href="' + liveHost + '/"'), "Canonical URL in index.html must use the live www host");
assert.ok(html.includes('"url":"' + liveHost + '/"'), "Structured-data URL in index.html must use the live www host");
assert.ok(worker.includes('Sitemap: ' + liveHost + '/sitemap.xml'), "robots.txt must reference the live sitemap");
assert.ok(worker.includes('<loc>' + liveHost + '/</loc>'), "sitemap.xml must use the live host");
assert.ok(!html.includes(obsoleteHost), "index.html must not reference the unresolved non-www host");
assert.ok(!worker.includes(obsoleteHost), "worker.js must not reference the unresolved non-www host");

console.log("Canonical host checks passed for index.html, Worker PAGE, robots.txt, and sitemap.xml.");
