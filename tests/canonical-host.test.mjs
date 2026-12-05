import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
const liveHost = "https://www.regalhomes.workers.dev";
const obsoleteHost = "https://regalhomes.workers.dev";

assert.ok(source.includes('content=\\\"' + liveHost + '/\\\"'), "Open Graph URL must use the live www host");
assert.ok(source.includes('href=\\\"' + liveHost + '/\\\"'), "Canonical URL must use the live www host");
assert.ok(source.includes('\\\"url\\\":\\\"' + liveHost + '/\\\"'), "Structured-data URL must use the live www host");
assert.ok(source.includes('Sitemap: ' + liveHost + '/sitemap.xml'), "robots.txt must reference the live sitemap");
assert.ok(source.includes('<loc>' + liveHost + '/</loc>'), "sitemap.xml must use the live host");
assert.ok(!source.includes(obsoleteHost), "No public metadata or sitemap reference may use the unresolved non-www host");

console.log("Canonical host checks passed: Open Graph, canonical, JSON-LD, robots.txt, and sitemap.xml.");
