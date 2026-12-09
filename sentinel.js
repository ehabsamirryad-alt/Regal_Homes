

const SENTINEL_BROWSER_RUN_COOLDOWN_UNTIL = 1796688105673;

export async function runSentinelExperienceReview(env, origin, cached = null) {
  const references = [
    { name: "Cloudflare Browser Run", version: "current documentation", url: "https://developers.cloudflare.com/browser-run/", status: "official" },
    { name: "W3C Web Content Accessibility Guidelines", version: "2.2 Recommendation", url: "https://www.w3.org/TR/WCAG22/", status: "W3C Recommendation" },
    { name: "WAI-ARIA Authoring Practices Guide", version: "living guidance", url: "https://www.w3.org/WAI/ARIA/apg/", status: "W3C guidance" },
    { name: "Google Core Web Vitals", version: "current guidance", url: "https://developers.google.com/search/docs/appearance/core-web-vitals", status: "official" }
  ];
  const futureRoadmap = [
    { priority: "P1", area: "Admin workflows", action: "Run authenticated admin tests in a dedicated test account: MFA enrollment and verification, session lifecycle, and listing create/edit/hide workflows." },
    { priority: "P1", area: "Responsive UX", action: "Review 390px, 768px, 1024px, and 1365px viewports in Arabic RTL and English LTR." },
    { priority: "P2", area: "Accessibility", action: "Review contrast, visible keyboard focus, touch targets, and screen-reader output against WCAG 2.2 AA." },
    { priority: "P2", area: "Performance", action: "Collect privacy-conscious real-user LCP, INP, and CLS measurements with adequate sample size." },
    { priority: "P2", area: "API coverage", action: "Run public listings and protected security API tests only in an isolated environment or with an approved non-mutating test contract." }
  ];
  let targetOrigin = null;
  try { targetOrigin = origin ? new URL(origin).origin : null; } catch {}
  const checkedAt = new Date().toISOString();
  const incomplete = reason => ({
    provider: "Cloudflare Browser Run",
    mode: "single-session-browser-and-read-only-route-verification",
    target_origin: targetOrigin,
    checked_at: checkedAt,
    status: "incomplete",
    pages: [
      { id: "public_mobile", label: "Public website — mobile 390×844", path: "/", viewport: { width: 390, height: 844 }, status: "INCOMPLETE", reason },
      { id: "admin_login_mobile", label: "Admin login — mobile 390×844", path: "/admin", viewport: { width: 390, height: 844 }, status: "INCOMPLETE", reason }
    ],
    route_results: null,
    responsive: [],
    recommendations: [],
    coverage_gaps: [
      "Browser Run did not execute; no new browser or route result is claimed.",
      "Public listings API runtime check is deferred because its rate limiter persists state in Production D1.",
      "Protected security endpoints are deferred because unauthenticated requests can persist security events/rate-limit state and authenticated tests require a dedicated session.",
      "No authenticated login, MFA, CRUD, IDOR/BOLA, or CSRF exploit test was performed."
    ],
    future_roadmap: futureRoadmap,
    references
  });
  if (!targetOrigin || !env.BROWSER || typeof env.BROWSER.script !== "function") {
    return incomplete("browser_run_binding_or_verified_target_unavailable");
  }
  if (Date.now() < SENTINEL_BROWSER_RUN_COOLDOWN_UNTIL) {
    const publicPage = cached?.review?.pages?.find(x => x.id === "public_mobile");
    if (cached?.review && cached.age_ms >= 0 && cached.age_ms < 86400000 &&
        cached.review.target_origin === targetOrigin && publicPage?.status === "PASS") {
      return {
        ...cached.review,
        checked_at: checkedAt,
        evidence_checked_at: cached.review.checked_at || null,
        status: "partial",
        cached_evidence: true,
        cache_source_report_id: cached.report_id || null,
        cache_age_ms: cached.age_ms,
        route_results: null,
        coverage_gaps: [
          ...(cached.review.coverage_gaps || []),
          "Fresh Browser Run calls are deferred until the observed HTTP 429 Retry-After cooldown expires. The public mobile result is reused only as recent evidence; no new route result is claimed."
        ],
        future_roadmap: futureRoadmap,
        references
      };
    }
    return incomplete("browser_run_rate_limit_cooldown_until_" + new Date(SENTINEL_BROWSER_RUN_COOLDOWN_UNTIL).toISOString());
  }

  const browserCode = "async ({ page, context }) => {"
    + "const origin=" + JSON.stringify(targetOrigin) + ";"
    + "await page.setExtraHTTPHeaders({Accept:'*/*'});"
    + "const homeResponse=await page.goto(origin+'/',{waitUntil:'domcontentloaded',timeout:20000});"
    + "const homeHeaders=homeResponse?await homeResponse.allHeaders():{};"
    + "const homeHtml=await page.content();"
    + "const homeTitle=await page.title();"
    + "const homeDom=await page.evaluate(()=>{"
    + "const controls=Array.from(document.querySelectorAll('button,a[href],input,select,textarea,[role=button],[role=link]')).map(el=>{"
    + "const ids=(el.getAttribute('aria-labelledby')||'').split(/\\s+/).filter(Boolean);"
    + "const labelled=ids.map(id=>document.getElementById(id)?.textContent||'').join(' ').trim();"
    + "const labels=el.labels?Array.from(el.labels).map(x=>x.textContent||'').join(' ').trim():'';"
    + "const name=(el.getAttribute('aria-label')||'').trim()||labelled||labels||(el.getAttribute('title')||'').trim()||(el.innerText||el.textContent||'').trim();"
    + "return {role:el.getAttribute('role')||el.tagName.toLowerCase(),name};});"
    + "return {lang:document.documentElement.getAttribute('lang'),dir:document.documentElement.getAttribute('dir'),h1Count:document.querySelectorAll('h1').length,viewportMeta:!!document.querySelector('meta[name=viewport]'),imageCount:document.images.length,imagesWithoutAlt:Array.from(document.images).filter(x=>!x.hasAttribute('alt')).length,controls,stylesheetLink:Array.from(document.querySelectorAll('link[rel=stylesheet]')).some(x=>(x.getAttribute('href')||'').includes('/assets/regal.css?v=3'))};"
    + "});"
    + "const responsive=[];"
    + "for(const viewport of [{width:390,height:844},{width:768,height:1024},{width:1024,height:768},{width:1365,height:900}]){await page.setViewportSize(viewport);const metrics=await page.evaluate(()=>({scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,bodyScrollWidth:document.body?document.body.scrollWidth:0}));responsive.push({...viewport,...metrics,horizontalOverflow:metrics.scrollWidth>metrics.clientWidth+1});}"
    + "await page.setViewportSize({width:390,height:844});"
    + "let publicScreenshot=null;try{const shot=await page.screenshot({type:'jpeg',quality:38});let bin='';for(let i=0;i<shot.length;i++)bin+=String.fromCharCode(shot[i]);publicScreenshot=btoa(bin);}catch{}"
    + "let admin={status:0,title:'',html:'',headers:{},error:null};"
    + "try{const ar=await page.goto(origin+'/admin',{waitUntil:'domcontentloaded',timeout:20000});admin.status=ar?ar.status():0;admin.headers=ar?await ar.allHeaders():{};admin.html=(await page.content()).slice(0,100000);admin.title=await page.title();}catch(e){admin.error=e&&e.name?String(e.name).slice(0,60):'BrowserNavigationError';}"
    + "const get=async(path)=>{try{const r=await context.request.get(origin+path,{timeout:15000,headers:{Accept:'*/*',Cookie:''}});const h=await r.allHeaders();const body=(await r.text()).slice(0,100000);return {path,status:r.status(),content_type:h['content-type']||'',bytes:new TextEncoder().encode(body).length,body,headers:{hsts:h['strict-transport-security']||'',nosniff:h['x-content-type-options']||'',frame:h['x-frame-options']||'',csp:h['content-security-policy']||'',referrer:h['referrer-policy']||'',permissions:h['permissions-policy']||''},retry_after:h['retry-after']||null};}catch(e){return {path,status:0,content_type:'',bytes:0,body:'',headers:{},error:e&&e.name?String(e.name).slice(0,60):'BrowserRequestError'};}};"
    + "const [health,cssPublic,cssAdmin,adminStatus]=await Promise.all([get('/health'),get('/assets/regal.css?v=3'),get('/assets/regal.css?admin=1'),get('/api/admin/status')]);"
    + "let adminStatusJson=null;try{adminStatusJson=JSON.parse(adminStatus.body);}catch{}"
    + "const roles={};for(const c of homeDom.controls){roles[c.role]=(roles[c.role]||0)+1;}"
    + "const adminAuthShell=admin.status===200&&admin.html.includes('REGAL HOMES')&&admin.html.includes('authMsg');"
    + "return {origin,checked_at:new Date().toISOString(),home:{status:homeResponse?homeResponse.status():0,content_type:homeHeaders['content-type']||'',title:homeTitle,html:homeHtml.slice(0,100000),headers:{hsts:homeHeaders['strict-transport-security']||'',nosniff:homeHeaders['x-content-type-options']||'',frame:homeHeaders['x-frame-options']||'',csp:homeHeaders['content-security-policy']||'',referrer:homeHeaders['referrer-policy']||'',permissions:homeHeaders['permissions-policy']||''},dom:homeDom,accessibilityRoles:roles,unnamedControls:homeDom.controls.filter(x=>!x.name).length,screenshot:publicScreenshot},admin:{status:admin.status,title:admin.title,authShell:adminAuthShell,html:admin.html.slice(0,100000),headers:{retry_after:admin.headers['retry-after']||null},error:admin.error},routes:{health,css_public:cssPublic,css_admin:cssAdmin,admin_status:{...adminStatus,body:adminStatus.body.slice(0,4000),json:adminStatusJson}},responsive};"
    + "};";

  let response;
  try {
    response = await env.BROWSER.script(browserCode, { library: "playwright", timeout: 60000, keepAlive: 30000 });
  } catch (error) {
    return incomplete("browser_run_call_failed_" + (error && error.name ? String(error.name).slice(0, 40) : "Error"));
  }
  let payload = null;
  try { payload = await response.json(); } catch {}
  const result = payload && payload.result ? payload.result : payload;
  const sessionId = response?.headers?.get?.("cf-browser-session-id") || null;
  if (sessionId && typeof env.BROWSER.closeSession === "function") {
    try { await env.BROWSER.closeSession(sessionId); } catch {}
  }
  if (!response || response.ok === false || !payload || payload.success === false || !result || !result.home) {
    return incomplete("browser_run_http_" + String(response?.status || 0) + "_or_invalid_result");
  }
  const home = result.home || {};
  const admin = result.admin || {};
  const recommendations = [];
  const addRecommendation = (target, priority, title, evidence, fix, verification) => recommendations.push({
    state: "PROPOSED", classification: "SUSPECTED",
    classification_reason: "Browser heuristic evidence only. Confirm the affected control and user impact manually before treating it as a verified defect.",
    patch_readiness: "NEEDS_EVIDENCE", priority, type: "ux_finding", category: target.category, title,
    location: target.path, file_path: null, line_start: null, line_end: null, column_start: null, column_end: null,
    symbol: null, location_status: "NEEDS_EVIDENCE", snippet: [], source_to_sink: null,
    remediation_location: { file_path: null, note: "Browser-only finding; inspect the rendered DOM and map it to a source location before patching." },
    before_code: "Not available: no source location has been verified.",
    after_code: "Not proposed: confirm the rendered element and source location first.",
    root_cause: evidence, evidence, impact: "Potential usability or accessibility impact; manual validation is required.",
    fix, suggested_code: "Implement only after source mapping and regression review.",
    verification_test: verification, references: { reference_links: references.slice(1, 3) },
    rollback: "No automatic change is applied. Revert a UI patch if browser regression testing shows layout damage or broken user flows."
  });
  const publicFindings = [];
  const publicTarget = { path: "/", category: "Public UI/UX" };
  if (!home.dom?.viewportMeta) { publicFindings.push("Viewport meta tag was not detected."); addRecommendation(publicTarget, "medium", "Add mobile viewport configuration", "The rendered DOM did not expose a viewport meta tag.", "Add width=device-width and initial-scale=1, then retest supported viewports.", "Verify viewport metadata and horizontal overflow at 390px."); }
  if (!home.dom?.lang) { publicFindings.push("Document language is not declared."); addRecommendation(publicTarget, "medium", "Declare the document language", "The html element did not expose a lang attribute.", "Set lang=ar for Arabic pages and lang=en for English-only pages where applicable.", "Verify the html lang attribute and screen-reader pronunciation."); }
  if (Number(home.dom?.h1Count) !== 1) { publicFindings.push("Observed H1 heading count: " + Number(home.dom?.h1Count || 0) + "."); addRecommendation(publicTarget, "medium", "Use a clear page heading hierarchy", "The rendered DOM did not expose exactly one H1.", "Provide one primary H1 and ordered subordinate headings.", "Verify the heading structure in a screen reader."); }
  if (Number(home.dom?.imagesWithoutAlt) > 0) { publicFindings.push("Images missing an alt attribute: " + home.dom.imagesWithoutAlt + "."); addRecommendation(publicTarget, "medium", "Add appropriate image alternative text", "The rendered DOM contains images without an alt attribute.", "Add concise alt text to informative images and empty alt only for decorative images.", "Recheck images with a screen reader."); }
  if (Number(home.unnamedControls) > 0) { publicFindings.push("Interactive controls without a DOM-derived accessible name: " + home.unnamedControls + "."); addRecommendation(publicTarget, "high", "Provide accessible names for interactive controls", "The rendered DOM contains controls without a label, aria-label, labelledby, title, or text name.", "Associate form fields with visible labels and name icon-only controls.", "Verify accessible names in the browser accessibility tree and with a screen reader."); }
  const publicStatus = Number(home.status) >= 200 && Number(home.status) < 300 && String(home.content_type).toLowerCase().includes("text/html") && !!home.title ? "PASS" : (Number(home.status) >= 500 ? "FAIL" : "INCOMPLETE");
  const adminFindings = [];
  const adminStatus = Number(admin.status) >= 200 && Number(admin.status) < 300 && admin.authShell ? "PASS" : (Number(admin.status) >= 500 ? "FAIL" : "INCOMPLETE");
  if (admin.status === 429) adminFindings.push("Admin login shell request was rate-limited; no retry was attempted.");
  const publicScreenshot = typeof home.screenshot === "string" && home.screenshot.length <= 400000 ? home.screenshot : null;
  const pages = [
    { id: "public_mobile", label: "Public website — mobile 390×844", path: "/", viewport: { width: 390, height: 844 }, status: publicStatus, http_status: Number(home.status || 0), title: String(home.title || "").slice(0, 180), html_lang: home.dom?.lang || null, html_dir: home.dom?.dir || null, h1_count: Number(home.dom?.h1Count || 0), viewport_meta: !!home.dom?.viewportMeta, image_count: Number(home.dom?.imageCount || 0), images_without_alt: Number(home.dom?.imagesWithoutAlt || 0), accessibility_roles: home.accessibilityRoles || {}, unnamed_interactive_controls: Number(home.unnamedControls || 0), screenshot_captured: !!home.screenshot, screenshot_omitted_for_size: !!home.screenshot && !publicScreenshot, screenshot_base64: publicScreenshot, findings: publicFindings },
    { id: "admin_login_mobile", label: "Admin login — mobile 390×844", path: "/admin", viewport: { width: 390, height: 844 }, status: adminStatus, http_status: Number(admin.status || 0), title: String(admin.title || "").slice(0, 180), screenshot_captured: false, findings: adminFindings, retry_after: admin.headers?.retry_after || null }
  ];
  const routeResults = { home: { status: Number(home.status || 0), content_type: home.content_type || "", stylesheet_link: !!home.dom?.stylesheetLink, headers: home.headers || {} }, admin_page: { status: Number(admin.status || 0), auth_shell: !!admin.authShell, retry_after: admin.headers?.retry_after || null }, ...(result.routes || {}) };
  const responsive = Array.isArray(result.responsive) ? result.responsive : [];
  const overflow = responsive.filter(x => x.horizontalOverflow);
  const coverageGaps = [
    "Public listings API runtime testing is deferred because its handler writes rate-limit state and may populate translation cache in Production D1.",
    "Protected security report and Cloudflare bridge endpoints were not called; their runtime authorization checks require a dedicated authenticated test context and can persist rate-limit/security telemetry.",
    "No authenticated login, MFA, CRUD, IDOR/BOLA, or CSRF exploit test was performed.",
    "DOM-derived accessible-name checks are a heuristic, not a complete accessibility-tree or WCAG 2.2 AA conformance audit.",
    "Contrast, touch-target geometry, keyboard-only navigation, and field Core Web Vitals require dedicated tests."
  ];
  if (admin.status === 429) coverageGaps.push("Admin login page returned HTTP 429. Retry-After was recorded and no retry was attempted.");
  if (overflow.length) addRecommendation({ path: "/", category: "Responsive UX" }, "medium", "Resolve horizontal overflow at tested breakpoints", "Horizontal overflow was detected at: " + overflow.map(x => x.width + "px").join(", "), "Adjust responsive container and navigation sizing without weakening the RTL layout.", "Repeat all four viewport measurements and require scrollWidth <= clientWidth + 1.");
  const allPagePass = pages.every(x => x.status === "PASS");
  return {
    provider: "Cloudflare Browser Run",
    mode: "single-session-browser-and-read-only-route-verification",
    target_origin: targetOrigin,
    checked_at: result.checked_at || checkedAt,
    status: allPagePass && !overflow.length ? "partial" : (pages.some(x => x.status === "PASS") ? "partial" : "incomplete"),
    pages,
    route_results: routeResults,
    responsive,
    recommendations,
    coverage_gaps: coverageGaps,
    future_roadmap: futureRoadmap,
    references,
    evidence_policy: "A route is PASS only when the Browser Run response and its expected contract are both verified. Deferred or rate-limited routes remain INCOMPLETE."
  };
}


