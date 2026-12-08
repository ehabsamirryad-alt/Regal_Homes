import test from "node:test";
import assert from "node:assert/strict";
import { matchWafSignature, inspectZoneWaf } from "../zone-waf.js";
import { classifyWafIndicator } from "../waf-learning.js";

test("scanner signatures detect common sensitive-path probes",()=>{
  assert.equal(matchWafSignature("scanner","/.env"),true);
  assert.equal(matchWafSignature("scanner","/.git/config"),true);
  assert.equal(matchWafSignature("scanner","/wp-login.php"),true);
});

test("scanner signatures do not flag ordinary property routes",()=>{
  assert.equal(matchWafSignature("scanner","/properties/123"),false);
  assert.equal(matchWafSignature("scanner","/api/listings?page=2"),false);
});

test("path traversal signatures decode encoded traversal variants",()=>{
  assert.equal(matchWafSignature("lfi","/download?file=../../etc/passwd"),true);
  assert.equal(matchWafSignature("lfi","/view?path=%2e%2e%2fetc%2fpasswd"),true);
  assert.equal(matchWafSignature("lfi","/view?path=%252e%252e%252fetc%252fpasswd"),true);
});

test("SQL injection, XSS and command-injection signatures are recognized",()=>{
  assert.equal(matchWafSignature("sqli","/search?q=1%27%20OR%201=1"),true);
  assert.equal(matchWafSignature("xss","/search?q=%3Cscript%3Ealert(1)%3C/script%3E"),true);
  assert.equal(matchWafSignature("rce","/search?q=%3Bid"),true);
});

test("benign search and listing inputs remain unflagged",()=>{
  assert.equal(matchWafSignature("sqli","/properties?sort=price"),false);
  assert.equal(matchWafSignature("xss","/search?q=script+for+property+description"),false);
  assert.equal(matchWafSignature("rce","/search?q=price%7Cvalue"),false);
});

test("CVE with a potential product match is prioritized for human review",()=>{
  const result=classifyWafIndicator({
    indicator_type:"cve",
    indicator_value:"CVE-2025-12345",
    severity:"critical",
    cvss_score:9.8,
    asset_match_status:"potential_match_version_review"
  });
  assert.equal(result.relevance,"potentially_relevant");
  assert.ok(result.priority>=90&&result.priority<=100);
  assert.match(result.relevance_reason,/تأكيد الإصدار/);
});

test("documentation and standards snapshots are reference-only",()=>{
  const result=classifyWafIndicator({
    indicator_type:"documentation_snapshot",
    threat_type:"documentation",
    severity:"high"
  });
  assert.equal(result.relevance,"reference_only");
});

test("unmapped CVEs remain review items rather than confirmed site vulnerabilities",()=>{
  const result=classifyWafIndicator({
    indicator_type:"cve",
    indicator_value:"CVE-2025-54321",
    severity:"high",
    cvss_score:8.1,
    asset_match_status:"no_exact_asset_match"
  });
  assert.equal(result.relevance,"needs_asset_mapping");
  assert.match(result.relevance_reason,/لا تطابق/);
});

function mockWafEnv(config,rules){
  return {DB:{prepare(query){return {
    bind(){return this;},
    async first(){return query.includes("zone_waf_config")?config:null;},
    async all(){return {results:rules};}
  };}}};
}

test("Zone WAF engine records a monitor-only detection without blocking",async()=>{
  const env=mockWafEnv({enabled:1,mode:"monitor"},[
    {rule_id:"WAF-SCAN-001",category:"scanner",severity:"high",action:"block",threshold:null,window_seconds:null}
  ]);
  const hit=await inspectZoneWaf(new Request("https://test.invalid/.env"),env,"203.0.113.10","/.env","GET");
  assert.equal(hit.event.rule_id,"WAF-SCAN-001");
  assert.equal(hit.event.action,"monitor");
});

test("Zone WAF enforcement blocks only when both engine and rule are in enforce/block mode",async()=>{
  const env=mockWafEnv({enabled:1,mode:"enforce"},[
    {rule_id:"WAF-SCAN-001",category:"scanner",severity:"high",action:"block",threshold:null,window_seconds:null}
  ]);
  const hit=await inspectZoneWaf(new Request("https://test.invalid/.env"),env,"203.0.113.10","/.env","GET");
  assert.equal(hit.event.action,"block");
  assert.equal(hit.event.status,403);
});

test("Disabled Zone WAF exits before evaluating rules",async()=>{
  const env=mockWafEnv({enabled:0,mode:"enforce"},[
    {rule_id:"WAF-SCAN-001",category:"scanner",severity:"high",action:"block",threshold:null,window_seconds:null}
  ]);
  assert.equal(await inspectZoneWaf(new Request("https://test.invalid/.env"),env,"203.0.113.10","/.env","GET"),null);
});
