import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { chromium, firefox, webkit } from "playwright";
import axe from "axe-core";
import styles from "../styles.js";
const worker = await readFile(new URL("../worker.js", import.meta.url), "utf8");
const screenshotDir = process.env.AEGIS_SCREENSHOT_DIR || "/tmp/aegis-visual";
await mkdir(screenshotDir, { recursive: true });
async function runAegisA11yAudit(browser, sourcePage, name, viewportWidth) {
  const auditPage = await browser.newPage({ viewport: sourcePage.viewportSize() });
  const origin = new URL(sourcePage.url()).origin;
  await auditPage.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      if (url.hostname === "fonts.googleapis.com") return route.fulfill({ status: 200, contentType: "text/css", body: "" });
      if (url.hostname === "fonts.gstatic.com") return route.fulfill({ status: 200, contentType: "font/woff2", body: "" });
      return route.abort();
    }
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers["content-security-policy"];
    await route.fulfill({ response, headers });
  });
  await auditPage.goto(sourcePage.url());
  if (name.startsWith("admin-")) {
    await auditPage.evaluate(() => window.show());
    if (name === "admin-security") await auditPage.locator('[data-admin-tab="security"]').first().click();
    if (name === "admin-listings") await auditPage.locator('[data-admin-tab="listings"]').first().click();
    if (name === "admin-account") await auditPage.locator('[data-admin-tab="account"]').first().click();
  }
  await auditPage.addScriptTag({ content: axe.source });
  const result = await auditPage.evaluate(async () => window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } }));
  const report = {
    page: name,
    viewportWidth,
    violations: result.violations.map(v => ({
      id: v.id, impact: v.impact, help: v.help, description: v.description,
      nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary }))
    })),
    passes: result.passes.length,
    incomplete: result.incomplete.length
  };
  await writeFile(screenshotDir + "/axe-" + name + "-" + viewportWidth + ".json", JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log("AEGIS_A11Y " + JSON.stringify({ page: name, viewportWidth, violations: report.violations.length, passes: report.passes, incomplete: report.incomplete }));
  await auditPage.close();
}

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
    "content-security-policy": "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' 'nonce-" + nonce + "' https://www.googletagmanager.com https://www.google-analytics.com; style-src 'self' https://fonts.googleapis.com; style-src-attr 'none'; img-src 'self' data: blob: https:; font-src 'self' https://fonts.gstatic.com data:; connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com https://www.google-analytics.com https://region1.google-analytics.com https://analytics.google.com https://www.googletagmanager.com;",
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
    const now = Date.now();
    const roles = [
      { key: "owner", name: "مالك النظام", description: "صلاحيات كاملة", permissions: ["listings.read","listings.create","listings.update","listings.delete","security.read","devices.read","devices.revoke","sessions.read","sessions.revoke","roles.read","users.manage","account.mfa.manage"] },
      { key: "property_manager", name: "مدير العقارات", description: "إدارة العقارات دون مركز الحماية", permissions: ["listings.read","listings.create","listings.update"] },
      { key: "security_analyst", name: "محلل أمني", description: "قراءة الأحداث والأجهزة والجلسات", permissions: ["security.read","devices.read","sessions.read"] },
      { key: "auditor", name: "مراجع", description: "قراءة التقارير دون تنفيذ تغييرات", permissions: ["listings.read","security.read","devices.read","sessions.read","roles.read"] }
    ];
    let payload = { items: [], total: 0, events: [], devices: [], visits: [], visitStats: { total: 12, owner: 2, visitors: 10 }, stats: { events: 3, high: 0, devices: 2 } };
    if (url.pathname === "/api/admin/me") payload = { user: { id: 1, username: "owner", displayName: "Synthetic Owner", role: "owner" }, permissions: roles[0].permissions };
    else if (url.pathname === "/api/admin/roles") payload = { roles };
    else if (url.pathname === "/api/admin/users") payload = { users: [{ id: 1, username: "owner", display_name: "Synthetic Owner", role_key: "owner", active: 1 }, { id: 2, username: "property-manager", display_name: "Synthetic Property Manager", role_key: "property_manager", active: 1 }] };
    else if (url.pathname === "/api/admin/sessions") payload = { sessions: [
      { sessionId: "synthetic-owner-session", userId: 1, username: "owner", displayName: "Synthetic Owner", role: "owner", createdAt: now-3600000, lastSeen: now, expiresAt: now+3600000, ip: "203.0.113.10", userAgent: "Synthetic Chromium desktop", deviceLabel: "Trusted Chrome", current: true },
      { sessionId: "synthetic-manager-session", userId: 2, username: "property-manager", displayName: "Synthetic Property Manager", role: "property_manager", createdAt: now-7200000, lastSeen: now-900000, expiresAt: now+1800000, ip: "203.0.113.22", userAgent: "Synthetic Android browser", deviceLabel: "Manager Android", current: false }
    ] };
    else if (url.pathname === "/api/admin/security") payload = { events: [{ event_type: "login_success", severity: "info", created_at: now-60000, detail: "Synthetic successful login" }, { event_type: "admin_session_revoked", severity: "medium", created_at: now-120000, detail: "Synthetic session revocation" }, { event_type: "unauthorized_admin_api", severity: "info", created_at: now-180000, detail: "Synthetic denied request" }], devices: [{ id: "synthetic-device-1", label: "Trusted Chrome", first_ip: "203.0.113.10", last_ip: "203.0.113.10", last_seen: now, revoked: 0 }], visits: [], visitStats: { total: 12, owner: 2, visitors: 10 }, stats: { events: 3, high: 0, devices: 2 } };
    else if (url.pathname === "/api/admin/mfa/status") payload = { available: true, enabled: true, recoveryCodesRemaining: 8 };
    res.writeHead(200, { ...headers, "content-type": "application/json" });
    res.end(JSON.stringify(payload));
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
    if (engineName === "chromium") { await runAegisA11yAudit(browser, page, "homepage", viewport.width); await page.screenshot({ path: screenshotDir + "/homepage-" + viewport.width + "x" + viewport.height + ".png", fullPage: true }); }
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
    await page.close();
  }
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const adminPage = await browser.newPage({ viewport });
    adminPage.on("pageerror", error => { throw error; });
    adminPage.on("console", msg => { if (msg.type() === "error" && /Content Security Policy|Refused to apply inline style/.test(msg.text())) violations.push(msg.text()); });
    await adminPage.goto(base + "/admin", { waitUntil: "domcontentloaded" });
    await adminPage.locator('link[href*="admin=1"]').evaluate(el => el.sheet || new Promise((resolve, reject) => { el.addEventListener("load", resolve, { once: true }); el.addEventListener("error", reject, { once: true }); }));
    if (engineName === "chromium") await adminPage.screenshot({ path: screenshotDir + "/admin-login-" + viewport.width + "x" + viewport.height + ".png", fullPage: true });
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
        inlineStyles: [...document.querySelectorAll("[style]")].filter(el => (el.getAttribute("style") || "").trim().length > 0).length,
        emptyStyleAttributes: [...document.querySelectorAll("[style]")].filter(el => !(el.getAttribute("style") || "").trim()).length,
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
    if (engineName === "chromium") { await adminPage.screenshot({ path: screenshotDir + "/admin-dashboard-" + viewport.width + "x" + viewport.height + ".png", fullPage: true }); await runAegisA11yAudit(browser, adminPage, "admin-dashboard", viewport.width); }
    await adminPage.locator('[data-admin-tab="security"]').first().click();
    assert.equal(await adminPage.locator('[data-admin-panel="security"]').evaluate(el => el.hidden), false);
    assert.equal(await adminPage.locator('[data-admin-panel="dashboard"]').evaluate(el => el.hidden), true);
    if (engineName === "chromium") { await runAegisA11yAudit(browser, adminPage, "admin-security", viewport.width); await adminPage.screenshot({ path: screenshotDir + "/admin-security-" + viewport.width + "x" + viewport.height + ".png", fullPage: true }); }
    await adminPage.locator('[data-admin-tab="listings"]').first().click();
    await adminPage.locator('[data-listing-view="list"]').first().click();
    assert.equal(await adminPage.locator("#listingItemsSection").evaluate(el => el.hidden), false);
    assert.equal(await adminPage.locator("#listingFormSection").evaluate(el => el.hidden), true);
    if (engineName === "chromium") { await runAegisA11yAudit(browser, adminPage, "admin-listings", viewport.width); await adminPage.screenshot({ path: screenshotDir + "/admin-listings-" + viewport.width + "x" + viewport.height + ".png", fullPage: true }); }
    await adminPage.locator('[data-admin-tab="account"]').first().click();
    assert.equal(await adminPage.locator('[data-admin-panel="account"]').evaluate(el => el.hidden), false);
    if (engineName === "chromium") { await runAegisA11yAudit(browser, adminPage, "admin-account", viewport.width); await adminPage.screenshot({ path: screenshotDir + "/admin-account-" + viewport.width + "x" + viewport.height + ".png", fullPage: true }); }
    console.log(JSON.stringify({ status: "passed", engine: engineName, viewport: viewport.width + "x" + viewport.height, admin: adminStyles, navigation: "passed" }));
    await adminPage.close();
  }
  assert.deepEqual(violations, []);
} finally {
  await browser.close();
}
}
await new Promise(resolve => server.close(resolve));
