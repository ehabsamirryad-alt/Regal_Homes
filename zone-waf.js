const R=[
 ["WAF-SCAN-001","scanner","high",/\/(?:\.env|\.git|wp-admin|wp-login\.php|phpmyadmin|vendor\/phpunit|actuator\/env|server-status|backup\.(?:zip|sql|tar)|dump\.sql)(?:[/?]|$)/i,"path"],
 ["WAF-PATH-001","lfi","critical",/(?:\.\.\/|%2e%2e(?:%2f|\/)|%252e%252e|\/etc\/(?:passwd|shadow))/i,"target"],
 ["WAF-SQLI-001","sqli","high",/(?:\bunion\s+(?:all\s+)?select\b|\bselect\b.{0,80}\bfrom\b.{0,80}\bwhere\b|(?:'|%27)\s*(?:or|and)\s*(?:'[^']*'|\d+)=?\s*(?:'[^']*'|\d+)|\bsleep\s*\(\s*\d+\s*\))/i,"target"],
 ["WAF-XSS-001","xss","high",/(?:<\s*script\b|javascript\s*:|<\s*iframe\b|\bon(?:error|load|click|mouseover)\s*=|<\s*svg\b[^>]*\bonload\s*=)/i,"target"],
 ["WAF-CMD-001","rce","critical",/(?:;\s*(?:cat|id|whoami|curl|wget|bash|sh)\b|\|\s*(?:id|whoami|bash|sh|nc|curl|wget)\b|\$\(\s*(?:id|whoami|curl|wget)\b)/i,"target"]
];
const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(String(s||"")))),x=>x.toString(16).padStart(2,"0")).join("");
const safeWafCodePoint=n=>Number.isFinite(n)&&n>=0&&n<=0x10ffff?String.fromCodePoint(n):"";
function decodeWafVariants(value){
 let current=String(value??""),variants=[current];
 for(let i=0;i<4;i++){
  let next=current;
  try{next=decodeURIComponent(current.replace(/\+/g," "))}catch{}
  next=next
   .replace(/\\u([0-9a-f]{4})/gi,(_,h)=>safeWafCodePoint(parseInt(h,16)))
   .replace(/\\x([0-9a-f]{2})/gi,(_,h)=>safeWafCodePoint(parseInt(h,16)))
   .replace(/&#x([0-9a-f]+);?/gi,(_,h)=>safeWafCodePoint(parseInt(h,16)))
   .replace(/&#([0-9]+);?/g,(_,h)=>safeWafCodePoint(parseInt(h,10)))
   .replace(/&lt;/gi,"<").replace(/&gt;/gi,">").replace(/&quot;/gi,'"').replace(/&#39;/gi,"'");
  if(next===current)break;
  variants.push(next);current=next;
 }
 return variants.join(" ");
}
export function matchWafSignature(ruleId,target,body=""){
 const rule=R.find(x=>x[0]===ruleId);if(!rule)return false;
 const raw=String(target||""),path=raw.split("?")[0],decoded=decodeWafVariants(raw),decodedPath=decodeWafVariants(path),decodedBody=decodeWafVariants(body);
 return rule[4]==="path"?rule[3].test(path+" "+decodedPath):rule[3].test(raw+" "+decoded+" "+String(body||"")+" "+decodedBody);
}
async function readWafBodySample(req,maxBytes=12000){
 let stream;try{stream=req.clone().body}catch{return ""}
 if(!stream)return "";
 const reader=stream.getReader(),chunks=[];let total=0;
 try{
  while(total<maxBytes){
   const part=await reader.read();if(part.done)break;
   const value=part.value||new Uint8Array(0),take=value.subarray(0,Math.min(value.length,maxBytes-total));
   chunks.push(take);total+=take.length;
   if(take.length<value.length||total>=maxBytes){await reader.cancel().catch(()=>{});break}
  }
 }catch{}finally{try{reader.releaseLock()}catch{}}
 const bytes=new Uint8Array(total);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 return new TextDecoder().decode(bytes);
}
export async function inspectZoneWaf(req,env,ip,path,method){
 if(!env.DB)return null;
 const cfg=await env.DB.prepare("SELECT enabled,mode FROM zone_waf_config WHERE id=1").first();if(!cfg?.enabled)return null;
 const rules=(await env.DB.prepare("SELECT rule_id,category,severity,action,threshold,window_seconds FROM zone_waf_rules WHERE enabled=1").all()).results||[],map=new Map(rules.map(x=>[x.rule_id,x])),url=new URL(req.url),target=(url.pathname+url.search).slice(0,9000);
 let body="";
 if(["POST","PUT","PATCH"].includes(method)){
  const ct=req.headers.get("content-type")||"";
  if(/application\/(?:json|x-www-form-urlencoded)|text\/plain/i.test(ct))body=(await readWafBodySample(req,12000)).slice(0,12000);
 }
 const make=(rule,score,status=403)=>({event:{rule_id:rule.rule_id,category:rule.category,severity:rule.severity,action:cfg.mode==="enforce"&&rule.action==="block"?"block":"monitor",score,status,detail:"Matched "+rule.rule_id+" signature"}});
 for(const [id,cat,sev] of R){const rule=map.get(id);if(rule&&matchWafSignature(id,target,body))return make(rule,sev==="critical"?95:85)}
 const mr=map.get("WAF-METHOD-001");if(mr&&!["GET","HEAD","POST","PUT","PATCH","DELETE","OPTIONS"].includes(method))return make(mr,50,405);
 if(ip&&ip!=="unknown"){
  const auth=path==="/api/admin/login"||path==="/api/admin/mfa/verify",write=path.startsWith("/api/")&&["POST","PUT","PATCH","DELETE"].includes(method),rule=auth?map.get("WAF-RATE-LOGIN"):write?map.get("WAF-RATE-API"):null;
  const rate=async r=>{if(!r)return null;const now=Date.now(),ms=Number(r.window_seconds||60)*1000,key="zwaf:"+r.rule_id+":"+await sha(ip),row=await env.DB.prepare("INSERT INTO zone_waf_rate_limits(bucket_key,window_start,request_count,updated_at) VALUES(?,?,1,?) ON CONFLICT(bucket_key) DO UPDATE SET request_count=CASE WHEN zone_waf_rate_limits.window_start<=? THEN 1 ELSE zone_waf_rate_limits.request_count+1 END,window_start=CASE WHEN zone_waf_rate_limits.window_start<=? THEN excluded.window_start ELSE zone_waf_rate_limits.window_start END,updated_at=excluded.updated_at RETURNING request_count").bind(key,now,now,now-ms,now-ms).first();return Number(row?.request_count||0)>Number(r.threshold||100)?make(r,70,429):null};
  const h=await rate(rule);if(h)return h;const g=await rate(map.get("WAF-RATE-GLOBAL"));if(g)return g;
 }
 return null;
}


