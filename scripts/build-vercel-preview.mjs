import { mkdir, readFile, writeFile } from "node:fs/promises";
import styles from "../styles.js";

const root = new URL("../", import.meta.url);
const html = await readFile(new URL("index.html", root), "utf8");
const css = styles?.public;

if (typeof css !== "string" || css.length < 1000) {
  throw new Error("Expected the public stylesheet export in styles.js");
}

const out = new URL("../dist/", import.meta.url);
await mkdir(new URL("assets/", out), { recursive: true });

const previewHtml = html.replace(
  /<link rel="stylesheet" href="\/assets\/regal\.css[^"]*"\s*\/>/,
  '<link rel="stylesheet" href="/assets/regal.css" />'
);

if (previewHtml === html) {
  throw new Error("Could not locate the public stylesheet link in index.html");
}

await writeFile(new URL("index.html", out), previewHtml, "utf8");
await writeFile(new URL("assets/regal.css", out), css, "utf8");
console.log(JSON.stringify({
  output: "dist",
  files: ["index.html", "assets/regal.css"],
  stylesheetBytes: Buffer.byteLength(css),
  note: "Static presentation preview only; Cloudflare Worker APIs are not emulated."
}, null, 2));
