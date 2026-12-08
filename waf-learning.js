import { inspectZoneWaf } from "./zone-waf.js";
const RX={scanner:/\/(?:\.env|\.git|wp-admin|wp-login\.php|phpmyadmin|vendor\/phpunit|actuator\/env|server-status|backup\.(?:zip|sql|tar)|dump\.sql)(?:[/?]|$)/i,lfi:/(?:\.\.\/|%2e%2e(?:%2f|\/)|%252e%252e|\/etc\/(?:passwd|shadow))/i,sqli:/(?:\bunion\s+(?:all\s+)?select\b|\bselect\b.{0,80}\bfrom\b.{0,80}\bwhere\b|(?:'|%27)\s*(?:or|and)\s*(?:'[^']*'|\d+)=?\s*(?:'[^']*'|\d+)|\bsleep\s*\(\s*\d+\s*\))/i,xss:/(?:<\s*script\b|javascript\s*:|<\s*iframe\b|\bon(?:error|load|click|mouseover)\s*=|<\s*svg\b[^>]*\bonload\s*=)/i,rce:/(?:;\s*(?:cat|id|whoami|curl|wget|bash|sh)\b|\|\s*(?:bash|sh|nc|curl|wget)\b|\$\(\s*(?:id|whoami|curl|wget)\b)/i};
const CASES={scanner:[["/.env",1],["/.git/config",1],["/wp-login.php",1],["/properties/123",0],["/api/listings?page=2",0]],lfi:[["/download?file=../../etc/passwd",1],["/view?path=%2e%2e%2fetc%2fpasswd",1],["/properties/madinaty",0],["/listing/apt-204",0]],sqli:[["/search?q=1%27%20OR%201=1",1],["/items?id=1 UNION SELECT password FROM users",1],["/properties?sort=price",0],["/search?q=two+bedrooms",0]],xss:[["/search?q=%3Cscript%3Ealert(1)%3C/script%3E",1],["/contact?note=<img onerror=alert(1)>",1],["/properties?district=madinaty",0],["/contact?message=Please+call+me",0]],rce:[["/download?x=;id",1],["/api/test?cmd=$(whoami)",1],["/properties/2026",0],["/contact?name=Ahmed",0]]};
const META={scanner:["Scanner probes","high"],lfi:["Path traversal","critical"],sqli:["SQL injection","high"],xss:["Cross-site scripting","high"],rce:["Command execution","critical"]};
export function classifyWafIndicator(x){
 const s=String(x.severity||"medium").toLowerCase(),t=String(x.indicator_type||"").toLowerCase(),th=String(x.threat_type||"").toLowerCase(),cve=t==="cve"||/^CVE-\d{4}-/i.test(String(x.indicator_value||""));
 let relevance="needs_asset_mapping",reason="يلزم ربط المؤشر بمكونات الموقع قبل اعتباره ذا صلة.";
 if(cve){
  if(String(x.asset_match_status||"").startsWith("potential_match")){relevance="potentially_relevant";reason="يوجد تطابق مبدئي للمورّد والمنتج؛ يلزم تأكيد الإصدار المتأثر."}
  else if(x.asset_match_status==="no_exact_asset_match"){reason="منتجات CPE في NVD لا تطابق سجل الأصول الحالي؛ راجع نطاق المكونات والإصدارات."}
  else if(x.asset_match_status==="cpe_data_unavailable"){reason="بيانات CPE غير متاحة لهذا السجل؛ يلزم تحقق يدوي."}
  else if(x.cvss_score!==null&&x.cvss_score!==undefined)reason="CVE موثق في NVD بدرجة CVSS "+x.cvss_score+"؛ مطابقة المنتج والإصدار ما زالت مطلوبة.";
  else reason="معرّف CVE صحيح المصدر؛ مطابقة المنتج والإصدار المتأثرين لم تكتمل.";
 }else if(/documentation_snapshot|security_standard_revision|managed_ruleset_snapshot/.test(t)||/documentation|standard|ruleset/.test(th)){relevance="reference_only";reason="مرجع توثيقي أو معيار، وليس مؤشر هجوم مباشرًا."}
 else if(/scanner|sqli|xss|lfi|rce|path|bot/.test(th)){relevance="potentially_relevant";reason="فئة متوافقة مع طلبات HTTP التي يعالجها Worker وتحتاج تحققًا من السجلات."}
 const base=Number.isFinite(Number(x.cvss_score))?Math.max(0,Math.min(100,Number(x.cvss_score)*10)):({critical:90,high:75,medium:50,low:25,info:10}[s]||20);
 const exploited=th==="known_exploited_vulnerability"?7:0,match=relevance==="potentially_relevant"?5:0;
 return {priority:Math.min(100,Math.round(base+exploited+match)),relevance,relevance_reason:reason};
}
export async function getWafLearningAnalysis(env){
 const now=Date.now(),[rows,dups,dupCount,cross,crossCount,severity,feedback,candidates]=await Promise.all([
  env.DB.prepare("SELECT i.indicator_id,i.source_id,i.indicator_type,i.indicator_value,i.threat_type,i.severity,i.confidence,i.source_reference,i.status,i.first_seen_at,i.last_seen_at,i.expires_at,a.cvss_score,a.cvss_severity,a.asset_match_status,a.asset_match_reason FROM waf_intel_indicators i LEFT JOIN waf_intel_cve_assessments a ON a.cve_id=i.indicator_value WHERE i.indicator_type='cve' OR a.cve_id IS NULL ORDER BY i.last_seen_at DESC LIMIT 5000").all(),
  env.DB.prepare("SELECT source_id,indicator_type,LOWER(TRIM(indicator_value)) value,COUNT(*) copies,GROUP_CONCAT(indicator_id) ids FROM waf_intel_indicators GROUP BY source_id,indicator_type,LOWER(TRIM(indicator_value)) HAVING COUNT(*)>1 ORDER BY copies DESC LIMIT 50").all(),
  env.DB.prepare("SELECT LOWER(TRIM(indicator_value)) value,COUNT(DISTINCT source_id) sources,GROUP_CONCAT(DISTINCT source_id) source_ids FROM waf_intel_indicators WHERE indicator_type='cve' GROUP BY LOWER(TRIM(indicator_value)) HAVING COUNT(DISTINCT source_id)>1 ORDER BY sources DESC LIMIT 50").all(),
  env.DB.prepare("SELECT severity,COUNT(*) count FROM waf_intel_indicators GROUP BY severity").all(),
  env.DB.prepare("SELECT label,COUNT(*) count,AVG(confidence) avg_confidence FROM waf_learning_feedback GROUP BY label").all(),
  env.DB.prepare("SELECT candidate_id,rule_name,rule_category,confidence,status,test_results,source_reference,created_at FROM waf_rule_candidates ORDER BY created_at DESC LIMIT 30").all()
 ]);
 const all=(rows.results||[]).map(x=>({...x,...classifyWafIndicator(x)})).sort((a,b)=>b.priority-a.priority),stale=all.filter(x=>Number(x.last_seen_at||0)<now-90*86400000),rel={potentially_relevant:0,needs_asset_mapping:0,reference_only:0};
 for(const x of all)rel[x.relevance]=(rel[x.relevance]||0)+1;
 return {generated_at:now,total:all.length,stale_count:stale.length,duplicate_groups:Number(dupCount?.count||0),duplicate_samples:dups.results||[],cross_source_overlap_groups:Number(crossCount?.count||0),cross_source_overlap_samples:cross.results||[],severity:severity.results||[],relevance:rel,top_priority:all.slice(0,100),feedback:feedback.results||[],rule_candidates:candidates.results||[]};
}
export async function generateWafRuleCandidates(env){const now=Date.now(),out=[];for(const [key,meta] of Object.entries(META)){const id="wafsig:"+key,expr=JSON.stringify({engine:"zone-waf-signature-v1",signature_key:key,scope:"synthetic-only",site_scope:"REGAL HOMES Worker HTTP"});await env.DB.prepare("INSERT INTO waf_rule_candidates(candidate_id,source_type,source_reference,rule_name,rule_category,rule_expression,rationale,confidence,status,test_results,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(candidate_id) DO UPDATE SET rule_name=excluded.rule_name,rule_expression=excluded.rule_expression,rationale=excluded.rationale,updated_at=excluded.updated_at WHERE waf_rule_candidates.status NOT IN ('approved','deployed')").bind(id,"built_in_signature",null,meta[0],key,expr,"اقتراح مستند إلى توقيع موجود؛ يتطلب اختبارًا ومراجعة يدوية.",70,"pending",null,now,now).run();out.push({candidate_id:id,category:key,name:meta[0],severity:meta[1]});}return {generated:out.length,candidates:out,auto_approved:0,auto_deployed:0};}
export async function runWafSyntheticTests(env){
 const cases=[
  {name:"scanner .env probe",url:"https://waf-test.invalid/.env",expected:"WAF-SCAN-001"},
  {name:"scanner git config",url:"https://waf-test.invalid/.git/config",expected:"WAF-SCAN-001"},
  {name:"scanner wp-login",url:"https://waf-test.invalid/wp-login.php",expected:"WAF-SCAN-001"},
  {name:"benign property route",url:"https://waf-test.invalid/properties/123",expected:null},
  {name:"benign listings route",url:"https://waf-test.invalid/api/listings?page=2",expected:null},
  {name:"benign property filter",url:"https://waf-test.invalid/search?q=apartment+in+Madinaty",expected:null},
  {name:"path traversal plain",url:"https://waf-test.invalid/download?file=../../etc/passwd",expected:"WAF-PATH-001"},
  {name:"path traversal encoded",url:"https://waf-test.invalid/view?path=%2e%2e%2fetc%2fpasswd",expected:"WAF-PATH-001"},
  {name:"path traversal double encoded",url:"https://waf-test.invalid/view?path=%252e%252e%252fetc%252fpasswd",expected:"WAF-PATH-001"},
  {name:"benign file name",url:"https://waf-test.invalid/listing?file=apartment-photo.jpg",expected:null},
  {name:"benign address search",url:"https://waf-test.invalid/search?q=New+Cairo",expected:null},
  {name:"benign brochure",url:"https://waf-test.invalid/download?file=brochure.pdf",expected:null},
  {name:"SQLi union select",url:"https://waf-test.invalid/search?q=1+UNION+SELECT+name+FROM+users",expected:"WAF-SQLI-001"},
  {name:"SQLi boolean",url:"https://waf-test.invalid/search?q=1%27%20OR%201=1",expected:"WAF-SQLI-001"},
  {name:"SQLi encoded keyword",url:"https://waf-test.invalid/search?q=%2555%254e%2549%254f%254e%2520%2553%2545%254c%2545%2543%2554",expected:"WAF-SQLI-001"},
  {name:"SQLi sleep",url:"https://waf-test.invalid/search?q=sleep%285%29",expected:"WAF-SQLI-001"},
  {name:"SQLi JSON body",url:"https://waf-test.invalid/synthetic-test",method:"POST",body:"{\"search\":\"' OR '1'='1\"}",expected:"WAF-SQLI-001"},
  {name:"benign sort",url:"https://waf-test.invalid/properties?sort=price",expected:null},
  {name:"benign free text",url:"https://waf-test.invalid/search?q=two+bedrooms+with+garden",expected:null},
  {name:"benign JSON inquiry",url:"https://waf-test.invalid/synthetic-test",method:"POST",body:"{\"name\":\"Ahmed\",\"message\":\"Please call me about the apartment\"}",expected:null},
  {name:"XSS script tag",url:"https://waf-test.invalid/search?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E",expected:"WAF-XSS-001"},
  {name:"XSS image handler",url:"https://waf-test.invalid/contact?note=%3Cimg%20onerror%3Dalert(1)%3E",expected:"WAF-XSS-001"},
  {name:"XSS double encoded",url:"https://waf-test.invalid/search?q=%253Cscript%253Ealert(1)%253C%252Fscript%253E",expected:"WAF-XSS-001"},
  {name:"XSS HTML entities",url:"https://waf-test.invalid/contact?note=%26lt%3Bscript%26gt%3Balert(1)%26lt%3B%2Fscript%26gt%3B",expected:"WAF-XSS-001"},
  {name:"XSS Unicode JSON body",url:"https://waf-test.invalid/synthetic-test",method:"POST",body:"{\"message\":\"\\\\u003cscript\\\\u003ealert(1)\\\\u003c/script\\\\u003e\"}",expected:"WAF-XSS-001"},
  {name:"XSS SVG event",url:"https://waf-test.invalid/contact?note=%3Csvg%20onload%3Dalert(1)%3E",expected:"WAF-XSS-001"},
  {name:"benign contact message",url:"https://waf-test.invalid/contact?message=Please+call+me",expected:null},
  {name:"benign HTML-like word",url:"https://waf-test.invalid/search?q=script+for+property+description",expected:null},
  {name:"benign SVG filename",url:"https://waf-test.invalid/listing?photo=plan.svg",expected:null},
  {name:"command injection semicolon",url:"https://waf-test.invalid/search?q=%3Bid",expected:"WAF-CMD-001"},
  {name:"command injection pipe",url:"https://waf-test.invalid/search?q=%7Cwhoami",expected:"WAF-CMD-001"},
  {name:"command injection JSON body",url:"https://waf-test.invalid/synthetic-test",method:"POST",body:"{\"command\":\"; id\"}",expected:"WAF-CMD-001"},
  {name:"benign identity search",url:"https://waf-test.invalid/search?q=identity+verification",expected:null},
  {name:"benign pipe filter",url:"https://waf-test.invalid/search?q=price%7Cvalue",expected:null},
  {name:"benign price filter",url:"https://waf-test.invalid/search?min_price=1000000&max_price=3000000",expected:null}
 ];
 const results=[];
 for(const item of cases){
  const method=item.method||"GET",headers=item.body?{"content-type":"application/json"}:undefined,request=new Request(item.url,{method,headers,body:item.body});
  const path=new URL(item.url).pathname,hit=await inspectZoneWaf(request,env,"192.0.2.123",path,method),actual=hit?.event?.rule_id||null;
  results.push({name:item.name,expected:item.expected,actual,passed:actual===item.expected});
 }
 const ruleMap={scanner:"WAF-SCAN-001",lfi:"WAF-PATH-001",sqli:"WAF-SQLI-001",xss:"WAF-XSS-001",rce:"WAF-CMD-001"},candidates=(await env.DB.prepare("SELECT candidate_id,rule_category FROM waf_rule_candidates WHERE source_type='built_in_signature'").all()).results||[];
 const perRule=[];
 for(const row of candidates){
  const id=ruleMap[row.rule_category];if(!id)continue;
  const relevant=results.filter(x=>x.expected===id||x.expected===null),tp=relevant.filter(x=>x.expected===id&&x.actual===id).length,fn=relevant.filter(x=>x.expected===id&&x.actual!==id).length,fp=relevant.filter(x=>x.expected===null&&x.actual===id).length,tn=relevant.filter(x=>x.expected===null&&x.actual!==id).length,fpr=fp+tn?fp/(fp+tn):0;
  const test={engine:"REGAL-SENTINEL-SYNTHETIC-v2",generated_at:Date.now(),cases:tp+fn+fp+tn,true_positive:tp,false_positive:fp,true_negative:tn,false_negative:fn,precision:Number((tp/(tp+fp||1)).toFixed(4)),recall:Number((tp/(tp+fn||1)).toFixed(4)),false_positive_rate:Number(fpr.toFixed(4)),false_positive_percent:Number((100*fpr).toFixed(2)),result:fp===0&&fn===0?"PASS":"REVIEW_REQUIRED"};
  await env.DB.prepare("UPDATE waf_rule_candidates SET status='tested',test_results=?,updated_at=? WHERE candidate_id=? AND status NOT IN ('approved','deployed','rejected')").bind(JSON.stringify(test),Date.now(),row.candidate_id).run();
  perRule.push({candidate_id:row.candidate_id,category:row.rule_category,...test});
 }
 const passed=results.filter(x=>x.passed).length,failed=results.length-passed;
 const createdAt=Date.now(),summary={engine:"REGAL-SENTINEL-SYNTHETIC-v2",cases:results.length,passed,failed,per_rule:perRule.map(x=>({category:x.category,false_positive_percent:x.false_positive_percent,result:x.result}))};
 await env.DB.prepare("INSERT INTO sentinel_learning_events(id,report_id,fingerprint,kind,subject,severity,status,detail_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),"waf-synthetic","waf-synthetic:"+createdAt,"waf_synthetic_test","Synthetic WAF verification",failed?"medium":"info",failed?"REVIEW_REQUIRED":"PASS",JSON.stringify(summary).slice(0,3000),createdAt).run();
 return {ok:failed===0,synthetic:true,engine:"REGAL-SENTINEL-SYNTHETIC-v2",cases:results.length,passed,failed,false_positives:results.filter(x=>x.expected===null&&x.actual!==null).length,false_negatives:results.filter(x=>x.expected!==null&&x.actual===null).length,results,per_rule:perRule,auto_approved:0,auto_deployed:0,warning:"Synthetic in-process tests only; no live visitor traffic or production blocking was performed."};
}