import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { chromium, firefox, webkit } from "playwright";
import styles from "../styles.js";
const worker = await readFile(new URL("../worker.js", import.meta.url), "utf8");
const homepageSource = await readFile(new URL("../index.html", import.meta.url), "utf8");
const homepage = homepageSource
  .replace(/<script\b[^>]*src=['"]https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-XH92DN378R['"][^>]*><\/script>\s*/i, "")
  .replace(/<script\b[^>]*>[\s\S]*?G-XH92DN378R[\s\S]*?<\/script>\s*/i, "");
if (homepage.includes("G-XH92DN378R")) throw new Error("Browser simulation must not send production analytics.");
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
  if (url.pathname === "/api/admin/rbac/me") {
    res.writeHead(200, { ...headers, "content-type": "application/json" });
    res.end(JSON.stringify({ user: { id: "owner", username: "owner", displayName: "Synthetic Owner", roleId: "owner", roleName: "Owner" }, permissions: ["listings.read", "listings.create", "listings.update", "listings.delete", "security.read", "devices.revoke", "sessions.read", "sessions.revoke", "rbac.read", "users.manage"] }));
    return;
  }
  if (url.pathname === "/api/admin/sessions") {
    const now = Date.now();
    res.writeHead(200, { ...headers, "content-type": "application/json" });
    res.end(JSON.stringify({ sessions: [{ session_id: "visual-session-01", user_id: "owner", created_at: now - 60000, last_seen: now, expires_at: now + 3600000, revoked_at: null, current: true }] }));
    return;
  }
  if (url.pathname === "/api/admin/security") {
    const now = Date.now();
    res.writeHead(200, { ...headers, "content-type": "application/json" });
    res.end(JSON.stringify({ events: [{ id: 1, event_type: "login_success_trusted_device", severity: "info", ip: "127.0.0.1", route: "/api/admin/login", detail: "Synthetic visual-test event", created_at: now, occurrence_count: 1 }], devices: [{ id: 1, label: "Synthetic browser", first_ip: "127.0.0.1", last_ip: "127.0.0.1", first_seen: now - 60000, last_seen: now, revoked: 0, last_city: "Local lab", last_country: "TEST" }], visits: [], visitStats: { total: 0, owner: 0, visitors: 0 }, stats: { events: 1, high: 0, devices: 1 } }));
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
await mkdir("artifacts/ui-audit", { recursive: true });
for (const [engineName, engine] of Object.entries({ chromium, firefox, webkit })) {
const browser = await engine.launch({ headless: true });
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
    const homeInteractions = await page.evaluate(() => {
      const brokenAnchors = [...document.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute("href")).filter(href => href && href !== "#" && !document.getElementById(href.slice(1)));
      const language = document.querySelector("#regal-language-toggle");
      const whatsapp = document.querySelector(".whatsapp-float");
      const langRect = language?.getBoundingClientRect();
      const whatsappRect = whatsapp?.getBoundingClientRect();
      return {
        themeColor: document.querySelector('meta[name="theme-color"]')?.content,
        brokenAnchors,
        langBox: langRect && { left: langRect.left, bottom: langRect.bottom, width: langRect.width, height: langRect.height },
        whatsappBox: whatsappRect && { left: whatsappRect.left, bottom: whatsappRect.bottom, width: whatsappRect.width, height: whatsappRect.height },
        floatingControlsMatch: !!langRect && !!whatsappRect && Math.abs(langRect.width - whatsappRect.width) < 1 && Math.abs(langRect.height - whatsappRect.height) < 1 && Math.abs(langRect.bottom - whatsappRect.bottom) < 1,
        floatingControlsOpposite: !!langRect && !!whatsappRect && langRect.left < innerWidth / 2 && whatsappRect.left > innerWidth / 2
      };
    });
    assert.equal(homeInteractions.themeColor, "#ffffff");
    assert.deepEqual(homeInteractions.brokenAnchors, []);
    assert.equal(homeInteractions.floatingControlsMatch, true, JSON.stringify({ engineName, viewport, homeInteractions }));
    assert.equal(homeInteractions.floatingControlsOpposite, true);
    await page.evaluate(() => {
      document.addEventListener("click", e => {
        const navLink = e.target.closest('.links a[href^="#"]');
        if (navLink) { document.querySelector(".links")?.classList.remove("menu-open"); return; }
        const button = e.target.closest("[data-rh-action]");
        if (!button) return;
        const action = button.getAttribute("data-rh-action");
        if (action === "menu-toggle") document.querySelector(".links")?.classList.toggle("menu-open");
        else if (action === "search-properties") window.filterProperties?.();
        else if (action === "contact-send") window.sendContact?.(button.form);
      });
    });
    if (viewport.width <= 600) {
      await page.locator('[data-rh-action="menu-toggle"]').click();
      assert.equal(await page.locator(".links").evaluate(el => el.classList.contains("menu-open")), true);
      assert.equal(await page.locator(".links").evaluate(el => getComputedStyle(el).display), "flex");
      await page.locator('.links a[href="#properties"]').click();
      assert.equal(await page.locator(".links").evaluate(el => el.classList.contains("menu-open")), false);
    }
    await page.locator("#regal-language-toggle").click();
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    await page.locator("#regal-language-toggle").click();
    assert.equal(await page.locator("html").getAttribute("lang"), "ar");
    await page.evaluate(() => window.sendContact(document.querySelector(".contact-card")));
    assert.equal(await page.locator("#contactName").evaluate(el => el.validity.valueMissing), true);
    await page.locator('[data-rh-action="search-properties"]').click();
    assert.equal(await page.locator(".empty-state").evaluate(el => getComputedStyle(el).display), "block");
    if (engineName === "chromium") await page.screenshot({ path: "artifacts/ui-audit/homepage-" + viewport.width + ".png", fullPage: true });
    await page.close();
  }
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const adminPage = await browser.newPage({ viewport });
    adminPage.on("pageerror", error => { throw error; });
    adminPage.on("console", msg => { if (msg.type() === "error" && /Content Security Policy|Refused to apply inline style/.test(msg.text())) violations.push(msg.text()); });
    await adminPage.goto(base + "/admin", { waitUntil: "domcontentloaded" });
    await adminPage.locator('link[href*="admin=1"]').evaluate(el => el.sheet || new Promise((resolve, reject) => { el.addEventListener("load", resolve, { once: true }); el.addEventListener("error", reject, { once: true }); }));
    await adminPage.evaluate(() => window.show());
    assert.equal(await adminPage.locator(".admin-auth-wrap").evaluate(el => getComputedStyle(el).display), "none");
    assert.notEqual(await adminPage.locator("#app").evaluate(el => getComputedStyle(el).display), "none");
    const adminStyles = await adminPage.evaluate(() => {
      document.querySelector("#app")?.classList.remove("hide");
      const title = document.querySelector("#f textarea[name=title]");
      const description = document.querySelector("#f textarea[name=description]");
      return {
        titleMinHeight: getComputedStyle(title).minHeight,
        descriptionMinHeight: getComputedStyle(description).minHeight,
        descriptionWidth: getComputedStyle(description).width,
        shellDisplay: getComputedStyle(document.querySelector(".admin-shell")).display,
        sidebarDisplay: getComputedStyle(document.querySelector(".admin-sidebar")).display,
        inlineStyles: document.querySelectorAll("[style]").length,
        inlineStyleBlocks: document.querySelectorAll("style").length,
        horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
      };
    });
    assert.equal(adminStyles.titleMinHeight, "125px");
    assert.equal(adminStyles.descriptionMinHeight, "125px");
    assert.ok(parseFloat(adminStyles.descriptionWidth) > 0);
    assert.equal(adminStyles.shellDisplay, viewport.width > 760 ? "grid" : "block");
    assert.equal(adminStyles.inlineStyles, 0);
    assert.equal(adminStyles.inlineStyleBlocks, 0);
    assert.equal(adminStyles.horizontalOverflow, false);
    await adminPage.locator('[data-admin-tab="security"]').first().click();
    assert.equal(await adminPage.locator('[data-admin-panel="security"]').evaluate(el => el.hidden), false);
    assert.equal(await adminPage.locator('[data-admin-panel="dashboard"]').evaluate(el => el.hidden), true);
    assert.equal(await adminPage.locator("#rbacIdentity").count(), 1);
    if (engineName === "chromium") await adminPage.screenshot({ path: "artifacts/ui-audit/admin-security-" + viewport.width + ".png", fullPage: true });
    await adminPage.locator('[data-admin-tab="listings"]').first().click();
    await adminPage.locator('[data-listing-view="list"]').first().click();
    assert.equal(await adminPage.locator("#listingItemsSection").evaluate(el => el.hidden), false);
    assert.equal(await adminPage.locator("#listingFormSection").evaluate(el => el.hidden), true);
    assert.equal(await adminPage.locator("#rbacIdentity").count(), 1);
    assert.equal(await adminPage.locator("#adminSessions").count(), 1);
    if (engineName === "chromium") await adminPage.screenshot({ path: "artifacts/ui-audit/admin-" + viewport.width + ".png", fullPage: true });
    await adminPage.locator('[data-admin-tab="account"]').first().click();
    await adminPage.waitForFunction(() => document.querySelector("#rbacIdentity")?.textContent.includes("Synthetic Owner"));
    assert.equal(await adminPage.locator("#rbacIdentity").isVisible(), true);
    assert.equal(await adminPage.locator("#adminSessions").isVisible(), true);
    assert.equal(await adminPage.locator("#adminSessions .item").count(), 1);
    assert.equal(await adminPage.locator("#rbacPermissions span").count(), 10);
    if (engineName === "chromium") await adminPage.screenshot({ path: "artifacts/ui-audit/admin-account-" + viewport.width + ".png", fullPage: true });
    console.log(JSON.stringify({ status: "passed", engine: engineName, viewport: viewport.width + "x" + viewport.height, admin: adminStyles, navigation: "passed" }));
    await adminPage.close();
  }
  assert.deepEqual(violations, []);
} finally {
  await browser.close();
}
}
await new Promise(resolve => server.close(resolve));