export async function runSentinelDailyReport(env, runType = 'daily', probeOrigin = null) {
  const startedAt = Date.now(), reportId = crypto.randomUUID();
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(startedAt));
  const reportDate = parts.find(x => x.type === 'year').value + '-' + parts.find(x => x.type === 'month').value + '-' + parts.find(x => x.type === 'day').value;
  const checks = [], findings = [], errors = [], inventory = {}, summary = {}, hashes = {}, recommendations = [];
  const addCheck = (name, ok, detail, extra = {}) => { const status = typeof ok === 'string' ? ok : (ok ? 'PASS' : 'FAIL'); checks.push({ name, status, ok: status === 'PASS', detail: String(detail || ''), ...extra }); };
  const err = e => ({ name: e && e.name ? String(e.name).slice(0, 60) : 'Error', status: Number(e && e.status || 0) || null });
  const all = async (sql, params = []) => { let q = env.DB.prepare(sql); if (params.length) q = q.bind(...params); return (await q.all()).results || []; };
  const first = async (sql, params = []) => { let q = env.DB.prepare(sql); if (params.length) q = q.bind(...params); return await q.first(); };
  if (!env.DB) throw new Error('D1 binding unavailable');
  if (runType === 'daily') { const prior = await first("SELECT id FROM sentinel_daily_reports WHERE report_date=? AND run_type='daily' LIMIT 1", [reportDate]); if (prior) return { ok: true, skipped: true, reason: 'daily_report_already_exists', id: prior.id, report_date: reportDate }; }
  const token = (env["REGAL-STAGING-D1-READ"]||env.CLOUDFLARE_AUDIT_TOKEN), account = env.SENTINEL_ACCOUNT_ID || '42eb84cda28788392a3b38a684fd16cb', worker = env.SENTINEL_WORKER_NAME || 'www', dbId = env.SENTINEL_DATABASE_ID || '5822c8df-b109-411d-9832-e8ddfaab24cf';
  const cfRead = async path => {
    if (!token) throw Object.assign(new Error('audit_token_missing'), { status: 0 });
    const response = await fetch('https://api.cloudflare.com/client/v4' + path, { method: 'GET', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
    const contentType = response.headers.get('content-type') || '', body = await response.text();
    if (!response.ok) throw Object.assign(new Error('cloudflare_api_http_' + response.status), { status: response.status });
    if (contentType.includes('multipart/form-data')) return { __multipart: true, contentType, raw: body };
    let parsed; try { parsed = JSON.parse(body); } catch { throw Object.assign(new Error('cloudflare_api_invalid_json'), { status: response.status }); }
    if (parsed && parsed.success === false) throw Object.assign(new Error('cloudflare_api_unsuccessful'), { status: response.status });
    return parsed && Object.prototype.hasOwnProperty.call(parsed, 'result') ? parsed.result : parsed;
  };
  const collect = async (name, fn) => { try { const value = await fn(); inventory[name] = value; addCheck(name, true, 'Collected'); return value; } catch (e) { errors.push({ source: name, ...err(e) }); addCheck(name, false, err(e).name + (err(e).status ? ' HTTP ' + err(e).status : '')); return null; } };
  addCheck('audit_secret_bound', !!token, token ? 'Read-only audit secret available' : 'REGAL-STAGING-D1-READ or legacy CLOUDFLARE_AUDIT_TOKEN missing');
  await collect('d1_time_travel_bookmark', async () => { const checkedAt=Date.now(); try { const data=await cfRead('/accounts/'+account+'/d1/database/'+dbId+'/time_travel/bookmark'); const bookmark=String(data?.bookmark||''); if(!bookmark) throw new Error('d1_time_travel_bookmark_missing'); await env.DB.prepare("INSERT INTO sentinel_backup_status(id,kind,status,workflow,run_id,run_attempt,bookmark,verified_at,run_url,detail_json) VALUES(?,?,?,?,?,?,?,?,?,?)").bind('d1-time-travel-report-'+reportId,'d1_time_travel_bookmark','PASS','Sentinel report read-only verification','report-'+reportId,1,bookmark,checkedAt,'https://developers.cloudflare.com/d1/reference/time-travel/',JSON.stringify({source:'Cloudflare D1 Time Travel API',verified:true,trigger:runType,checked_at:checkedAt})).run(); return {status:'PASS',bookmark,verified_at:checkedAt}; } catch(error) { await env.DB.prepare("INSERT INTO sentinel_backup_status(id,kind,status,workflow,run_id,run_attempt,bookmark,verified_at,run_url,detail_json) VALUES(?,?,?,?,?,?,?,?,?,?)").bind('d1-time-travel-report-'+reportId,'d1_time_travel_bookmark','FAIL','Sentinel report read-only verification','report-'+reportId,1,null,checkedAt,'https://developers.cloudflare.com/d1/reference/time-travel/',JSON.stringify({source:'Cloudflare D1 Time Travel API',verified:false,trigger:runType,error:err(error)})).run(); throw error; } });
  const source = await collect('deployed_source', async () => {
    const part = await cfRead('/accounts/' + account + '/workers/scripts/' + worker + '/content/v2');
    if (!part || !part.__multipart) throw new Error('source_not_multipart');
    const bm = part.contentType.match(/boundary="?([^";]+)"?/i); if (!bm) throw new Error('multipart_boundary_missing');
    const modules = [];
    for (const chunk of part.raw.split('--' + bm[1])) {
      const fm = chunk.match(/filename="([^"]+)"/); if (!fm) continue;
      const end = chunk.indexOf('\r\n\r\n'); if (end < 0) continue;
      const name = fm[1], code = chunk.slice(end + 4).replace(/\r\n$/, '');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
      const sha = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
      hashes[name] = sha; modules.push({ name, bytes: new TextEncoder().encode(code).length, sha256: sha, workerShieldEnforcement: name==='worker.js' && code.includes('REGAL_WORKER_SHIELD_V1') && code.includes('SELECT ip_hash,ip_address,expires_at,reason,source FROM sentinel_firewall_blocks'), localTranslationGlossary: name==='translations.mjs' && code.includes('GLOSSARY_AR') && code.includes('GLOSSARY_EN') && code.includes('export async function translateText') && !code.includes('env.AI') && !code.includes('AI.run') && !code.includes('fetch(') });
      const lines = code.split(/\r?\n/), rules = [
        { id: 'hardcoded-credential', severity: 'critical', category: 'Secrets management', confidence: 'high', cwe: 'CWE-798', fix: 'Rotate exposed credentials and load secrets only from Worker secret bindings.', re: /(?:api[_-]?key|client[_-]?secret|password|access[_-]?token|private[_-]?key)\s*[:=]\s*["'][A-Za-z0-9_\/+.-]{16,}["']/i },
        { id: 'ssrf-user-controlled-fetch', severity: 'high', category: 'SSRF / access control', confidence: 'review', cwe: 'CWE-918', fix: 'Allowlist fetch destinations; block private, loopback, link-local and metadata addresses.', re: /\bfetch\s*\(\s*(?:url|target|input|destination|userUrl|targetUrl)\s*[,)]/i },
        { id: 'open-redirect', severity: 'medium', category: 'Access control', confidence: 'review', cwe: 'CWE-601', fix: 'Use fixed redirect destinations or an exact same-origin allowlist.', re: /(?:location(?:\.href)?\s*=|Location["']?\s*[:,=])\s*(?:request|req|url|params|body|input)\b/i },
        { id: 'weak-security-randomness', severity: 'high', category: 'Cryptographic failures', confidence: 'review', cwe: 'CWE-330', fix: 'Use crypto.getRandomValues or crypto.randomUUID for security tokens.', re: /Math\.random\s*\(/ },
        { id: 'weak-hash-algorithm', severity: 'high', category: 'Cryptographic failures', confidence: 'review', cwe: 'CWE-327', fix: 'Use SHA-256 or stronger for integrity and a password-specific KDF; TOTP HMAC-SHA1 is excluded.', re: /(?:createHash|digest|subtle\.digest)\s*\(\s*["'](?:md5|sha-1|sha1)["']/i },
        { id: 'prototype-pollution', severity: 'high', category: 'Input handling', confidence: 'review', cwe: 'CWE-1321', fix: 'Validate object keys and avoid merging untrusted objects into ordinary prototypes.', re: /Object\.assign\s*\(\s*\{\s*\}\s*,\s*(?:body|input|data|payload|req)/i },
        { id: 'unsafe-dynamic-regex', severity: 'medium', category: 'Denial of service', confidence: 'review', cwe: 'CWE-1333', fix: 'Bound input length and avoid attacker-controlled regular-expression patterns.', re: /new\s+RegExp\s*\([^)]*(?:request|input|query|params|body)/i },
        { id: 'jwt-none-algorithm', severity: 'critical', category: 'Authentication failures', confidence: 'high', cwe: 'CWE-345', fix: 'Reject unsigned JWTs and explicitly allow only approved signature algorithms.', re: /(?:alg|algorithm)\s*[:=]\s*["']none["']/i },
        { id: 'stack-trace-disclosure', severity: 'medium', category: 'Error handling', confidence: 'review', cwe: 'CWE-209', fix: 'Return generic client errors and keep stack traces in protected server logs.', re: /return\s+(?:new\s+Response|j)\s*\(\s*\{[^}]{0,200}\b(?:e|err|error)\.stack\b/i },

        { id: 'dynamic-code-eval', severity: 'high', re: /\beval\s*\(/ },
        { id: 'function-constructor', severity: 'high', re: /\bnew\s+Function\s*\(/ },
        { id: 'document-write', severity: 'high', re: /\bdocument\.write\s*\(/ },
        { id: 'html-dom-sink', severity: 'info', re: /(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(/ },
        { id: 'dynamic-sql-prepare', severity: 'high', re: /\.prepare\s*\(\s*[^"')]*\+/ },
        { id: 'wildcard-cors', severity: 'high', re: /access-control-allow-origin.{0,30}\*/i }
      ];
      for (let n = 0; n < lines.length && findings.length < 250; n++) for (const rule of rules) {
        const match=rule.re.exec(lines[n]);
        if(!match || (name==='sentinel.js' && (lines[n].includes('re: /') || lines[n].includes('category:') || lines[n].includes('rule.re.test(lines[n])') || (rule.id==='unsafe-dynamic-regex' && lines[n].includes("'unsafe-dynamic-regex':{root:")))) || (rule.id==='wildcard-cors' && lines[n].includes('wildcard-cors')) || (rule.id==='html-dom-sink' && lines[n].includes("innerHTML='';"))) continue;
        const line=lines[n].trim(),redact=/password|secret|token|api[_-]?key|private[_-]?key/i.test(line),columnStart=match.index+1,columnEnd=match.index+match[0].length+1,snippetStart=Math.max(0,n-5);
        const snippet=lines.slice(snippetStart,Math.min(lines.length,n+6)).map((v,i)=>({line:snippetStart+i+1,text:/password|secret|token|api[_-]?key|private[_-]?key/i.test(v)?'[redacted]':v.slice(0,300)}));
        const fingerprint=[name,rule.id,lines[n].replace(/\s+/g,' ').trim(),match[0]].join('|'),stableId='F-'+Array.from(fingerprint).reduce((h,ch)=>((h*31+ch.charCodeAt(0))>>>0).toString(16),'').slice(0,12);
        findings.push({id:stableId,fingerprint,severity:rule.severity,rule:rule.id,category:rule.category||'Code review',confidence:rule.confidence||'review',cwe:rule.cwe||null,recommendation:rule.fix||'Review this location manually against secure coding guidance.',file:name,file_path:name,line:n+1,line_start:n+1,line_end:n+1,column_start:columnStart,column_end:columnEnd,symbol:null,location_status:'APPROXIMATE_STATIC_MATCH',snippet,evidence:redact?'[credential-like line redacted]':line.slice(0,220),source_to_sink:null,remediation_location:{file_path:name,line_start:n+1,note:'Static match offset; function/source-to-sink tracing is not proven.'}});
      }
    }
    if (!modules.length) throw new Error('no_source_modules_parsed');
    return { moduleCount: modules.length, totalBytes: modules.reduce((n, x) => n + x.bytes, 0), modules };
  });
  if (source) addCheck('sha256_hashes', Object.values(hashes).length === source.moduleCount && Object.values(hashes).every(x => /^[a-f0-9]{64}$/.test(x)), 'SHA-256 calculated for deployed modules');
  const shieldModule=source?.modules?.find(x=>x.name==='worker.js');
  addCheck('worker_shield_middleware',!!shieldModule?.workerShieldEnforcement,shieldModule?.workerShieldEnforcement?'D1-backed Worker Shield middleware is present in the deployed worker source':'Worker Shield middleware is missing or not verifiable');
  const backupEvidence=await collect('backup_recovery_evidence',async()=>{const rows=await all("SELECT kind,status,verified_at,run_url,artifact_name,artifact_bytes,artifact_sha256,bookmark FROM sentinel_backup_status ORDER BY verified_at DESC LIMIT 15");const latestBackup=rows.find(x=>x.kind==='encrypted_offsite_backup')||null,latestRestore=rows.find(x=>x.kind==='isolated_restore_drill')||null,latestTimeTravel=rows.find(x=>x.kind==='d1_time_travel_bookmark')||null,age=Date.now()-345600000;return {latestBackup,latestRestore,latestTimeTravel,backupFresh:!!latestBackup&&latestBackup.status==='PASS'&&Number(latestBackup.verified_at)>=age&&Number(latestBackup.artifact_bytes)>0&&/^[a-f0-9]{64}$/i.test(String(latestBackup.artifact_sha256||'')),restoreFresh:!!latestRestore&&latestRestore.status==='PASS'&&Number(latestRestore.verified_at)>=age&&!!latestBackup&&latestRestore.artifact_sha256===latestBackup.artifact_sha256,timeTravelFresh:!!latestTimeTravel&&latestTimeTravel.status==='PASS'&&Number(latestTimeTravel.verified_at)>=age,records:rows.length}});
  addCheck('encrypted_backup_fresh',!!backupEvidence?.backupFresh,backupEvidence?.latestBackup?'Latest encrypted snapshot '+backupEvidence.latestBackup.status+' · '+backupEvidence.latestBackup.artifact_name:'No encrypted backup evidence in Sentinel');
  addCheck('isolated_restore_fresh',!!backupEvidence?.restoreFresh,backupEvidence?.latestRestore?'Latest isolated restore '+backupEvidence.latestRestore.status+' · '+backupEvidence.latestRestore.artifact_name:'No isolated restore evidence in Sentinel');
  addCheck('backup_artifact_sha256_verified',!!backupEvidence?.backupFresh&&!!backupEvidence?.restoreFresh,'Encrypted snapshot has a 64-character SHA-256, non-zero size, and the restore drill references the same exact file hash');
  addCheck('d1_time_travel_bookmark_fresh',!!backupEvidence?.timeTravelFresh,backupEvidence?.latestTimeTravel?'Latest D1 recovery bookmark '+backupEvidence.latestTimeTravel.status:'No recent D1 Time Travel bookmark evidence');
  await collect('worker_settings', async () => { const x = await cfRead('/accounts/' + account + '/workers/scripts/' + worker + '/settings'); return { compatibility_date: x.compatibility_date, observability: x.observability || null, bindings: (x.bindings || []).map(b => ({ name: b.name, type: b.type, database_id: b.database_id || undefined })) }; });
  await collect('deployment_metadata', async () => { const x = await cfRead('/accounts/' + account + '/workers/scripts/' + worker + '/deployments'), list = x.deployments || x, latest = Array.isArray(list) ? list[0] : list, versions = latest && latest.versions || [], active = versions.find(v => Number(v.percentage) > 0) || versions[0] || {}; return { deployment_id: latest && latest.id || null, created_on: latest && latest.created_on || null, version_id: active.version_id || latest && latest.version_id || null, traffic_percentage: active.percentage ?? null }; });
  await collect('worker_subdomain_metadata', async () => { const x = await cfRead('/accounts/' + account + '/workers/subdomain'); return { subdomain: x && x.subdomain || null }; });

  await collect('observability_issues', async () => {
    const x = await cfRead('/accounts/' + account + '/workers/observability/issues?service=' + worker + '&perPage=50&page=1');
    const list = x.issues || x.data || (Array.isArray(x) ? x : []);
    return {
      count: Array.isArray(list) ? list.length : 0,
      issues: (Array.isArray(list) ? list : []).slice(0, 50).map(v => ({
        title: v.title || v.name || v.message || 'Cloudflare issue',
        type: v.type || null,
        severity: v.severity || v.level || null,
        status: v.status || null,
        count: Number(v.count || 0),
        last_observed: Number(v.lastObserved || v.last_observed || v.timestamp || v.created_at || 0),
        created: Number(v.created || v.created_at || 0),
        updated: Number(v.updated || v.updated_at || 0)
      }))
    };
  });

  await collect('production_d1_metadata', async () => { const x = await cfRead('/accounts/' + account + '/d1/database/' + dbId), d = x && (x.result || x); return { name: d.name || null, uuid: d.uuid || null, version: d.version || null, num_tables: d.num_tables ?? null, file_size: d.file_size ?? null }; });
  const now = Date.now(), since = now - 86400000, isoSince = new Date(since).toISOString();

  let cloudflareUsage = null;
  try {
    const usage = await cfRead('/accounts/' + account + '/workers/observability/usage?from=' + since + '&to=' + now + '&tz=Africa%2FCairo');
    const breakdown = Array.isArray(usage.breakdown) ? usage.breakdown.filter(x => x.service === worker) : [];
    cloudflareUsage = {
      from: since, to: now, total_events: Number(usage.events || 0),
      worker_events: breakdown.filter(x => x.dataset === 'cloudflare-workers').reduce((n, x) => n + Number(x.count || 0), 0),
      real_time_issue_events: breakdown.filter(x => x.dataset === 'real-time-issues').reduce((n, x) => n + Number(x.count || 0), 0),
      breakdown: breakdown.slice(0, 50)
    };
    inventory.cloudflare_observability_usage = cloudflareUsage;
    addCheck('cloudflare_observability_usage', true, 'Cloudflare Workers Observability returned ' + cloudflareUsage.worker_events + ' Worker events and ' + cloudflareUsage.real_time_issue_events + ' real-time issue events for the last 24 hours');
  } catch (error) {
    errors.push({ source: 'cloudflare_observability_usage', ...err(error) });
    addCheck('cloudflare_observability_usage', 'INCOMPLETE', 'Observability usage endpoint could not be read; issue feed and Worker logs remain separate evidence sources');
  }
  const observabilityConfig = inventory.worker_settings?.observability || {};
  const observabilityReady = observabilityConfig.enabled === true && observabilityConfig.logs?.enabled === true && observabilityConfig.issues?.enabled === true;
  addCheck('observability_configuration', observabilityReady ? true : 'INCOMPLETE',
    observabilityReady ? 'Worker Observability, persisted logs, and real-time issue detection are enabled' : 'One or more Worker Observability controls could not be verified',
    { logs_enabled: observabilityConfig.logs?.enabled === true, invocation_logs: observabilityConfig.logs?.invocation_logs === true, logs_persisted: observabilityConfig.logs?.persist === true, issues_enabled: observabilityConfig.issues?.enabled === true, traces_enabled: observabilityConfig.traces?.enabled === true });
  const aiBinding = (inventory.worker_settings?.bindings || []).find(x => x.name === 'AI' && x.type === 'ai') || null;
  const translationModule = source?.modules?.find(x => x.name === 'translations.mjs') || null;
  const translationModulePresent = !!translationModule;
  const localTranslationOnly = !!translationModule?.localTranslationGlossary && !aiBinding;
  const aiCheckStatus = localTranslationOnly || (!aiBinding && !translationModulePresent) ? true : 'INCOMPLETE';
  addCheck('ai_dependency_inventory', aiCheckStatus, localTranslationOnly ? 'Workers AI binding removed; translations.mjs verified as a local Arabic-English glossary with no AI.run or external translation API.' : (!aiBinding && !translationModulePresent ? 'No Workers AI binding or translation-module dependency is present.' : 'AI binding or translation module requires manual dependency review.'), { classification: localTranslationOnly ? 'NO_AI_DEPENDENCY_LOCAL_TRANSLATION' : 'DEPENDENCY_INTEGRITY_REVIEW', binding_present: !!aiBinding, translation_module_present: translationModulePresent, local_translation_verified: localTranslationOnly, binding_name: aiBinding?.name || null, usage: localTranslationOnly ? 'local glossary only' : 'not verified', model: null, recommended_action: localTranslationOnly ? 'KEEP_LOCAL_TRANSLATION' : 'REVIEW_WITHOUT_AUTOMATIC_REMOVAL', references: [{ name: 'Cloudflare Workers AI Bindings', url: 'https://developers.cloudflare.com/workers-ai/configuration/bindings/', relevance: 'Reference only if an AI binding is later introduced.' }, { name: 'Cloudflare Workers Bindings', url: 'https://developers.cloudflare.com/workers/runtime-apis/bindings/', relevance: 'Explains explicit platform capability bindings.' }] });
  const issueRows = inventory.observability_issues?.issues || [];
  const activeIssueRows = issueRows.filter(x => x.status === 'active');
  const deploymentTime = Date.parse(inventory.deployment_metadata?.created_on || '') || 0;
  const postDeploymentIssues = activeIssueRows.filter(x => Number(x.last_observed || 0) > deploymentTime);
  if (!activeIssueRows.length) {
    addCheck('observability_active_issues', true, 'No active Cloudflare issue groups are currently reported');
  } else if (postDeploymentIssues.length) {
    addCheck('observability_active_issues', 'FAIL', postDeploymentIssues.length + ' active issue group(s) have occurrences after the current Worker deployment', { active_issue_groups: activeIssueRows.length, post_deployment_issue_groups: postDeploymentIssues.length });
  } else {
    addCheck('observability_active_issues', 'INCOMPLETE', activeIssueRows.length + ' historical issue group(s) remain active in Cloudflare; their latest occurrences predate the current Worker deployment and require review before resolution', { active_issue_groups: activeIssueRows.length, post_deployment_issue_groups: 0, deployment_created_on: inventory.deployment_metadata?.created_on || null });
  }

  await collect('security_events', async () => ({ last_24h_by_severity: await all("SELECT severity,COUNT(*) AS count FROM security_events WHERE created_at>? GROUP BY severity", [since]), latest: await all("SELECT event_type,severity,route,detail,created_at FROM security_events WHERE created_at>? ORDER BY created_at DESC LIMIT 500", [since]) }));
  await collect('security_ai_reports', async () => await all("SELECT risk_level,summary,recommendations,events_count,created_at FROM security_ai_reports WHERE created_at>? ORDER BY created_at DESC LIMIT 200", [since]));
  await collect('admin_sessions', async () => await first("SELECT COUNT(*) AS total,SUM(CASE WHEN expires_at>? THEN 1 ELSE 0 END) AS active,SUM(CASE WHEN expires_at>? AND mfa_verified=1 THEN 1 ELSE 0 END) AS mfa_verified FROM admin_sessions", [now, now]));
  await collect('mfa_status', async () => await first("SELECT enabled,created_at,updated_at FROM admin_mfa_config WHERE id=1"));
  await collect('login_protection', async () => ({ admin: await first("SELECT COUNT(*) AS total,SUM(CASE WHEN blocked_until>? THEN 1 ELSE 0 END) AS blocked FROM admin_login_attempts", [now]), legacy: await first("SELECT COUNT(*) AS total FROM login_attempts"), api_rate_limits: await (async()=>{const auth=await first("SELECT COUNT(*) AS buckets FROM api_rate_limits"),app=await first("SELECT COUNT(*) AS buckets FROM app_api_rate_limits");return {buckets:Number(auth?.buckets||0)+Number(app?.buckets||0),auth_buckets:Number(auth?.buckets||0),app_buckets:Number(app?.buckets||0)}})() }));
  await collect('trusted_devices', async () => await all("SELECT id,label,first_seen,last_seen,revoked,first_city,last_city,last_region,last_country FROM trusted_devices ORDER BY last_seen DESC LIMIT 100"));
  await collect('public_visits', async () => ({ last_24h: await first("SELECT COUNT(*) AS count FROM public_page_visits WHERE visited_at>?", [since]), latest: await all("SELECT page_path,visited_at,city,region,country FROM public_page_visits WHERE visited_at>? ORDER BY visited_at DESC LIMIT 500", [since]) }));
  await collect('listing_change_history', async () => await all("SELECT id,listing_id,operation,before_json,after_json,changed_at,source_route FROM sentinel_admin_change_log WHERE changed_at>? ORDER BY changed_at DESC LIMIT 500", [since]));
  await collect('listing_activity', async () => ({ totals: await first("SELECT COUNT(*) AS total,SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) AS published,SUM(CASE WHEN status<>'published' THEN 1 ELSE 0 END) AS nonpublished,SUM(CASE WHEN updated_at>=? THEN 1 ELSE 0 END) AS updated_last_24h FROM listings", [isoSince]), recent_updates: await all("SELECT id,title,status,updated_at FROM listings WHERE updated_at>=? ORDER BY updated_at DESC LIMIT 50", [isoSince]) }));
  await collect('admin_security_settings', async () => await all("SELECT setting_key,setting_value FROM admin_settings WHERE setting_key IN ('security_maintenance_last_run','security_ai_count','password_recovery_enabled')"));
  const subdomainInfo = inventory.worker_subdomain_metadata || null;
  let configuredSiteOrigin = null; try { configuredSiteOrigin = env.SENTINEL_SITE_ORIGIN ? new URL(env.SENTINEL_SITE_ORIGIN).origin : null; } catch {}
  const expectedHost = configuredSiteOrigin ? new URL(configuredSiteOrigin).hostname.toLowerCase() : (env.SENTINEL_EXPECTED_HOST ? String(env.SENTINEL_EXPECTED_HOST).toLowerCase() : (subdomainInfo && subdomainInfo.subdomain ? worker + '.' + String(subdomainInfo.subdomain).toLowerCase() + '.workers.dev' : null));
  let candidateOrigin = null; try { candidateOrigin = configuredSiteOrigin || (probeOrigin ? new URL(probeOrigin).origin : (expectedHost ? 'https://' + expectedHost : null)); } catch {}
  const candidateHost = candidateOrigin ? new URL(candidateOrigin).hostname.toLowerCase() : '';
  const targetMatches = !!expectedHost && candidateHost === expectedHost && candidateOrigin.startsWith('https://');
  const originSource = configuredSiteOrigin ? 'configured_site_origin' : (probeOrigin ? 'inbound_request_origin' : 'verified_cloudflare_workers_subdomain');
  addCheck('probe_target_hostname', targetMatches, targetMatches ? ('Target matches published Worker hostname: ' + candidateHost) : ('Target does not match Cloudflare Workers subdomain metadata; expected ' + (expectedHost || 'unavailable') + ', received ' + (candidateHost || 'unavailable')));


  let cachedExperienceReview = null;
  if (Date.now() < SENTINEL_BROWSER_RUN_COOLDOWN_UNTIL) {
    try {
      const previousReport = await first("SELECT id,inventory_json,summary_json,completed_at FROM sentinel_daily_reports ORDER BY started_at DESC LIMIT 1");
      if (previousReport) {
        const previousInventory = JSON.parse(previousReport.inventory_json || "{}");
        const previousSummary = JSON.parse(previousReport.summary_json || "{}");
        const previousReview = previousSummary.experience_review;
        const previousModules = previousInventory.deployed_source?.modules || [];
        const currentModules = source?.modules || [];
        const samePublicRuntime = ["worker.js", "styles.js"].every(name => {
          const oldModule = previousModules.find(x => x.name === name);
          const currentModule = currentModules.find(x => x.name === name);
          return !!oldModule?.sha256 && oldModule.sha256 === currentModule?.sha256;
        });
        const ageMs = Date.now() - Date.parse(previousReview?.checked_at || "");
        const publicPassed = previousReview?.pages?.some(x => x.id === "public_mobile" && x.status === "PASS");
        if (samePublicRuntime && ageMs >= 0 && ageMs < 86400000 && previousReview?.target_origin === candidateOrigin && publicPassed) {
          cachedExperienceReview = { review: previousReview, report_id: previousReport.id, age_ms: ageMs };
        }
      }
    } catch {}
  }
  const experienceReview = await runSentinelExperienceReview(env, targetMatches ? candidateOrigin : null, cachedExperienceReview);
  summary.experience_review = experienceReview;
  if (experienceReview.cached_evidence) {
    addCheck('browser_run_capacity', 'INCOMPLETE', 'Browser Run API is in its observed HTTP 429 Retry-After cooldown until ' + new Date(SENTINEL_BROWSER_RUN_COOLDOWN_UNTIL).toISOString() + '; recent public evidence is reused and no new session is opened');
  } else if ((experienceReview.pages || []).some(x => x.id === 'public_mobile' && x.status === 'PASS')) {
    addCheck('browser_run_capacity', true, 'A Browser Run session completed and returned a public mobile result');
  } else {
    addCheck('browser_run_capacity', 'INCOMPLETE', 'Browser Run did not return a verifiable public mobile result; no PASS is inferred');
  }
  await collect('public_site_health', async () => {
    const origin = targetMatches ? candidateOrigin : null;
    const review = experienceReview || {};
    const routes = review.route_results || null;
    const publicPage = (review.pages || []).find(x => x.id === 'public_mobile') || null;
    const adminPage = (review.pages || []).find(x => x.id === 'admin_login_mobile') || null;
    const routeNames = ['health_root','health_health','health_admin','health_listings_api','site_styles_link','site_styles_delivery','admin_styles_delivery','http_security_headers','admin_status_unauthenticated','access_control_sentinel_reports','access_control_bridge'];
    if (!targetMatches) {
      for (const name of routeNames) addCheck(name, 'INCOMPLETE', 'Not tested: configured target hostname did not match the published Worker hostname');
      return { origin: candidateOrigin, expected_host: expectedHost, origin_source: originSource, target_matches: false, provider: review.provider || 'Cloudflare Browser Run', results: [], route_contracts: {} };
    }
    if (!routes) {
      if (publicPage?.status === 'PASS') {
        addCheck('health_root', true, 'Recent Browser Run public mobile snapshot reused from report ' + String(review.cache_source_report_id || 'previous report') + '; no new browser request was made during the active Retry-After cooldown', { evidence_source: 'cached_browser_run', evidence_checked_at: review.evidence_checked_at || review.checked_at || null, cache_age_ms: review.cache_age_ms || null });
      } else {
        addCheck('health_root', 'INCOMPLETE', 'Browser Run is temporarily rate-limited; no new homepage request was sent and no external route result is claimed');
      }
      for (const name of routeNames.filter(x => x !== 'health_root')) {
        const detail = name === 'health_listings_api'
          ? 'Deferred: this GET handler persists rate-limit state and may write translation-cache rows in Production D1.'
          : (name === 'access_control_sentinel_reports' || name === 'access_control_bridge')
            ? 'Deferred: protected security endpoints require an authenticated test context and can persist rate-limit/security telemetry; no request was sent.'
            : name === 'health_admin'
              ? 'Deferred: admin Browser Run request was rate-limited in the previous run; no retry was attempted.'
              : 'Deferred until the Browser Run Retry-After cooldown expires; no self-fetch or generic 404 is used as evidence.';
        addCheck(name, 'INCOMPLETE', detail);
      }
      return {
        origin, expected_host: expectedHost, origin_source: originSource, target_matches: true,
        provider: review.provider || 'Cloudflare Browser Run',
        browser_status: review.status || 'incomplete',
        evidence_reused: !!review.cached_evidence,
        retry_after_until: new Date(SENTINEL_BROWSER_RUN_COOLDOWN_UNTIL).toISOString(),
        results: [],
        route_contracts: {
          '/': '200 text/html; public homepage title and primary content verified in Browser Run',
          '/health': '200 text/plain containing "Regal Homes is online"',
          '/admin': '200 text/html containing the admin login shell; 429 remains INCOMPLETE',
          '/api/listings': '200 JSON; runtime deferred because the handler writes production D1 rate-limit state',
          '/assets/regal.css?v=3': '200 text/css with public stylesheet markers',
          '/assets/regal.css?admin=1': '200 text/css with admin stylesheet markers',
          '/api/admin/status': '200 JSON with loggedIn=false when called without cookies',
          '/api/admin/security/reports': '401/403 when unauthenticated; runtime deferred to avoid production telemetry/rate-limit writes',
          '/api/admin/security/bridge': '401/403 when unauthenticated; runtime deferred to avoid production telemetry/rate-limit writes'
        }
      };
    }
    const home = routes.home || {};
    const health = routes.health || null;
    const admin = routes.admin_page || {};
    const cssPublic = routes.css_public || null;
    const cssAdmin = routes.css_admin || null;
    const adminStatus = routes.admin_status || null;
    const routeCheck = (name, result, valid, label) => {
      if (!result || !Number(result.status)) { addCheck(name, 'INCOMPLETE', label + ': Browser Run did not return an HTTP response'); return; }
      if (result.status === 429) { addCheck(name, 'INCOMPLETE', label + ': HTTP 429 rate limit; Retry-After=' + String(result.retry_after || 'not supplied') + '; no retry attempted', { http_status: 429, retry_after: result.retry_after || null }); return; }
      if (result.status === 404) { addCheck(name, 'INCOMPLETE', label + ': HTTP 404 observed; route contract is not considered verified and no vulnerability is inferred'); return; }
      if (result.status >= 500) { addCheck(name, 'FAIL', label + ': target returned HTTP ' + result.status, { http_status: result.status }); return; }
      if (result.status >= 200 && result.status < 300 && valid(result)) { addCheck(name, true, label + ': expected response contract verified', { http_status: result.status, content_type: result.content_type || null, bytes: result.bytes ?? null }); return; }
      if (result.status >= 200 && result.status < 300) { addCheck(name, 'INCOMPLETE', label + ': response reached the route but the expected response contract was not verified', { http_status: result.status, content_type: result.content_type || null }); return; }
      addCheck(name, 'INCOMPLETE', label + ': unexpected HTTP ' + result.status + '; expected contract not verified', { http_status: result.status });
    };
    routeCheck('health_root', home, x => x.status === 200 && publicPage?.status === 'PASS' && String(x.content_type || '').toLowerCase().includes('text/html'), 'Homepage');
    routeCheck('health_health', health, x => String(x.content_type || '').toLowerCase().includes('text/plain') && String(x.body || '').includes('Regal Homes is online'), 'Worker health endpoint');
    routeCheck('health_admin', admin, x => x.status === 200 && x.auth_shell === true, 'Admin login shell');
    addCheck('health_listings_api', 'INCOMPLETE', 'Runtime check deferred: GET /api/listings writes to the production api_rate_limits table and may write listing_translations; no D1 mutation was authorized.', { expected_contract: 'HTTP 200 application/json with an items array and bounded pagination' });
    addCheck('site_styles_link', home.stylesheet_link === true, home.stylesheet_link === true ? 'Rendered homepage links to /assets/regal.css?v=3' : 'Rendered homepage did not expose the expected external stylesheet link');
    const cssDelivery = (name, result, adminCss) => {
      if (!result || !Number(result.status)) { addCheck(name, 'INCOMPLETE', 'Browser Run stylesheet request did not return an HTTP response'); return; }
      if (result.status === 429 || result.status === 404) { addCheck(name, 'INCOMPLETE', 'Stylesheet route returned HTTP ' + result.status + '; no retry or cosmetic pass applied', { http_status: result.status, retry_after: result.retry_after || null }); return; }
      if (result.status >= 500) { addCheck(name, 'FAIL', 'Stylesheet route returned HTTP ' + result.status, { http_status: result.status }); return; }
      const type = String(result.content_type || '').toLowerCase(), body = String(result.body || '');
      const markers = adminCss ? [':root','--admin-green','.admin-auth-wrap'] : [':root','--green','.hero'];
      const missing = markers.filter(x => !body.includes(x));
      const htmlResponse = /<\s*html[\s>]/i.test(body);
      const valid = result.status >= 200 && result.status < 300 && type.includes('text/css') && Number(result.bytes || 0) >= 500 && !htmlResponse && missing.length === 0;
      addCheck(name, valid, valid ? 'Browser Run verified CSS delivery and expected selectors/tokens' : 'Stylesheet response failed content-type, size, HTML-response, or selector validation', { http_status: result.status, content_type: result.content_type || null, bytes: result.bytes || 0, missing_markers: missing, html_response: htmlResponse });
    };
    cssDelivery('site_styles_delivery', cssPublic, false);
    cssDelivery('admin_styles_delivery', cssAdmin, true);
    const h = home.headers || {};
    const headerState = {
      hsts: Boolean(h.hsts && /max-age=31536000/i.test(h.hsts)),
      nosniff: String(h.nosniff).toLowerCase() === 'nosniff',
      frame: String(h.frame).toUpperCase() === 'DENY' || /frame-ancestors\s+'none'/i.test(h.csp || ''),
      csp: Boolean(h.csp && h.csp.includes("default-src 'self'")),
      referrer: Boolean(h.referrer),
      permissions: Boolean(h.permissions)
    };
    const missingHeaders = Object.keys(headerState).filter(k => !headerState[k]);
    if (home.status === 200) addCheck('http_security_headers', missingHeaders.length === 0, 'Missing or non-matching security headers: ' + (missingHeaders.join(', ') || 'none'), { header_state: headerState });
    else addCheck('http_security_headers', 'INCOMPLETE', 'Homepage response headers unavailable; no header vulnerability is asserted');
    if (!adminStatus || !Number(adminStatus.status)) {
      addCheck('admin_status_unauthenticated', 'INCOMPLETE', 'Browser Run did not return the unauthenticated admin-status response');
    } else if (adminStatus.status === 429) {
      addCheck('admin_status_unauthenticated', 'INCOMPLETE', 'HTTP 429 rate limit; no retry attempted');
    } else if (adminStatus.status === 200 && adminStatus.json && adminStatus.json.loggedIn === false) {
      addCheck('admin_status_unauthenticated', true, 'No-cookie request returned valid JSON with loggedIn=false', { configured: adminStatus.json.configured === true });
    } else if (adminStatus.status === 200 && adminStatus.json && adminStatus.json.loggedIn === true) {
      addCheck('admin_status_unauthenticated', false, 'No-cookie request unexpectedly reported loggedIn=true');
    } else if (adminStatus.status >= 500) {
      addCheck('admin_status_unauthenticated', 'FAIL', 'Admin status route returned HTTP ' + adminStatus.status);
    } else {
      addCheck('admin_status_unauthenticated', 'INCOMPLETE', 'Expected HTTP 200 JSON with loggedIn=false; observed HTTP ' + adminStatus.status);
    }
    addCheck('access_control_sentinel_reports', 'INCOMPLETE', 'Not probed: this protected route may persist rate-limit/security telemetry; requires an approved authenticated or isolated test context. Expected unauthenticated contract: HTTP 401/403 JSON denial.');
    addCheck('access_control_bridge', 'INCOMPLETE', 'Not probed: this protected Cloudflare bridge route may persist rate-limit telemetry and requires an authenticated admin context. Expected unauthenticated contract: HTTP 401/403 JSON denial.');
    return {
      origin, expected_host: expectedHost, origin_source: originSource, target_matches: true,
      provider: review.provider || 'Cloudflare Browser Run',
      browser_checked_at: review.checked_at || null,
      results: [home, health, admin, cssPublic, cssAdmin, adminStatus].map(x => x ? ({ path: x.path || null, status: x.status || 0, content_type: x.content_type || null, bytes: x.bytes ?? null, retry_after: x.retry_after || null }) : null).filter(Boolean),
      route_contracts: {
        '/': '200 text/html; public homepage title and primary content verified in Browser Run',
        '/health': '200 text/plain containing "Regal Homes is online"',
        '/admin': '200 text/html containing the admin login shell; 429 remains INCOMPLETE',
        '/api/listings': '200 JSON; runtime deferred because the handler writes production D1 rate-limit state',
        '/assets/regal.css?v=3': '200 text/css with public stylesheet markers',
        '/assets/regal.css?admin=1': '200 text/css with admin stylesheet markers',
        '/api/admin/status': '200 JSON with loggedIn=false when called without cookies',
        '/api/admin/security/reports': '401/403 when unauthenticated; runtime deferred to avoid production telemetry/rate-limit writes',
        '/api/admin/security/bridge': '401/403 when unauthenticated; runtime deferred to avoid production telemetry/rate-limit writes'
      },
      header_state: headerState
    };
  });

  if ((inventory.security_events?.latest || []).length >= 500) addCheck('security_events_capacity', false, 'At least 500 events in the last 24h; review pagination/retention');
  if ((inventory.security_ai_reports || []).length >= 200) addCheck('ai_reports_capacity', false, 'At least 200 AI reports in the last 24h; review report pagination');
  if ((inventory.listing_change_history || []).length >= 500) addCheck('listing_change_capacity', false, 'At least 500 listing changes in the last 24h; review pagination');
  if ((inventory.public_visits?.latest || []).length >= 500) addCheck('public_visits_capacity', false, 'At least 500 visits in the last 24h; review pagination');
  const count = severity => findings.filter(x => x.severity === severity).length;
  const learningEvents=[],previousRows=await all("SELECT fingerprint,kind,status,COUNT(*) AS occurrences,MAX(created_at) AS last_seen FROM sentinel_learning_events GROUP BY fingerprint,kind,status"),previous=new Map();
  for(const row of previousRows){const key=row.kind+'|'+row.fingerprint,old=previous.get(key);if(!old)previous.set(key,{status:row.status,occurrences:Number(row.occurrences||0),last_seen:Number(row.last_seen||0)});else{old.occurrences+=Number(row.occurrences||0);if(Number(row.last_seen||0)>old.last_seen){old.status=row.status;old.last_seen=Number(row.last_seen||0)}}}
  const currentFindingFingerprints=new Set();for(const check of checks){const fingerprint='check:'+check.name,prior=previous.get('check|'+fingerprint);learningEvents.push({fingerprint,kind:'check',subject:check.name,severity:check.status==='FAIL'?'high':'info',status:check.status,detail:{detail:check.detail,previous_status:prior?prior.status:null,transition:prior&&prior.status!==check.status?prior.status+' -> '+check.status:null}})}
  let recurringFindings=0;for(const finding of findings){const fingerprint='finding:'+[finding.rule,finding.file,finding.cwe||'',finding.evidence||''].join('|');currentFindingFingerprints.add(fingerprint);const prior=previous.get('finding|'+fingerprint);if(prior)recurringFindings++;learningEvents.push({fingerprint,kind:'finding',subject:finding.rule||'code_finding',severity:finding.severity||'info',status:'OPEN',detail:{file:finding.file,line:finding.line,cwe:finding.cwe,confidence:finding.confidence,evidence:finding.evidence,recommendation:finding.recommendation,previous_occurrences:prior?prior.occurrences:0}})}
  let notReproduced=0;if(source&&source.moduleCount>0){const oldEvents=await all("SELECT fingerprint,status,subject,severity,created_at FROM sentinel_learning_events WHERE kind IN ('finding','finding_lifecycle') ORDER BY created_at DESC LIMIT 1000"),latest=new Map();for(const row of oldEvents)if(!latest.has(row.fingerprint))latest.set(row.fingerprint,row);for(const [fingerprint,row] of latest)if(row.status==='OPEN'&&!currentFindingFingerprints.has(fingerprint)){learningEvents.push({fingerprint,kind:'finding_lifecycle',subject:row.subject,severity:row.severity,status:'NOT_REPRODUCED',detail:{note:'Not detected in this complete source scan. This is not proof of remediation; confirm the fix and regression test separately.'}});notReproduced++}}
  let learningSaved=false;try{const statements=learningEvents.slice(0,350).map(e=>env.DB.prepare("INSERT INTO sentinel_learning_events (id,report_id,fingerprint,kind,subject,severity,status,detail_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),reportId,e.fingerprint,e.kind,e.subject,e.severity||null,e.status,JSON.stringify(e.detail||{}),Date.now()));if(statements.length)await env.DB.batch(statements);learningSaved=true;addCheck('learning_history_persistence',true,'Recorded '+Math.min(learningEvents.length,350)+' report learning/history events in D1')}catch(error){errors.push({source:'learning_history_persistence',name:error&&error.name?String(error.name).slice(0,60):'Error',status:Number(error&&error.status||0)||null});addCheck('learning_history_persistence',false,'Could not persist learning history events')}
  const publicBrowserPage = (experienceReview.pages || []).find(x => x.id === 'public_mobile');
  const adminBrowserPage = (experienceReview.pages || []).find(x => x.id === 'admin_login_mobile');
  addCheck('browser_run_public_mobile_snapshot', publicBrowserPage?.status === 'PASS' ? 'PASS' : (publicBrowserPage?.status === 'FAIL' ? 'FAIL' : 'INCOMPLETE'), publicBrowserPage ? ('Browser Run public mobile snapshot · HTTP ' + String(publicBrowserPage.http_status || 0) + ' · findings ' + (publicBrowserPage.findings || []).length) : 'Browser Run public mobile snapshot unavailable');
  addCheck('browser_run_admin_login_mobile_snapshot', adminBrowserPage?.status === 'PASS' ? 'PASS' : (adminBrowserPage?.status === 'FAIL' ? 'FAIL' : 'INCOMPLETE'), adminBrowserPage ? ('Browser Run admin login shell snapshot · HTTP ' + String(adminBrowserPage.http_status || 0) + ' · findings ' + (adminBrowserPage.findings || []).length) : 'Browser Run admin login shell snapshot unavailable');
  for (const uxRecommendation of (experienceReview.recommendations || [])) recommendations.push(uxRecommendation);
    const completedAt=Date.now();
  summary.findings={total:findings.length,critical:count('critical'),high:count('high'),medium:count('medium'),info:count('info')};
  summary.scanner={version:'2.6.0',engine:'static heuristic + Cloudflare Browser Run external browser + route-contract checks + Workers Observability + standards-mapped remediation guidance',standards_reviewed_at:'2026-12-07',standards:[{name:'OWASP Top 10',version:'2025',url:'https://top10.owasp.org/'},{name:'OWASP ASVS',version:'5.0.0 stable',status:'current_stable',url:'https://asvs.owasp.org/'},{name:'OWASP API Security Top 10',version:'2023',url:'https://owasp.org/www-project-api-security/'},{name:'MITRE CWE Top 25',version:'2025',url:'https://cwe.mitre.org/top25/'},{name:'MITRE CWE List',version:'5.0 (Schema 8.0)',url:'https://cwe.mitre.org/data/downloads'},{name:'NIST SP 800-218 SSDF',version:'1.1 final',status:'current_final',url:'https://csrc.nist.gov/pubs/sp/800/218/final'},{name:'NIST SP 800-218 Rev.1 SSDF',version:'1.2 initial public draft (2025-12-17)',status:'draft_preview_only_not_final',url:'https://csrc.nist.gov/pubs/sp/800/218/r1/ipd'}],coverage:['OWASP A01 Broken Access Control','OWASP A02 Security Misconfiguration','OWASP A03 Software Supply Chain Failures (metadata only; no CVE audit)','OWASP A04 Cryptographic Failures','OWASP A05 Injection','OWASP A06 Insecure Design (manual review required)','OWASP A07 Authentication Failures','OWASP A08 Software or Data Integrity Failures','OWASP A09 Security Logging and Alerting Failures','OWASP A10 Mishandling of Exceptional Conditions','CWE indicators for credentials, SSRF, redirects, randomness, hashing, prototype pollution, ReDoS, JWT and error disclosure','Cloudflare Browser Run: public homepage, admin login shell, health endpoint, public/admin CSS, unauthenticated admin status, response headers and responsive viewports; D1-writing and authenticated security routes are explicitly deferred until safe test conditions exist'],limitations:['Static scanning is heuristic; clean scan does not prove absence of vulnerabilities. Findings require manual validation.','IDOR/BOLA, business-logic authorization, CSRF exploitability, authenticated workflows and browser behavior are not proven absent.','Dependency CVEs, SBOM, package provenance and CI/CD supply-chain controls require separate evidence.','Browser Run production checks are read-only. Endpoints that persist rate-limit/telemetry state or require an authenticated context remain INCOMPLETE until safely testable.','Connection failure, route mismatch, 404, non-JSON response or unverified hostname is INCOMPLETE, not PASS and not automatically a vulnerability.','Embedded standards are versioned references reviewed on this date, not an automatic live subscription to future releases.']};
  let passed=checks.filter(x=>x.status==='PASS').length,failed=checks.filter(x=>x.status==='FAIL').length,incomplete=checks.filter(x=>x.status==='INCOMPLETE').length;summary.checks={total:checks.length,passed,failed,incomplete};summary.learning={history_table:'sentinel_learning_events',events_recorded:Math.min(learningEvents.length,350),recurring_findings:recurringFindings,not_reproduced_findings:notReproduced,persistence_ok:learningSaved,note:'NOT_REPRODUCED is not proof that a vulnerability was fixed.'};
  const guide={
 'hardcoded-credential':{root:'Credential-like literal found; confirm whether it is live.',fix:'Rotate confirmed live credentials and load them from Worker secret bindings.',code:'const token = env.SERVICE_TOKEN; // Worker secret',test:'Confirm the old value is rejected and the secret binding is present.',owasp:['A07:2025 Authentication Failures','A02:2025 Security Misconfiguration'],asvs:['V6 Authentication','V13 Configuration'],nist:['PS.1','PW.7','RV.2']},
 'ssrf-user-controlled-fetch':{root:'Fetch destination may be derived from untrusted input.',fix:'Require HTTPS and allowlist exact hostnames; reject localhost, private, link-local and metadata destinations.',code:"const u=new URL(inputUrl); const allowed=new Set(['api.example.com']); if(u.protocol!=='https:'||!allowed.has(u.hostname)) throw new Error('Destination not allowed'); const r=await fetch(u);",test:'In staging, verify unlisted and private destinations are rejected before network access.',owasp:['A01:2025 Broken Access Control'],asvs:['V15 Secure Coding and Architecture','V4 API and Web Service'],nist:['PW.1','PW.5','PW.8']},
 'open-redirect':{root:'Redirect target may be influenced by request data.',fix:'Use an exact allowlist of local paths and reject absolute/external URLs.',code:"const next=['/admin','/'].includes(inputNext)?inputNext:'/admin'; return Response.redirect(new URL(next,request.url),303);",test:'Test absolute, protocol-relative and encoded redirect targets; all must resolve locally.',owasp:['A01:2025 Broken Access Control'],asvs:['V8 Authorization','V4 API and Web Service'],nist:['PW.5','PW.8']},
 'weak-security-randomness':{root:'Math.random may be used in a security-sensitive context; trace its use.',fix:'Use Web Crypto for tokens, sessions, challenges and recovery codes.',code:'const token = crypto.getRandomValues(new Uint8Array(32));',test:'Confirm security tokens use Web Crypto and have adequate entropy.',owasp:['A04:2025 Cryptographic Failures'],asvs:['V6 Authentication','V11 Cryptography'],nist:['PW.5','PW.7']},
 'weak-hash-algorithm':{root:'Weak digest may be used for security; identify its purpose before changing it.',fix:'Use SHA-256 or stronger for integrity; use a password-specific KDF for passwords.',code:"const digest=await crypto.subtle.digest('SHA-256',data);",test:'Verify algorithm and purpose; confirm passwords use an approved KDF.',owasp:['A04:2025 Cryptographic Failures'],asvs:['V11 Cryptography'],nist:['PW.5','PW.7']},
 'prototype-pollution':{root:'Untrusted object properties may be merged into a regular object.',fix:'Validate keys against an allowlist and use null-prototype dictionaries.',code:"const safe=Object.create(null); for(const [k,v] of Object.entries(input)) if(['name','title','description'].includes(k)) safe[k]=v;",test:'In staging, test __proto__, constructor and prototype keys; ensure they are rejected or ignored.',owasp:['A05:2025 Injection'],asvs:['V2 Validation and Business Logic'],nist:['PW.5','PW.8']},
 'unsafe-dynamic-regex':{root:'Regular expression may be built from attacker-controlled input.',fix:'Avoid dynamic regex; bound input length and use escaped literal matching or a safe parser.',code:"if(input.length>128) throw new Error('Input too long'); // avoid new RegExp(userInput)",test:'Run bounded long-input tests in staging and verify predictable response time.',owasp:['A10:2025 Mishandling of Exceptional Conditions'],asvs:['V2 Validation and Business Logic','V4 API and Web Service'],nist:['PW.5','PW.8']},
 'jwt-none-algorithm':{root:'JWT validation may not explicitly reject unsigned tokens.',fix:'Require signatures and explicitly allow approved algorithms; validate issuer, audience and expiry.',code:"// Use a vetted JWT library with an explicit algorithm allowlist, e.g. RS256.",test:'Confirm alg=none and algorithm-confusion tokens are rejected.',owasp:['A07:2025 Authentication Failures'],asvs:['V6 Authentication','V11 Cryptography'],nist:['PW.5','PW.8']},
 'stack-trace-disclosure':{root:'Exception stack may be returned to the client.',fix:'Return a generic error identifier and keep details in protected server logs.',code:"catch(e){const id=crypto.randomUUID(); console.error('request_failed',{id,name:e?.name}); return Response.json({ok:false,error:'internal_error',id},{status:500});}",test:'Trigger a controlled error and verify no stack, path, query or secret is returned.',owasp:['A10:2025 Mishandling of Exceptional Conditions'],asvs:['V16 Security Logging and Error Handling'],nist:['PW.5','PW.8','RV.1']},
 'dynamic-code-eval':{root:'Dynamic code evaluation appears in source.',fix:'Remove eval and parse data with a fixed parser and schema validation.',code:'const value=JSON.parse(untrustedJson); // validate schema before use',test:'Verify no untrusted input reaches an evaluator.',owasp:['A05:2025 Injection'],asvs:['V2 Validation and Business Logic'],nist:['PW.5','PW.7']},
 'function-constructor':{root:'Function constructor creates executable code dynamically.',fix:'Replace dynamic code generation with fixed handlers and explicit branching.',code:"const handlers={list:listHandler,detail:detailHandler}; const handler=handlers[action]; if(!handler) throw new Error('Unsupported action');",test:'Verify user-controlled strings never reach Function or eval.',owasp:['A05:2025 Injection'],asvs:['V2 Validation and Business Logic'],nist:['PW.5','PW.7']},
 'document-write':{root:'document.write is present; inspect whether untrusted content reaches it.',fix:'Build DOM nodes and assign textContent instead of writing HTML strings.',code:"const node=document.createElement('p'); node.textContent=untrustedText; container.replaceChildren(node);",test:'Use HTML-like input and verify it renders as text.',owasp:['A05:2025 Injection'],asvs:['V2 Validation and Business Logic'],nist:['PW.5','PW.8']},
 'html-dom-sink':{root:'An HTML DOM sink exists; exploitability depends on the data reaching it.',fix:'Prefer textContent and safe DOM construction; sanitize rich HTML only when needed.',code:"element.textContent=untrustedValue; // avoid innerHTML for untrusted values",test:'Trace sources reaching the sink and test stored/reflected XSS in an isolated browser.',owasp:['A05:2025 Injection'],asvs:['V2 Validation and Business Logic'],nist:['PW.5','PW.8']},
 'dynamic-sql-prepare':{root:'SQL text may be assembled dynamically rather than binding user data.',fix:'Use fixed SQL statements and bind every user-controlled value.',code:"const row=await env.DB.prepare('SELECT id FROM listings WHERE id = ?').bind(listingId).first();",test:'Review dynamic SQL paths and verify payloads are treated as values.',owasp:['A05:2025 Injection'],asvs:['V2 Validation and Business Logic','V4 API and Web Service'],nist:['PW.5','PW.8']},
 'wildcard-cors':{root:'Wildcard CORS policy may grant arbitrary browser origins access.',fix:'Use an exact origin allowlist and never combine wildcard origin with credentialed requests.',code:"const allowed=new Set(['https://www.regalhomes.workers.dev']); const origin=request.headers.get('Origin'); if(origin&&allowed.has(origin)) headers.set('Access-Control-Allow-Origin',origin);",test:'Send an untrusted Origin and verify it is not granted access.',owasp:['A02:2025 Security Misconfiguration'],asvs:['V8 Authorization','V13 Configuration'],nist:['PW.1','PW.5','PW.8']}
};
const checkGuide={
 'site_styles_delivery':{root:'Homepage links to /assets/regal.css?v=3; the old scanner incorrectly expected inline style tags although the Worker serves an external CSS response.',fix:'Fetch the exact CSS asset and validate status, Content-Type, body size and expected public selectors. Change the route only if this real asset check fails.',code:"return new Response(siteStyles.public,{headers:{...security,'content-type':'text/css; charset=utf-8'}});",test:'GET /assets/regal.css?v=3; require 2xx, text/css, :root, --green and .hero.',owasp:['A02:2025 Security Misconfiguration'],asvs:['V13 Configuration'],nist:['PW.8']},
 'admin_styles_delivery':{root:'Admin CSS is served by /assets/regal.css?admin=1.',fix:'Verify the admin variant returns text/css with admin-specific tokens and selectors.',code:"const adminCss=url.searchParams.get('admin')==='1'; return new Response(adminCss?siteStyles.admin:siteStyles.public,{headers:{...security,'content-type':'text/css; charset=utf-8'}});",test:'GET /assets/regal.css?admin=1; require 2xx, text/css, :root, --admin-green and .admin-shell.',owasp:['A02:2025 Security Misconfiguration'],asvs:['V13 Configuration'],nist:['PW.8']},
 'http_security_headers':{root:'One or more baseline headers are missing from the verified homepage response.',fix:'Set HSTS on HTTPS, nosniff, restrictive frame/CSP, Referrer-Policy and Permissions-Policy at the Worker response boundary.',code:"headers.set('X-Content-Type-Options','nosniff'); headers.set('X-Frame-Options','DENY'); headers.set('Referrer-Policy','strict-origin-when-cross-origin');",test:'Fetch the actual homepage and verify each header; test CSP against required assets before tightening it.',owasp:['A02:2025 Security Misconfiguration'],asvs:['V13 Configuration'],nist:['PW.1','PW.8']},
 'access_control_sentinel_reports':{root:'Report API did not provide a verifiable unauthenticated denial response.',fix:'Keep report APIs behind the admin session check and return JSON 401/403 without report data.',code:"if(!await session()) return Response.json({ok:false,error:'authentication_required'},{status:401});",test:'Request list and detail without a session; require 401/403 JSON and no report content.',owasp:['A01:2025 Broken Access Control','A07:2025 Authentication Failures'],asvs:['V6 Authentication','V8 Authorization'],nist:['PW.1','PW.8']},
 'access_control_bridge':{root:'Bridge did not provide a verifiable unauthenticated denial response.',fix:'Require an authenticated admin session and retain read-only allowlisted Cloudflare operations.',code:"if(!await session()) return Response.json({ok:false,error:'authentication_required'},{status:401});",test:'Call without a session; require 401/403 JSON and no Cloudflare metadata.',owasp:['A01:2025 Broken Access Control','A07:2025 Authentication Failures'],asvs:['V6 Authentication','V8 Authorization'],nist:['PW.1','PW.8']}
};
const apiMap={'ssrf-user-controlled-fetch':['API7:2023 Server Side Request Forgery'],'jwt-none-algorithm':['API2:2023 Broken Authentication'],'wildcard-cors':['API8:2023 Security Misconfiguration']};
const refMap=(g,cwe,rule)=>({owasp_top10_2025:g.owasp||[],owasp_api_security_2023:apiMap[rule]||g.api||[],mitre_cwe:cwe?[cwe]:[],owasp_asvs_5_0_0:g.asvs||['V15 Secure Coding and Architecture','V13 Configuration'],owasp_wstg_4_2:['WSTG-ATHN','WSTG-AUTHZ','WSTG-INPV','WSTG-CLNT'],owasp_cheat_sheets:['Input Validation','Authorization','Session Management','Cross Site Request Forgery Prevention','Content Security Policy'],nist_ssdf_1_1_final:g.nist||['PW.7','PW.8','RV.2'],nist_ssdf_1_2_draft:{version:'SP 800-218 Rev.1 / SSDF 1.2 IPD',status:'draft_preview_only',url:'https://csrc.nist.gov/pubs/sp/800/218/r1/ipd'}});

const cweByRule={'dynamic-code-eval':'CWE-95','function-constructor':'CWE-94','document-write':'CWE-79','html-dom-sink':'CWE-79','dynamic-sql-prepare':'CWE-89','wildcard-cors':'CWE-942'};
for(const f of findings){const g=guide[f.rule]||{},lineEvidence=f.evidence||'',hasExactContext=!!(f.file_path&&Number(f.line_start)>0&&lineEvidence&&!lineEvidence.includes('[redacted]'));recommendations.push({state:'PROPOSED',classification:'SUSPECTED',classification_reason:'Static heuristic match only; not a confirmed exploitable vulnerability until reachability, attacker control and impact are independently demonstrated.',priority:f.severity||'medium',type:'code_finding',category:f.category||'Code review',title:f.rule,location:(f.file||'')+':'+(f.line||''),file_path:f.file_path||f.file||null,line_start:f.line_start||f.line||null,line_end:f.line_end||f.line||null,column_start:f.column_start??null,column_end:f.column_end??null,symbol:f.symbol||null,location_status:f.location_status||'APPROXIMATE_STATIC_MATCH',snippet:f.snippet||[],source_to_sink:f.source_to_sink||null,remediation_location:f.remediation_location||{file_path:f.file_path||f.file||null,line_start:f.line_start||f.line||null,note:'Regex match location only; confirm function and dataflow manually.'},before_code:hasExactContext?lineEvidence:'Unavailable or redacted; inspect the cited source context.',after_code:g.code||'No safe code patch available until the exact source context is reviewed.',patch_readiness:'ILLUSTRATIVE_NOT_DROP_IN',confidence:'heuristic_unverified',cwe:f.cwe||cweByRule[f.rule]||null,root_cause:g.root||'A source heuristic matched this line; confirm reachability and attacker control before calling it a vulnerability.',evidence:lineEvidence,impact:'Impact is unconfirmed until reachability, attacker control and security boundary are established.',fix:g.fix||f.recommendation||'Review the call site and apply a context-specific secure fix.',suggested_code:g.code||'No safe generic patch; inspect the exact source context.',verification_test:g.test||'Add a non-destructive regression test demonstrating the insecure path is blocked.',references:refMap(g,f.cwe||cweByRule[f.rule],f.rule),rollback:'Apply only the isolated patch after staging regression tests; if a regression occurs, roll back to the immediately preceding Worker version. D1 data is not rolled back by a code rollback.',verification_key:null});}
for(const c of checks.filter(x=>x.status==='FAIL')){const g=checkGuide[c.name]||{};recommendations.push({state:'PROPOSED',classification:'SUSPECTED',classification_reason:'A runtime control check failed; this proves the expected condition was not met, but not by itself an exploitable vulnerability.',priority:'high',type:'failed_check',category:'Runtime verification',title:c.name,location:'live probe',file_path:null,line_start:null,line_end:null,column_start:null,column_end:null,symbol:null,location_status:'NEEDS_EVIDENCE',snippet:[],source_to_sink:null,remediation_location:{file_path:null,note:'Runtime probe failure; no source line is established.'},before_code:'Not applicable: runtime check, no source line established.',after_code:g.code||'No safe patch until the failed response is inspected.',patch_readiness:'NEEDS_SOURCE_MAPPING',evidence:c.detail,root_cause:g.root||'A verified response did not satisfy the expected condition.',impact:'A failed check is evidence of a control or service issue; exploitability and severity need separate validation.',fix:g.fix||'Inspect the exact response and fix the underlying route or configuration.',suggested_code:g.code||'No safe generic patch; inspect the actual response first.',verification_test:g.test||'Repeat the same read-only probe and verify the expected response.',references:refMap(g,null,c.name),rollback:'Deploy the previous known-good Worker version if the isolated fix regresses; code rollback does not revert D1 data.',verification_key:c.name});}
for(const c of checks.filter(x=>x.status==='INCOMPLETE'))recommendations.push({state:'NEEDS_EVIDENCE',classification:'SUSPECTED',classification_reason:'Evidence is incomplete; this is an unresolved coverage gap, not a confirmed vulnerability and not a clean result.',priority:'follow_up',type:'incomplete_check',category:'Evidence gap',title:c.name,location:'live probe',file_path:null,line_start:null,line_end:null,column_start:null,column_end:null,symbol:null,location_status:'NEEDS_EVIDENCE',snippet:[],source_to_sink:null,remediation_location:{file_path:null,note:'Probe evidence is incomplete; no source line is established.'},before_code:'Not available: no source location established.',after_code:'No code change recommended until evidence is restored.',patch_readiness:'NOT_APPLICABLE',evidence:c.detail,root_cause:'The probe could not verify the target response; this is not proof of a vulnerability or of security.',impact:'Security status remains unknown until evidence is available.',fix:'Restore a verified route, hostname or evidence source; do not suppress the check or mark it PASS.',suggested_code:'Do not change production code until a real response or source location is confirmed.',verification_test:'Repeat the same check after restoring evidence and require a verified response.',references:refMap({},null,c.name),rollback:'No production change is recommended until evidence is available.',verification_key:c.name});
const proactive=[{title:'Object-level and function-level authorization (IDOR/BOLA)',priority:'high',category:'Access control',fix:'Apply deny-by-default authorization and verify ownership and role for every listing, report and admin object ID.',test:'Add cross-user and cross-role IDOR/BOLA tests for read, update and delete routes.',asvs:['V8 Authorization'],api:['API1:2023 Broken Object Level Authorization','API5:2023 Broken Function Level Authorization'],cwe:'CWE-639'},{title:'CSRF defenses for cookie-authenticated mutations',priority:'high',category:'Browser/API security',fix:'Use SameSite cookies, origin validation and anti-CSRF tokens where required; ensure GET never mutates state.',test:'Run cross-origin form and fetch tests in isolated staging.',asvs:['V3 Session Management','V4 API and Web Service'],cwe:'CWE-352'},{title:'Dependency inventory, SBOM and CVE scanning',priority:'high',category:'Software supply chain',fix:'Generate an SBOM, scan pinned dependencies, define patch SLAs and verify package provenance.',test:'Attach SBOM, scanner output and lockfile hash to each release.',asvs:['V15 Secure Coding and Architecture'],cwe:'CWE-1104'},{title:'Session cookie and lifecycle hardening',priority:'high',category:'Authentication',fix:'Verify HttpOnly, Secure, SameSite, rotation after privilege changes, expiry and server-side revocation.',test:'Inspect Set-Cookie and test logout, expiry, fixation and privilege-change rotation.',asvs:['V6 Authentication','V7 Session Management'],cwe:'CWE-614'},{title:'CSP report-only rollout and safe enforcement',priority:'medium',category:'Browser security',fix:'Inventory required scripts and styles, deploy CSP Report-Only, resolve violations, then enforce a nonce/hash policy.',test:'Browser-test public and admin flows; review unsafe-inline and unsafe-eval exceptions.',asvs:['V13 Configuration'],cwe:'CWE-693'},{title:'D1 backup restore drills',priority:'high',category:'Resilience',fix:'Maintain encrypted, access-controlled backups and a documented restore runbook.',test:'Restore to isolated D1, verify schema and record counts, and record duration.',asvs:['V13 Configuration'],cwe:'CWE-693'},{title:'API schema, resource bounds and abuse testing',priority:'medium',category:'API security',fix:'Define per-route input schemas, body-size limits, consistent errors, pagination bounds and endpoint-specific abuse controls.',test:'Fuzz invalid types, oversized bodies, pagination extremes and burst traffic in staging.',asvs:['V4 API and Web Service'],api:['API4:2023 Unrestricted Resource Consumption'],cwe:'CWE-400'},{title:'Security telemetry and alert thresholds',priority:'medium',category:'Detection and response',fix:'Log authentication failures, authorization denials, rate limits and admin mutations with correlation IDs and secret redaction.',test:'Trigger controlled events and verify alert routing, retention and no sensitive values in logs.',asvs:['V16 Security Logging and Error Handling'],cwe:'CWE-778'}];
for(const p of proactive)recommendations.push({state:'PROPOSED',classification:'PROACTIVE',classification_reason:'Defense-in-depth recommendation; no exploit or vulnerability is asserted.',priority:p.priority,type:'proactive_hardening',category:p.category,title:p.title,location:'COVERAGE_GAP / design-level; exact code location not yet established',file_path:null,line_start:null,line_end:null,column_start:null,column_end:null,symbol:null,location_status:'NEEDS_EVIDENCE',snippet:[],source_to_sink:null,remediation_location:{file_path:null,note:'Design-level proposal; map to a concrete route/module during implementation review.'},before_code:'Not mapped to a verified source location.',after_code:'No production-ready patch supplied until the actual route and dataflow are mapped.',patch_readiness:'NEEDS_SOURCE_MAPPING',cwe:p.cwe,confidence:'proactive_not_a_confirmed_vulnerability',root_cause:'This control is not fully proven by the current read-only heuristic scan; this is proactive engineering guidance, not a vulnerability finding.',evidence:'No exploit evidence claimed. Dedicated test evidence is required.',impact:'Improves defense in depth and reduces untested attack surface.',fix:p.fix,suggested_code:'No generic patch is safe here. Map the exact handler and add a targeted implementation plus regression test.',verification_test:p.test,references:refMap({asvs:p.asvs||[],api:p.api||[],nist:['PW.1','PW.7','PW.8','RV.1','RV.2']},p.cwe,'proactive'),rollback:'Stage behind tests; revert only the isolated code change if legitimate workflows regress. Restore D1 separately only from a verified backup.',verification_key:null});
// REGAL_REMEDIATION_EVIDENCE_MAP_V1: mapped source context and explicit evidence gaps.
const remediationEvidenceMap={"Object-level and function-level authorization (IDOR/BOLA)":{"f":"worker.js","a":393,"b":397,"st":"SOURCE_MAPPED_STATIC_REVIEW","before":"Admin listings route session guard and object operations: worker.js:393-397 (GET/POST/DELETE/PATCH by listing id).","after":"Illustrative target: require an authenticated actor; load the listing; authorize actor role and object ownership before returning or mutating it. Apply the same policy to GET, PATCH and DELETE.","note":"Session guard exists. No tenant/owner model is evident in this listing route. This is not proof of exploitable IDOR; business ownership rules and cross-role tests remain unverified.","refs":["https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/","https://owasp.org/API-Security/editions/2023/en/0xa5-broken-function-level-authorization/","https://owasp.org/www-project-web-security-testing-guide/"]},"CSRF defenses for cookie-authenticated mutations":{"f":"worker.js","a":59,"b":59,"st":"SOURCE_MAPPED_STATIC_REVIEW","before":"Global mutation guard at worker.js:59 checks Origin, Sec-Fetch-Site, JSON content type and declared body length.","after":"Preserve the same-origin Origin and Fetch Metadata checks. Add a synchronizer token only if browser flow testing demonstrates it is required; verify GET routes never mutate state.","note":"Static source mapping only. Cross-origin form/fetch tests in an isolated browser environment remain outstanding.","refs":["https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html","https://owasp.org/www-project-web-security-testing-guide/"]},"Dependency inventory, SBOM and CVE scanning":{"f":null,"a":null,"b":null,"st":"NEEDS_REPOSITORY_MANIFEST","before":"Not applicable to deployed Worker modules: package.json and lockfiles are repository artifacts and were not available in this deployed bundle review.","after":"Generate CycloneDX or SPDX SBOM from the actual package manifest and pinned lockfile; scan dependencies against a current vulnerability database; retain scanner version, timestamp, lockfile hash and findings per release.","note":"Repository manifest, lockfile and scanner output are required. Do not infer that dependencies are absent from the Worker bundle.","refs":["https://cyclonedx.org/","https://spdx.dev/","https://owasp.org/www-project-dependency-track/"]},"Session cookie and lifecycle hardening":{"f":"worker.js","a":66,"b":86,"st":"SOURCE_MAPPED_STATIC_REVIEW","before":"Session validation and hashed session/device lookup at worker.js:66; MFA challenge cookie at line 84; login/session issuance at lines 84-86; logout revocation at line 181.","after":"Target lifecycle contract: rotate session IDs after authentication and privilege changes; store only token hashes; enforce server-side idle and absolute expiry; revoke on logout/password/MFA changes; retain HttpOnly, Secure and SameSite=Strict cookie attributes.","note":"Static source review shows validation and revocation paths. Runtime fixation, rotation, expiry and cookie tests remain outstanding.","refs":["https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html","https://owasp.org/www-project-web-security-testing-guide/"]},"CSP report-only rollout and safe enforcement":{"f":"worker.js","a":57,"b":74,"st":"SOURCE_MAPPED_STATIC_REVIEW","before":"CSP/security headers and nonce creation at worker.js:57; external CSS route at line 58; admin HTML script nonce injection at line 74.","after":"Keep the existing enforced nonce-based CSP unless browser evidence shows a need to change it. Inventory required sources, collect browser violations in a controlled report-only test, then tighten directives incrementally without breaking admin/public flows.","note":"Current policy is enforced, not report-only. Report-only is a test option, not an assumed required production change. Browser regression evidence is outstanding.","refs":["https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP","https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html"]},"D1 backup restore drills":{"f":null,"a":null,"b":null,"st":"NEEDS_OPERATIONAL_EVIDENCE","before":"No source line proves a recoverable backup exists or that restoration has succeeded.","after":"Create encrypted, access-controlled backups on a documented schedule; restore a selected backup into an isolated D1 database; verify schema, row counts and integrity; record recovery time and evidence. Never restore over Production during a drill.","note":"Backup artifact and isolated restore record are required. No restore was run and Production D1 was not modified.","refs":["https://developers.cloudflare.com/d1/"]},"API schema, resource bounds and abuse testing":{"f":"worker.js","a":59,"b":61,"st":"SOURCE_MAPPED_STATIC_REVIEW","before":"Mutation/body limits at worker.js:59-61; public listing limit at line 392; admin limit and offset cap at line 394; listing validation at lines 395 and 397.","after":"Keep route-specific schema validation, actual and declared body-size limits, bounded pagination and endpoint-specific rate limits. Add boundary tests for malformed types, maximum lengths, offset/limit extremes and burst handling.","note":"Offset is now clamped to 0..10000 and listing limits are capped. Fuzz and burst runtime tests have not been run.","refs":["https://owasp.org/API-Security/editions/2023/en/0xa4-unrestricted-resource-consumption/","https://owasp.org/www-project-web-security-testing-guide/"]},"Security telemetry and alert thresholds":{"f":"worker.js","a":72,"b":72,"st":"SOURCE_MAPPED_STATIC_REVIEW","before":"Security event writer at worker.js:72; scheduled security aggregation entry point at worker.js:402.","after":"Preserve structured security events; add tested alert routing and thresholds for repeated authentication failures, authorization denials and rate-limit events; use correlation IDs, retention limits and secret/credential redaction.","note":"Event recording and scheduled aggregation exist. Alert delivery, retention behavior and redaction tests remain outstanding.","refs":["https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html","https://csrc.nist.gov/pubs/sp/800/218/final"]}};
for(const r of recommendations.filter(x=>x.type==='proactive_hardening')){const m=remediationEvidenceMap[r.title];if(!m)continue;r.file_path=m.f;r.line_start=m.a;r.line_end=m.b;r.column_start=null;r.column_end=null;r.symbol=null;r.location_status=m.st;r.location=m.f?m.f+':'+m.a+'-'+m.b:m.st;r.snippet=m.f?[{line:m.a,text:m.before}]:[];r.before_code=m.before;r.after_code=m.after;r.suggested_code=m.after;r.patch_readiness=m.f?'CONTEXTUAL_REVIEW_REQUIRED':'EXTERNAL_ARTIFACT_REQUIRED';r.root_cause=m.note;r.evidence='Mapping: '+m.st+'. '+m.note;r.impact='Defense-in-depth objective; no exploitability or control failure is asserted without independent test evidence.';r.remediation_location={file_path:m.f,line_start:m.a,line_end:m.b,note:m.note};r.references={control_specific:m.refs,owasp_top10_2025:['https://top10.owasp.org/'],owasp_api_security_2023:['https://owasp.org/www-project-api-security/'],owasp_asvs_5_0_0:['https://asvs.owasp.org/'],owasp_wstg_4_2:['https://owasp.org/www-project-web-security-testing-guide/'],owasp_cheat_sheets:['https://cheatsheetseries.owasp.org/'],mitre_cwe:r.cwe?['https://cwe.mitre.org/data/definitions/'+String(r.cwe).replace('CWE-','')+'.html']:[],nist_ssdf_1_1_final:['https://csrc.nist.gov/pubs/sp/800/218/final'],nist_ssdf_1_2_draft:{version:'SP 800-218 Rev.1 / SSDF 1.2 IPD',status:'draft_preview_only',url:'https://csrc.nist.gov/pubs/sp/800/218/r1/ipd'}};}
const recommendationLogRows=[];let recommendationLogSaved=false,verifiedThisRun=0,implementedPending=0;
try{
 const stmts=recommendations.slice(0,250).map(r=>{const id=crypto.randomUUID(),fp=[r.type,r.title,r.location||'',r.cwe||''].join('|');recommendationLogRows.push({id,fingerprint:fp,state:r.state,title:r.title,priority:r.priority,verification_key:r.verification_key||null});return env.DB.prepare("INSERT INTO sentinel_recommendation_log (id,report_id,fingerprint,verification_key,state,priority,category,title,location,root_cause,evidence_json,fix_json,references_json,verification_plan,verification_result,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,reportId,fp,r.verification_key||null,r.state||'PROPOSED',r.priority||'medium',r.category||r.type||'security',r.title||'Recommendation',r.location||null,r.root_cause||'',JSON.stringify({evidence:r.evidence||'',impact:r.impact||'',confidence:r.confidence||'review',classification:r.classification||'SUSPECTED',classification_reason:r.classification_reason||'',before_code:r.before_code||'',after_code:r.after_code||'',patch_readiness:r.patch_readiness||'',file_path:r.file_path||null,line_start:r.line_start??null,line_end:r.line_end??null,column_start:r.column_start??null,column_end:r.column_end??null,symbol:r.symbol||null,location_status:r.location_status||'NEEDS_EVIDENCE',snippet:r.snippet||[],source_to_sink:r.source_to_sink||null}),JSON.stringify({fix:r.fix||'',suggested_code:r.suggested_code||'',after_code:r.after_code||'',rollback:r.rollback||'',verification_test:r.verification_test||''}),JSON.stringify(r.references||{}),r.verification_test||'',null,Date.now(),Date.now());});
 if(stmts.length)await env.DB.batch(stmts);
 const pending=await all("SELECT id,verification_key FROM sentinel_recommendation_log WHERE state='IMPLEMENTED' ORDER BY created_at ASC LIMIT 100");
 for(const row of pending){implementedPending++;const check=checks.find(x=>x.name===row.verification_key);if(!check)continue;const result=JSON.stringify({status:check.status,detail:check.detail,checked_at:Date.now()});if(check.status==='PASS'){await env.DB.prepare("UPDATE sentinel_recommendation_log SET state='VERIFIED',verification_result=?,updated_at=? WHERE id=?").bind(result,Date.now(),row.id).run();verifiedThisRun++;}else await env.DB.prepare("UPDATE sentinel_recommendation_log SET verification_result=?,updated_at=? WHERE id=?").bind(result,Date.now(),row.id).run();}
 recommendationLogSaved=true;addCheck('recommendation_log_persistence',true,'Persisted '+recommendationLogRows.length+' recommendation/change records');
}catch(error){errors.push({source:'recommendation_log_persistence',name:error&&error.name?String(error.name).slice(0,60):'Error'});addCheck('recommendation_log_persistence',false,'Could not persist recommendation/change log');}
summary.recommendations=recommendations;summary.scanner.standards.push({name:'OWASP Web Security Testing Guide',version:'4.2 stable baseline',status:'stable_reference',url:'https://owasp.org/www-project-web-security-testing-guide/'},{name:'OWASP Cheat Sheet Series',version:'living guidance; reviewed 2026-12-07',status:'living_reference_not_version_pinned',url:'https://cheatsheetseries.owasp.org/'},{name:'Cloudflare Workers Cron Triggers',version:'official documentation reviewed 2026-12-07',status:'official_current',url:'https://developers.cloudflare.com/workers/configuration/cron-triggers/'},{name:'Cloudflare D1 Time Travel and backups',version:'official documentation updated 2026-11-20',status:'official_current',url:'https://developers.cloudflare.com/d1/reference/time-travel/'},{name:'Cloudflare Workers Best Practices',version:'official documentation reviewed 2026-12-07',status:'official_current',url:'https://developers.cloudflare.com/workers/best-practices/'});summary.recommendation_quality={total:recommendations.length,code_findings:recommendations.filter(x=>x.type==='code_finding').length,proactive_hardening:recommendations.filter(x=>x.type==='proactive_hardening').length,needs_evidence:recommendations.filter(x=>x.location_status==='NEEDS_EVIDENCE'||x.state==='NEEDS_EVIDENCE').length,location_fields:['file_path','line_start','line_end','column_start','column_end','symbol','snippet','location_status','source_to_sink','remediation_location'],location_policy:'Columns are static regex match offsets; symbol is intentionally null until AST-aware analysis is available. Source-to-sink is null unless evidenced.'};const standardList=summary.scanner&&summary.scanner.standards||[];const standardsOk=standardList.some(x=>x.name==='OWASP Top 10'&&x.version==='2025')&&standardList.some(x=>x.name==='OWASP ASVS'&&x.version==='5.0.0 stable')&&standardList.some(x=>x.name==='NIST SP 800-218 SSDF'&&x.version==='1.1 final')&&standardList.some(x=>x.name==='NIST SP 800-218 Rev.1 SSDF'&&String(x.status).includes('draft'));addCheck('standards_reference_registry',standardsOk,standardsOk?'OWASP 2025, ASVS 5.0.0 stable and NIST SSDF final/draft states are explicitly versioned':'Standards registry missing a required version/status');for (const r of recommendations) {
 r.state = r.state || "PROPOSED";
 r.classification = r.classification || (r.type === "proactive_hardening" ? "PROACTIVE" : "SUSPECTED");
 r.classification_reason = r.classification_reason || (r.classification === "PROACTIVE" ? "Defense-in-depth proposal; no vulnerability is asserted." : "Evidence is not sufficient to confirm exploitability; validate the affected path and impact.");
 r.patch_readiness = r.patch_readiness || (r.location_status === "NEEDS_EVIDENCE" ? "NEEDS_EVIDENCE" : "REVIEW_REQUIRED");
 r.before_code = r.before_code ?? "Not available: no verified source location."; r.after_code = r.after_code ?? "No patch proposed until the source location and root cause are verified."; 
 r.file_path = r.file_path ?? null; r.line_start = r.line_start ?? null; r.line_end = r.line_end ?? null; r.column_start = r.column_start ?? null; r.column_end = r.column_end ?? null; r.symbol = r.symbol ?? null;
 r.location_status = r.location_status || "NEEDS_EVIDENCE"; r.snippet = Array.isArray(r.snippet) ? r.snippet : []; r.source_to_sink = r.source_to_sink ?? null;
 r.root_cause = r.root_cause || "Root cause has not yet been established."; r.fix = r.fix || "Collect the missing evidence before implementing a code change."; r.suggested_code = r.suggested_code || "No code patch is recommended until the root cause is verified.";
 r.verification_test = r.verification_test || "Re-run the same check with reproducible evidence and confirm the expected result."; r.references = r.references || { reference_links: [] };
 r.rollback = r.rollback || "Roll back to the previous known-good Worker version if the isolated change causes a regression; D1 data is not reverted by a code rollback.";
 r.remediation_location = r.remediation_location || { file_path: r.file_path, note: "Source location must be verified before patching." };
}
summary.report_language = "en";
summary.report_language_policy = "All Sentinel-generated narrative, findings, recommendations, and remediation-plan fields are English. Original user-generated property data is preserved as data.";
summary.remediation_plan = [
 {id:"SEN-001",priority:"P0",area:"Report integrity",status:"IN_PROGRESS",actions:["Normalize every recommendation to the complete remediation schema.","Separate confirmed findings, suspected findings, proactive hardening, and evidence gaps.","Keep report status partial or incomplete whenever required evidence is missing."],acceptance_criteria:["No recommendation schema validation failures.","Every item has classification, rationale, evidence, root cause, fix, verification, references, rollback, and source-location status."]},
 {id:"SEN-002",priority:"P0",area:"Probe reliability",status:"NEEDS_EXTERNAL_VERIFICATION",actions:["Do not treat Worker-originated generic 404 responses as proof that the public site is down.","Use external browser checks for public reachability and route-specific checks.","Keep inaccessible routes INCOMPLETE until an external check verifies them."],acceptance_criteria:["Homepage and health route are verified externally.","Admin and API routes are tested with correct unauthenticated/authenticated expectations.","No generic edge 404 is misreported as an application vulnerability."]},
 {id:"SEN-003",priority:"P1",area:"Authenticated admin and MFA",status:"NOT_TESTED",actions:["Use a dedicated staging admin account and test data.","Verify password login, MFA challenge and TOTP, trusted-device behavior, logout, session expiry, and revocation.","Exercise listing create, edit, hide, and delete only in staging."],acceptance_criteria:["All workflows pass with evidence and no production data mutation.","Unauthorized requests remain denied."]},
 {id:"SEN-004",priority:"P1",area:"Authorization and CSRF",status:"NEEDS_EVIDENCE",actions:["Define expected owner/role boundaries for each admin API.","Test cross-role and cross-record access for IDOR/BOLA.","Test cross-origin form and fetch mutations, Origin and Sec-Fetch-Site handling, and GET non-mutation."],acceptance_criteria:["Unauthorized object access is denied.","Cross-origin state changes are rejected.","Read-only routes never mutate state."]},
 {id:"SEN-005",priority:"P1",area:"Accessibility and responsive UX",status:"PARTIAL",actions:["Inspect the four unnamed public controls in the rendered DOM before changing markup.","Test 390px, 768px, 1024px, and 1365px viewports in both supported language directions.","Check keyboard focus, accessible names, contrast, and touch targets."],acceptance_criteria:["All meaningful controls have accessible names.","No horizontal overflow at supported breakpoints.","WCAG 2.2 AA checks are documented individually; do not claim full conformance from heuristics."]},
 {id:"SEN-006",priority:"P2",area:"Session and browser security",status:"NEEDS_RUNTIME_TEST",actions:["Verify authenticated cookie Secure, HttpOnly, and SameSite attributes.","Test session rotation, fixation resistance, expiry, logout revocation, CSP nonce behavior, and security headers on actual responses."],acceptance_criteria:["Cookie lifecycle and security headers pass live browser tests."]},
 {id:"SEN-007",priority:"P2",area:"Database resilience",status:"NOT_TESTED",actions:["Create a backup artifact from the staging database.","Restore it into an isolated database and verify row counts, schema, and application reads.","Document restore time and recovery steps."],acceptance_criteria:["A successful isolated restore is evidenced; production data remains unchanged."]},
 {id:"SEN-008",priority:"P2",area:"Dependencies and supply chain",status:"BLOCKED_ON_SOURCE_INVENTORY",actions:["Retrieve the authoritative package manifest and lockfile.","Generate an SBOM and scan direct and transitive dependencies for known vulnerabilities.","Record package versions, advisories, and remediation decisions."],acceptance_criteria:["SBOM and dated vulnerability scan are attached to the report."]},
 {id:"SEN-009",priority:"P2",area:"Monitoring and alerting",status:"NEEDS_VERIFICATION",actions:["Verify security event persistence, retention, redaction, and correlation IDs.","Test alert delivery for login abuse, MFA failures, unauthorized mutations, and Worker exceptions."],acceptance_criteria:["Controlled test events reach the intended alert channel without leaking secrets."]},
 {id:"SEN-010",priority:"P3",area:"Performance and operations",status:"NOT_TESTED",actions:["Measure field LCP, INP, and CLS when sufficient real-user data is available.","Add desktop and tablet browser coverage and regression snapshots.","Document deployment rollback and D1 restore as separate procedures."],acceptance_criteria:["Performance measurements include sample size and date; rollback and restore drills are recorded separately."]}
];
const recommendationSchemaOk=recommendations.every(r=>r.root_cause&&r.fix&&r.suggested_code&&r.verification_test&&r.references&&r.rollback&&r.state&&r.classification&&r.classification_reason&&r.patch_readiness&&('before_code' in r)&&('after_code' in r)&&('file_path' in r)&&('line_start' in r)&&('snippet' in r));addCheck('recommendation_schema_quality',recommendationSchemaOk,recommendationSchemaOk?'Every recommendation includes classification, evidence, root cause, Before/After, fix, verification, references, rollback and lifecycle state':'One or more recommendations are missing mandatory remediation fields');summary.recommendation_quality.classification_counts={confirmed:recommendations.filter(x=>x.classification==='CONFIRMED').length,suspected:recommendations.filter(x=>x.classification==='SUSPECTED').length,false_positive:recommendations.filter(x=>x.classification==='FALSE_POSITIVE').length,proactive:recommendations.filter(x=>x.classification==='PROACTIVE').length};summary.recommendation_quality.policy='CONFIRMED requires reproducible evidence and validated impact. Static/runtime heuristic matches default to SUSPECTED. FALSE_POSITIVE requires documented manual adjudication. PROACTIVE is never counted as a vulnerability.';
const recentChangeLog=await all('SELECT id,report_id,fingerprint,verification_key,state,priority,category,title,location,verification_result,created_at,updated_at FROM sentinel_recommendation_log ORDER BY created_at DESC LIMIT 100');const changeStateCounts=await all('SELECT state,COUNT(*) AS count FROM sentinel_recommendation_log GROUP BY state');const pendingImplementationRows=await all("SELECT COUNT(*) AS count FROM sentinel_recommendation_log WHERE state='IMPLEMENTED'");const pendingImplementationCount=Number(pendingImplementationRows[0]?.count||0);summary.change_log={table:'sentinel_recommendation_log',proposed_this_report:recommendationLogRows.filter(x=>x.state==='PROPOSED').length,needs_evidence:recommendationLogRows.filter(x=>x.state==='NEEDS_EVIDENCE').length,implemented_pending_verification:pendingImplementationCount,verified_this_run:verifiedThisRun,log_persistence_ok:recommendationLogSaved,state_counts:changeStateCounts,entries:recentChangeLog};
let adminUxEvidence=null;try{const row=await first("SELECT id,status,detail_json,created_at FROM sentinel_learning_events WHERE kind='admin_ux_self_test' ORDER BY created_at DESC LIMIT 1");if(row){let detail={};try{detail=JSON.parse(row.detail_json||'{}')}catch{}const ageMs=Date.now()-Number(row.created_at||0);const fresh=ageMs>=0&&ageMs<86400000;adminUxEvidence={id:row.id,status:row.status,created_at:row.created_at,age_ms:ageMs,fresh,detail};}}catch(error){errors.push({source:'authenticated_admin_ux_evidence',...err(error)});}inventory.authenticated_admin_ux_evidence=adminUxEvidence;const adminUxRequired=['authenticated_session','admin_shell','navigation','panels','accessible_names','horizontal_overflow','mfa_challenge_runtime','listing_crud_runtime','responsive_tablet','responsive_desktop'];const adminUxChecks=adminUxEvidence?.detail?.checks||[];const adminUxCheckMap=Object.fromEntries(adminUxChecks.map(x=>[x.id,x.status]));const adminUxMissing=adminUxRequired.filter(id=>adminUxCheckMap[id]!=='PASS');const adminUxHasFailure=adminUxChecks.some(x=>x.status==='FAIL');const adminUxStatus=!adminUxEvidence?'INCOMPLETE':adminUxHasFailure?'FAIL':!adminUxEvidence.fresh?'INCOMPLETE':adminUxEvidence.status!=='PASS'?'INCOMPLETE':adminUxMissing.length?'INCOMPLETE':'PASS';summary.admin_ux_experience={status:adminUxStatus,coverage_required:adminUxRequired,coverage_missing:adminUxMissing,source:'authenticated in-page Admin self-test',evidence_id:adminUxEvidence?.id||null,checked_at:adminUxEvidence?new Date(Number(adminUxEvidence.created_at)).toISOString():null,fresh:!!adminUxEvidence?.fresh,viewport:adminUxEvidence?.detail?.viewport||null,checks:adminUxEvidence?.detail?.checks||[],unnamed_controls:adminUxEvidence?.detail?.unnamedControls??null,unnamed_control_details:adminUxEvidence?.detail?.unnamedControlDetails||[],references:[{standard:'WCAG 2.2',criterion:'4.1.2',title:'Name, Role, Value',url:'https://www.w3.org/TR/WCAG22/#name-role-value'},{standard:'WCAG 2.2',criterion:'2.4.6',title:'Headings and Labels',url:'https://www.w3.org/TR/WCAG22/#headings-and-labels'},{standard:'WAI-ARIA APG',title:'Accessible Names and button patterns',url:'https://www.w3.org/WAI/ARIA/apg/'}],note:adminUxEvidence?'Latest authenticated admin UI evidence is included; this is a single viewport/session and does not replace desktop/tablet or manual accessibility testing.':'No authenticated in-page Admin UX test has been saved yet.'};addCheck('authenticated_admin_ux_evidence',adminUxStatus,adminUxEvidence?(adminUxEvidence.fresh?'Latest authenticated Admin UX test '+adminUxEvidence.status+' · '+(adminUxEvidence.detail?.viewport?.class||'unknown')+' viewport':'Latest Admin UX test is older than 24 hours; rerun from authenticated Admin page'):'No authenticated Admin UX test evidence saved; run it from the production Admin session');
const finalFailed=checks.filter(x=>x.status==='FAIL').length;const finalIncomplete=checks.filter(x=>x.status==='INCOMPLETE').length;const finalPassed=checks.filter(x=>x.status==='PASS').length;const finalReportStatus=finalFailed?'partial':finalIncomplete?'incomplete':'complete';summary.checks={total:checks.length,passed:finalPassed,failed:finalFailed,incomplete:finalIncomplete};
summary.internal={security_events_24h:(inventory.security_events?.last_24h_by_severity||[]).reduce((n,x)=>n+Number(x.count||0),0),ai_reports:(inventory.security_ai_reports||[]).length,listing_updates_24h:Number(inventory.listing_activity?.totals?.updated_last_24h||0),listing_changes_24h:(inventory.listing_change_history||[]).filter(x=>Number(x.changed_at||0)>since).length,visits_24h:Number(inventory.public_visits?.last_24h?.count||0)};
  
  const observabilityIssues = inventory.observability_issues?.issues || [];
  const activeObservabilityIssues = observabilityIssues.filter(x => x.status === 'active');
  const deploymentCreatedAt = Date.parse(inventory.deployment_metadata?.created_on || '') || 0;
  const postDeploymentObservabilityIssues = activeObservabilityIssues.filter(x => Number(x.last_observed || 0) > deploymentCreatedAt);
  summary.observability = {
    provider: 'Cloudflare Workers Observability',
    checked_at: new Date().toISOString(),
    configuration: inventory.worker_settings?.observability || null,
    usage_24h: inventory.cloudflare_observability_usage || null,
    issues: {
      total_groups: observabilityIssues.length,
      active_groups: activeObservabilityIssues.length,
      post_deployment_groups: postDeploymentObservabilityIssues.length,
      groups: observabilityIssues.slice(0, 20)
    },
    note: 'Logs and real-time issues are verified separately from Browser Run. Distributed tracing remains disabled unless explicitly enabled after cost and data-sensitivity review.'
  };
  summary.ai_dependency = {
    workers_ai_binding_present: !!aiBinding,
    translation_module_present: translationModulePresent,
    local_translation_verified: localTranslationOnly,
    classification: localTranslationOnly ? 'NO_AI_DEPENDENCY_LOCAL_TRANSLATION' : 'DEPENDENCY_INTEGRITY_REVIEW',
    usage: localTranslationOnly ? 'Local Arabic-English glossary only; no AI binding or AI runtime call is present.' : 'Dependency relationship requires review.',
    model: null,
    recommended_action: localTranslationOnly ? 'KEEP_LOCAL_TRANSLATION' : 'REVIEW_WITHOUT_AUTOMATIC_REMOVAL',
    references: ['https://developers.cloudflare.com/workers-ai/configuration/bindings/', 'https://developers.cloudflare.com/workers/runtime-apis/bindings/'],
    rationale: localTranslationOnly ? 'The deployed translations.mjs module uses local GLOSSARY_AR and GLOSSARY_EN maps; the staging Worker no longer has an AI binding or AI translation call.' : 'Do not remove or add AI bindings until deployed source and runtime usage are verified.'
  };

  const deployment = inventory.deployment_metadata || {};
  const record = { id: reportId, report_date: reportDate, run_type: runType, status: finalReportStatus, started_at: startedAt, completed_at: completedAt, worker_version_id: deployment.version_id || null, deployment_id: deployment.deployment_id || null, findings_count: findings.length, critical_count: count('critical'), high_count: count('high'), medium_count: count('medium'), info_count: count('info'), checks_json: JSON.stringify(checks), findings_json: JSON.stringify(findings), inventory_json: JSON.stringify(inventory), summary_json: JSON.stringify(summary), source_hashes_json: JSON.stringify(hashes), error_codes_json: JSON.stringify(errors), created_at: completedAt };
  await env.DB.prepare("INSERT INTO sentinel_daily_reports (id,report_date,run_type,status,started_at,completed_at,worker_version_id,deployment_id,findings_count,critical_count,high_count,medium_count,info_count,checks_json,findings_json,inventory_json,summary_json,source_hashes_json,error_codes_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(record.id,record.report_date,record.run_type,record.status,record.started_at,record.completed_at,record.worker_version_id,record.deployment_id,record.findings_count,record.critical_count,record.high_count,record.medium_count,record.info_count,record.checks_json,record.findings_json,record.inventory_json,record.summary_json,record.source_hashes_json,record.error_codes_json,record.created_at).run();
  return { ok: true, complete: finalReportStatus === 'complete', id: reportId, report_date: reportDate, run_type: runType, status: finalReportStatus, summary, checks, findings_count: findings.length };
}


