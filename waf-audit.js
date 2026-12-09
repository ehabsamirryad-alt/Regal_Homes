function cpeDetails(cve){
 const found=[];
 const visit=nodes=>{for(const node of nodes||[]){for(const item of node.cpeMatch||[]){const criteria=String(item.criteria||"");if(!criteria.startsWith("cpe:2.3:"))continue;const p=criteria.split(":");found.push({criteria,vendor:p[3]||"",product:p[4]||"",version:p[5]||"*",vulnerable:!!item.vulnerable,versionStartIncluding:item.versionStartIncluding||null,versionStartExcluding:item.versionStartExcluding||null,versionEndIncluding:item.versionEndIncluding||null,versionEndExcluding:item.versionEndExcluding||null})}visit(node.children||[])}};
 for(const config of cve.configurations||[])visit(config.nodes||[]);
 const unique=new Map(found.map(x=>[x.criteria+"|"+x.versionStartIncluding+"|"+x.versionEndIncluding,x]));
 return [...unique.values()];
}
function cvssDetails(cve){
 const metrics=cve.metrics||{},metric=(metrics.cvssMetricV40||metrics.cvssMetricV31||metrics.cvssMetricV30||metrics.cvssMetricV2||[])[0],data=metric?.cvssData||{},score=Number.isFinite(Number(data.baseScore))?Number(data.baseScore):null,severity=String(data.baseSeverity||metric?.baseSeverity||"").toLowerCase();
 return {version:data.version||null,score,severity:["critical","high","medium","low"].includes(severity)?severity:null};
}
export function buildCveAssessmentStatements(env,cve,assets,now=Date.now()){
 const id=String(cve?.id||"");if(!/^CVE-\d{4}-\d{4,}$/.test(id))return [];
 const cpes=cpeDetails(cve),products=cpes.map(x=>({vendor:x.vendor,product:x.product,version:x.version,criteria:x.criteria,vulnerable:x.vulnerable,versionStartIncluding:x.versionStartIncluding,versionStartExcluding:x.versionStartExcluding,versionEndIncluding:x.versionEndIncluding,versionEndExcluding:x.versionEndExcluding})),matches=[];
 for(const cpe of cpes)for(const asset of assets||[])if(asset.cpe_vendor&&asset.cpe_product&&asset.cpe_vendor.toLowerCase()===cpe.vendor.toLowerCase()&&asset.cpe_product.toLowerCase()===cpe.product.toLowerCase())matches.push({asset_key:asset.asset_key,product:asset.product,asset_version:asset.version,cpe_vendor:cpe.vendor,cpe_product:cpe.product,affected_version:cpe.version,version_constraints:{start_including:cpe.versionStartIncluding,start_excluding:cpe.versionStartExcluding,end_including:cpe.versionEndIncluding,end_excluding:cpe.versionEndExcluding},version_verified:!!asset.version&&asset.version!=="managed"});
 const cvss=cvssDetails(cve),status=matches.length?(matches.some(x=>x.version_verified)?"potential_match_version_review":"potential_match_version_unknown"):(cpes.length?"no_exact_asset_match":"cpe_data_unavailable"),reason=matches.length?"يوجد تطابق مبدئي في المورّد والمنتج؛ يلزم التحقق من الإصدار المتأثر قبل تأكيد الصلة.":cpes.length?"بيانات NVD تتضمن منتجات CPE، لكن لا يوجد تطابق دقيق مع سجل الأصول الحالي.":"لم يوفر سجل NVD بيانات CPE كافية للمطابقة؛ يلزم فحص يدوي.";
 const assessment=env.DB.prepare("INSERT INTO waf_intel_cve_assessments(cve_id,identifier_valid,nvd_verified,cisa_kev,cvss_version,cvss_score,cvss_severity,affected_products_json,cpe_matches_json,asset_match_status,asset_match_reason,published_at,last_modified_at,verified_at,updated_at) VALUES(?,1,1,COALESCE((SELECT cisa_kev FROM waf_intel_cve_assessments WHERE cve_id=?),0),?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(cve_id) DO UPDATE SET identifier_valid=1,nvd_verified=1,cvss_version=excluded.cvss_version,cvss_score=excluded.cvss_score,cvss_severity=excluded.cvss_severity,affected_products_json=excluded.affected_products_json,cpe_matches_json=excluded.cpe_matches_json,asset_match_status=excluded.asset_match_status,asset_match_reason=excluded.asset_match_reason,published_at=excluded.published_at,last_modified_at=excluded.last_modified_at,verified_at=excluded.verified_at,updated_at=excluded.updated_at")
  .bind(id,id,cvss.version,cvss.score,cvss.severity,JSON.stringify(products).slice(0,20000),JSON.stringify(matches).slice(0,12000),status,reason,String(cve.published||""),String(cve.lastModified||""),now,now);
 const indicatorUpdates=[
  env.DB.prepare("UPDATE waf_intel_indicators SET severity=COALESCE(?,severity),confidence=95,updated_at=? WHERE indicator_id=?").bind(cvss.severity,now,"nvd-cve:"+id),
  env.DB.prepare("UPDATE waf_intel_indicators SET severity=COALESCE(?,severity),confidence=95,updated_at=? WHERE indicator_id=?").bind(cvss.severity,now,"cisa-kev:"+id)
 ];
 return [assessment,...indicatorUpdates];
}
export async function markCisaKevIds(env,ids,now=Date.now()){
 await env.DB.prepare("UPDATE waf_intel_cve_assessments SET cisa_kev=0,updated_at=?").bind(now).run();
 let changed=0;
 for(let i=0;i<ids.length;i+=100){const batch=ids.slice(i,i+100).map(id=>env.DB.prepare("INSERT INTO waf_intel_cve_assessments(cve_id,identifier_valid,nvd_verified,cisa_kev,asset_match_status,asset_match_reason,verified_at,updated_at) VALUES(?,1,0,1,'needs_review','CISA KEV confirms exploitation; NVD CPE/product mapping is pending.',?,?) ON CONFLICT(cve_id) DO UPDATE SET identifier_valid=1,cisa_kev=1,verified_at=excluded.verified_at,updated_at=excluded.updated_at").bind(id,now,now));await env.DB.batch(batch);changed+=batch.length}
 return changed;
}
export async function getWafAuditSummary(env){
 const [assets,validation,mapping,overlaps,invalid,scheduleRuns,syncProgress]=await Promise.all([
  env.DB.prepare("SELECT asset_key,vendor,product,version,asset_type,evidence,source,observed_at,confidence FROM waf_site_asset_inventory ORDER BY asset_type,product").all(),
  env.DB.prepare("SELECT COUNT(*) total,SUM(identifier_valid) valid_ids,SUM(nvd_verified) nvd_verified,SUM(cisa_kev) cisa_kev,SUM(CASE WHEN nvd_verified=0 AND cisa_kev=0 THEN 1 ELSE 0 END) pending_source_verification FROM waf_intel_cve_assessments").first(),
  env.DB.prepare("SELECT asset_match_status,COUNT(*) count FROM waf_intel_cve_assessments GROUP BY asset_match_status ORDER BY asset_match_status").all(),
  env.DB.prepare("SELECT COUNT(*) count FROM (SELECT LOWER(TRIM(indicator_value)) value FROM waf_intel_indicators WHERE indicator_type='cve' GROUP BY LOWER(TRIM(indicator_value)) HAVING COUNT(DISTINCT source_id)>1)").first(),
  env.DB.prepare("SELECT COUNT(*) count FROM waf_intel_cve_assessments WHERE identifier_valid=0").first(),
  env.DB.prepare("SELECT run_id,cron,started_at,completed_at,status,sources_total,sources_succeeded,sources_partial,sources_failed,items_seen,items_added,items_updated,error_summary FROM waf_intel_schedule_runs ORDER BY started_at DESC LIMIT 20").all(),
  env.DB.prepare("SELECT source_id,window_start,window_end,next_start_index,total_results,last_completed_at,updated_at FROM waf_intel_sync_state WHERE source_id='nvd-cve'").first()
 ]);
 const rows=(await env.DB.prepare("SELECT cve_id,cvss_score,cvss_severity,asset_match_status,asset_match_reason,cisa_kev,nvd_verified,last_modified_at FROM waf_intel_cve_assessments ORDER BY COALESCE(cvss_score,0) DESC,verified_at DESC LIMIT 30").all()).results||[];
 return {assets:assets.results||[],schedule_runs:scheduleRuns.results||[],nvd_sync_progress:syncProgress||null,validation:{...(validation||{}),invalid_ids:Number(invalid?.count||0),cross_source_overlaps:Number(overlaps?.count||0)},mapping:mapping.results||[],priority_assessments:rows,inventory_scope:"Observed Worker bindings and local module imports only. Managed platform versions are not exposed; external service dependencies outside Worker bindings/imports may require owner confirmation."};
}


