import postgres from "postgres";

const NEON_TABLES = [
  "sentinel_admin_change_log","sentinel_alerts","sentinel_backup_status",
  "sentinel_daily_reports","sentinel_firewall_blocks","sentinel_learning_events",
  "sentinel_recommendation_log","sentinel_retention_archive",
  "waf_intel_audit_control","waf_intel_cve_assessments","waf_intel_indicators",
  "waf_intel_indicators_bootstrap","waf_intel_schedule_runs","waf_intel_sources",
  "waf_intel_sync_state","waf_learning_feedback","waf_rule_candidates",
  "waf_rule_revisions","waf_site_asset_inventory","waf_staging_test_control",
  "waf_update_runs","zone_waf_config","zone_waf_events",
  "zone_waf_rate_limits","zone_waf_rules"
];
const D1_ONLY_TABLES = [
  "admin_config","admin_login_attempts","admin_mfa_challenges",
  "admin_mfa_config","admin_mfa_enrollments","admin_mfa_recovery_codes",
  "admin_sessions","admin_settings","api_rate_limits","login_attempts",
  "trusted_devices","security_events","listings","listing_translations"
];
const NEON_STATEMENT = Symbol("neon-statement");
let cachedClient;
let cachedConnectionString;

function replacePlaceholders(sql) {
  let out="", index=0, quote=null, lineComment=false, blockComment=false;
  for(let i=0;i<sql.length;i++){
    const ch=sql[i],next=sql[i+1];
    if(lineComment){out+=ch;if(ch==="\n")lineComment=false;continue;}
    if(blockComment){out+=ch;if(ch==="*"&&next==="/"){out+="/";i++;blockComment=false;}continue;}
    if(quote){
      out+=ch;
      if(ch===quote){
        if(next===quote){out+=next;i++;}
        else quote=null;
      }else if(ch==="\\"&&quote==="'"&&next){out+=next;i++;}
      continue;
    }
    if(ch==="-"&&next==="-"){out+="--";i++;lineComment=true;continue;}
    if(ch==="/"&&next==="*"){out+="/*";i++;blockComment=true;continue;}
    if(ch==="'"||ch==='"'){quote=ch;out+=ch;continue;}
    if(ch==="?"){out+="$"+(++index);continue;}
    out+=ch;
  }
  return out;
}

export function translateSqliteQuery(input) {
  let sql=String(input||"").trim();
  const ignore=/^INSERT\s+OR\s+IGNORE\s+INTO\b/i.test(sql);
  if(ignore)sql=sql.replace(/^INSERT\s+OR\s+IGNORE\s+INTO\b/i,"INSERT INTO");
  sql=sql.replace(/GROUP_CONCAT\(\s*DISTINCT\s+([^)]+)\)/gi,"STRING_AGG(DISTINCT $1, ',')");
  sql=sql.replace(/GROUP_CONCAT\(\s*([^)]+)\)/gi,"STRING_AGG($1, ',')");
  if(ignore&&!/\bON\s+CONFLICT\b/i.test(sql))sql=sql.replace(/;\s*$/,"")+" ON CONFLICT DO NOTHING";
  return replacePlaceholders(sql);
}

function neonTablesIn(sql) {
  return NEON_TABLES.filter(name=>new RegExp("\\b"+name+"\\b","i").test(sql));
}
function d1TablesIn(sql) {
  return D1_ONLY_TABLES.filter(name=>new RegExp("\\b"+name+"\\b","i").test(sql));
}
function qualifySecurityTables(sql) {
  const names = [...NEON_TABLES].sort((a,b)=>b.length-a.length).join("|");
  const pattern = new RegExp("(\\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\\s+(?:ONLY\\s+)?)(?:\\\"?)("+names+")(?:\\\"?)(?!\\s*\\.)","gi");
  return String(sql).replace(pattern, (_match, prefix, table) => prefix + "security." + table);
}
function routeForSql(sql) {
  const neon=neonTablesIn(sql),d1=d1TablesIn(sql);
  if(neon.length&&d1.length)throw new Error("cross_database_query_not_supported: "+[...new Set([...neon,...d1])].join(","));
  return neon.length?"neon":"d1";
}
function clientFor(binding) {
  const connectionString=binding?.connectionString;
  if(typeof connectionString!=="string"||!connectionString.startsWith("postgres"))
    throw new Error("security_db_binding_unavailable");
  if(!cachedClient||cachedConnectionString!==connectionString){
    if(cachedClient)cachedClient.end({timeout:0}).catch(()=>{});
    cachedClient=postgres(connectionString,{max:5,idle_timeout:20,connect_timeout:10});
    cachedConnectionString=connectionString;
  }
  return cachedClient;
}

class NeonStatement {
  constructor(binding,query){this.binding=binding;this.query=query;this.values=[];this[NEON_STATEMENT]=true;}
  bind(...values){this.values=values;return this;}
  snapshot(){return {query:translateSqliteQuery(qualifySecurityTables(this.query)),values:this.values};}
  async execute(tx){
    const {query,values}=this.snapshot();
    return (tx||clientFor(this.binding)).unsafe(query,values);
  }
  async first(column){
    const rows=await this.execute(),row=rows[0]??null;
    return column&&row?row[column]??null:row;
  }
  async all(){
    const rows=await this.execute();
    return {results:rows,success:true,meta:{changes:rows.count??rows.length}};
  }
  async run(){
    const rows=await this.execute();
    return {results:rows,success:true,meta:{changes:rows.count??rows.length,last_row_id:null}};
  }
  async raw(){
    const rows=await this.execute();
    return rows.map(row=>Object.values(row));
  }
}

async function neonBatch(binding,statements){
  const client=clientFor(binding);
  return client.begin(async tx=>{
    const results=[];
    for(const statement of statements){
      const rows=await statement.execute(tx);
      results.push({results:rows,success:true,meta:{changes:rows.count??rows.length,last_row_id:null}});
    }
    return results;
  });
}

export function routeSecurityDatabase(env) {
  if(!env?.DB)return env;
  const d1=env.DB,binding=env.SECURITY_DB,neonDisabled=env.NEON_SECURITY_DISABLED==="1";
  if(!binding&&!neonDisabled)throw new Error("security_db_binding_unavailable");
  const db={
    prepare(query){
      const route=routeForSql(String(query));
      return route==="neon"&&!neonDisabled?new NeonStatement(binding,String(query)):d1.prepare(query);
    },
    batch(statements){
      const neon=statements.map(statement=>statement?.[NEON_STATEMENT]===true);
      if(neon.some(Boolean)&&!neon.every(Boolean))throw new Error("cross_database_batch_not_supported");
      return neon.every(Boolean)?neonBatch(binding,statements):d1.batch(statements);
    },
    exec(query){
      const route=routeForSql(String(query));
      if(route==="d1"||neonDisabled)return d1.exec(query);
      return clientFor(binding).unsafe(translateSqliteQuery(qualifySecurityTables(String(query))));
    }
  };
  const routed=Object.create(env);
  Object.defineProperty(routed,"DB",{value:db,enumerable:true});
  return routed;
}
