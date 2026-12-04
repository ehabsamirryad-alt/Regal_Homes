import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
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
let enrollStartCalls = 0;
let lastEnrollPassword = "";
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
    res.end(JSON.stringify({ configured: true, loggedIn: true }));
    return;
  }
  if (url.pathname === "/api/admin/mfa/status") {
    res.writeHead(200, { ...headers, "content-type": "application/json" });
    res.end(JSON.stringify({ available: true, enabled: false, setupAvailable: true }));
    return;
  }
  if (url.pathname === "/api/admin/mfa/enroll/start" && req.method === "POST") {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      enrollStartCalls++;
      try { lastEnrollPassword = JSON.parse(body).password || ""; } catch { lastEnrollPassword = ""; }
      res.writeHead(200, { ...headers, "content-type": "application/json" });
      res.end(JSON.stringify({ secret: "TEST-ONLY-SECRET", uri: "otpauth://totp/REGAL%20HOMES%20Admin?secret=TESTONLY" }));
    });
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
const browser = await chromium.launch({ headless: true });
const violations = [];
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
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
      cssLink: !!document.querySelector('link[href*="/assets/regal.css"]')
    }));
    assert.equal(home.heroDisplay, "block");
    assert.equal(home.listingDisplay, "grid");
    assert.equal(home.emptyDisplay, "none");
    assert.equal(home.cssLink, true);
    await page.evaluate(() => document.querySelector(".empty-state").classList.add("is-visible"));
    assert.equal(await page.locator(".empty-state").evaluate(el => getComputedStyle(el).display), "block");
    await page.evaluate(() => document.querySelector(".links")?.classList.add("menu-open"));
    if (viewport.width <= 600) assert.equal(await page.locator(".links").evaluate(el => getComputedStyle(el).display), "flex");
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
  await adminPage.locator("#mfaDisabledControls").waitFor({ state: "visible" });
  await adminPage.locator("#mfaSetupPassword").fill("browser-test-password");
  await adminPage.locator("#mfaStartButton").click();
  await adminPage.locator("#mfaEnrollBox").waitFor({ state: "visible" });
  assert.equal(await adminPage.locator("#mfaSecret").textContent(), "TEST-ONLY-SECRET");
  assert.equal(enrollStartCalls, 1, "MFA enrollment click must call the start API exactly once");
  assert.equal(lastEnrollPassword, "browser-test-password", "MFA enrollment must submit the password field");
  assert.deepEqual(violations, []);
  console.log(JSON.stringify({ status: "passed", viewports: ["1440x900", "390x844"], admin: adminStyles, mfaEnrollmentButton: "passed", enrollStartCalls, cspViolations: violations.length }));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
