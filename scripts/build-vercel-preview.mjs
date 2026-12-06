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

let previewHtml = html
  .replace(/<script\\b[^>]*src=['"]https:\\/\\/www\\.googletagmanager\\.com\\/gtag\\/js\\?id=G-XH92DN378R['"][^>]*><\\/script>\\s*/i, "")
  .replace(/<script\\b[^>]*>[\\s\\S]*?G-XH92DN378R[\\s\\S]*?<\\/script>\\s*/i, "")
  .replace(
    /<link rel="stylesheet" href="\\/assets\\/regal\\.css[^"]*"\\s*\\/>/,
    '<link rel="stylesheet" href="/assets/regal.css" />'
  );

if (previewHtml === html || /G-XH92DN378R|googletagmanager\\.com\\/gtag/.test(previewHtml)) {
  throw new Error("Preview build must replace the stylesheet link and remove production analytics.");
}

await writeFile(new URL("index.html", out), previewHtml, "utf8");
await writeFile(new URL("assets/regal.css", out), css, "utf8");
console.log(JSON.stringify({
  output: "dist",
  files: ["index.html", "assets/regal.css"],
  stylesheetBytes: Buffer.byteLength(css),
  note: "Static presentation preview only; Cloudflare Worker APIs are not emulated."
}, null, 2));
