// Keep the standalone homepage source and the Worker PAGE constant in sync.
import { readFile, writeFile } from "node:fs/promises";

const workerPath = new URL("../worker.js", import.meta.url);
const homepagePath = new URL("../index.html", import.meta.url);
const [worker, homepage] = await Promise.all([
  readFile(workerPath, "utf8"),
  readFile(homepagePath, "utf8")
]);

const pageStart = worker.indexOf("const PAGE = ");
const adminStart = worker.indexOf("const ADMIN = ", pageStart);
if (pageStart < 0 || adminStart < 0) {
  throw new Error("Could not locate PAGE/ADMIN constants; refusing to rewrite Worker source.");
}

const updated =
  worker.slice(0, pageStart) +
  "const PAGE = " + JSON.stringify(homepage) + ";\n" +
  worker.slice(adminStart);

await writeFile(workerPath, updated, "utf8");
console.log("Synced index.html into the Worker PAGE constant.");
