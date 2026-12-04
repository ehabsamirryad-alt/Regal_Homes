import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium, firefox, webkit } from "playwright";
import styles from "../styles.js";
const worker = await readFile(new URL("../worker.js", import.meta.url), "utf8");
const homepage = await readFile(new URL("../index.html", import.meta.url), "utf8");
const match = name => {
  const found = worker.match(new RegExp("const " + name + " = (\"(?:\\\\.|[^\"\\\\])*\");"));
  if (!found) throw new Error("Missing " + name + " template");
  return JSON.parse(found[1]);
};
const admin = match("ADMIN");
const nonce = "regal-css-simulation-nonce";
const withNonce = html => html.replace(/<script(?=[\s>])/gi, '<script nonce="' + nonce + '"');
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const headers = {
    "content-security-policy": "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' 'nonce-" + nonce + "' https://www.googletagmanager.com https://www.google-analytics.com; style-src 'self' https://fonts.googleapis.com; style-src-attr 'none'; img-src 'self' data: blob: https:; font-src 'self' https://fonts.gstatic.com data:; connect-src 'self' https://www.google-analytics.com https://region1.google-analytics.com https://analytics.google.com https://www.googletagmanager.com;",
    "x-content-type-options": "nosniff"
  };
  if (url.pathname === "/assets/regal.css") {
    res.writeHead(200, { ...headers, "content-type": "text/css; charset=utf-8", "cache-control": "no-store" });
    res.end(url.searchParams.get("admin") === "1" ? styles.admin : styles.public);
    return;
  }
  if (url.pathname === "/") {
    res.writeHead(200, { ...headers, "content-type": "text/html; charset=utf-8" });
    res.end(withNonce(homepage));
    return;
  }
  if (url.pathname === "/admin") {
    res.writeHead(200, { ...headers, "content-type": "text/html; charset=utf-8" });
    res.end(withNonce(admin));
    return;
  }
  if (url.pathname === "/api/admin/status") {
    res.writeHead(200, { ...headers, "content-type": "application/json" });
    res.end(JSON.stringify({ configured: true, loggedIn: false }));
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    res.writeHead(200, { ...headers, "content-type": "application/json" });
    res.end(JSON.stringify({ items: [], total: 0, events: [], devices: [], visits: [], visitStats: {}, stats: {} }));
    return;
  }
  res.writeHead(404, headers);
  res.end("not found");
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const base = "http://127.0.0.1:" + address.port;
const violations = [];
for (const [engineName, engine] of Object.entries({ chromium, firefox, webkit })) {
const browser = await engine.launch({ headless: true });
try {
  for (const viewport of [{ width: 320, height: 740 }, { width: 360, height: 800 }, { width: 390, height: 844 }, { width: 430, height: 932 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
    const page = await browser.newPage({ viewport });
    page.on("pageerror", error => { throw error; });
    page.on("console", msg => { if (msg.type() === "error" && /Content Security Policy|Refused to apply inline style/.test(msg.text())) violations.push(msg.text()); });
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    await page.locator('link[href*="/assets/regal.css"]').evaluate(el => el.sheet || new Promise((resolve, reject) => { el.addEventListener("load", resolve, { once: true }); el.addEventListener("error", reject, { once: true }); }));
    const home = await page.evaluate(() => ({
      heroDisplay: getComputedStyle(document.querySelector(".hero")).display,
      listingDisplay: getComputedStyle(document.querySelector(".listing-grid")).display,
      emptyDisplay: getComputedStyle(document.querySelector(".empty-state")).display,
      gridColumns: getComputedStyle(document.querySelector(".listing-grid")).gridTemplateColumns,
      cssLink: !!document.querySelector('link[href*="/assets/regal.css"]'),
      language: (() => { const el=document.querySelector("#regal-language-toggle"); const r=el.getBoundingClientRect(); const s=getComputedStyle(el); return {left:r.left,right:r.right,bottom:innerHeight-r.bottom,position:s.position,visibility:s.visibility,display:s.display}; })(),
      whatsapp: (() => { const el=document.querySelector(".whatsapp-float"); const r=el.getBoundingClientRect(); const s=getComputedStyle(el); return {left:r.left,right:r.right,bottom:innerHeight-r.bottom,position:s.position,visibility:s.visibility,display:s.display}; })()
    }));
    assert.equal(home.heroDisplay, "block");
    assert.equal(home.listingDisplay, "grid");
    assert.equal(home.emptyDisplay, "none");
    assert.equal(home.cssLink, true);
    assert.equal(home.language.position, "fixed");
    assert.equal(home.whatsapp.position, "fixed");
    assert.ok(home.language.visibility !== "hidden" && home.language.display !== "none");
    assert.ok(home.whatsapp.visibility !== "hidden" && home.whatsapp.display !== "none");
    assert.ok(home.language.left >= 0 && home.language.right < viewport.width / 2, "language toggle stays on the left");
    assert.ok(home.whatsapp.left > viewport.width / 2 && home.whatsapp.right <= viewport.width, "WhatsApp stays on the right");
    assert.ok(home.language.right < home.whatsapp.left, "floating controls do not overlap");
    assert.ok(Math.abs(home.language.bottom - home.whatsapp.bottom) <= 2, "floating controls share a bottom alignment");
    await page.evaluate(() => document.querySelector(".empty-state").classList.add("is-visible"));
    assert.equal(await page.locator(".empty-state").evaluate(el => getComputedStyle(el).display), "block");
    await page.evaluate(() => document.querySelector(".links")?.classList.add("menu-open"));
    if (viewport.width <= 600) assert.equal(await page.locator(".links").evaluate(el => getComputedStyle(el).display), "flex");
    const langButton = page.locator("#regal-language-toggle");
    await langButton.click();
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    assert.equal(await langButton.textContent(), "عربي");
    await langButton.click();
    assert.equal(await page.locator("html").getAttribute("lang"), "ar");
    assert.equal(await langButton.textContent(), "EN");
    assert.ok(home.language.bottom >= 0 && home.whatsapp.bottom >= 0, "floating controls remain within viewport vertically");
    await page.close();
  }
  const adminPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  adminPage.on("pageerror", error => { throw error; });
  adminPage.on("console", msg => { if (msg.type() === "error" && /Content Security Policy|Refused to apply inline style/.test(msg.text())) violations.push(msg.text()); });
  await adminPage.goto(base + "/admin", { waitUntil: "domcontentloaded" });
  await adminPage.locator('link[href*="admin=1"]').evaluate(el => el.sheet || new Promise((resolve, reject) => { el.addEventListener("load", resolve, { once: true }); el.addEventListener("error", reject, { once: true }); }));
  const adminStyles = await adminPage.evaluate(() => {
    const title = document.querySelector("#f textarea[name=title]");
    const description = document.querySelector("#f textarea[name=description]");
    const stats = document.createElement("div"); stats.className = "security-grid-stats"; document.body.append(stats);
    return {
      titleMinHeight: getComputedStyle(title).minHeight,
      descriptionMinHeight: getComputedStyle(description).minHeight,
      descriptionWidth: getComputedStyle(description).width,
      statsDisplay: getComputedStyle(stats).display,
      inlineStyles: document.querySelectorAll("[style]").length,
      inlineStyleBlocks: document.querySelectorAll("style").length
    };
  });
  assert.equal(adminStyles.titleMinHeight, "90px");
  assert.equal(adminStyles.descriptionMinHeight, "420px");
  assert.ok(parseFloat(adminStyles.descriptionWidth) > 0);
  assert.equal(adminStyles.statsDisplay, "grid");
  assert.equal(adminStyles.inlineStyles, 0);
  assert.equal(adminStyles.inlineStyleBlocks, 0);
  assert.deepEqual(violations, []);
  console.log(JSON.stringify({ status: "passed", engine: engineName, viewports: ["320x740","360x800","390x844","430x932","768x1024","1024x768","1440x900","1920x1080"], admin: adminStyles, cspViolations: violations.length }));
} finally {
  await browser.close();
}
}
await new Promise(resolve => server.close(resolve));
