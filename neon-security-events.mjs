import { neonQuery } from "./neon-db.mjs";

function serializeDetail(value) {
  if (value == null) return null;
  return typeof value === "string" ? value : JSON.stringify(value);
}

const INSERT_EVENT_SQL = "INSERT INTO security.security_events " +
  "(event_key,event_type,severity,ip,user_agent,route,detail,created_at) " +
  "VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (event_key) DO NOTHING";

export async function writeNeonSecurityEvent(env, event) {
  const eventId = String(event.event_id || crypto.randomUUID());
  const createdAt = Number(event.created_at || Date.now());
  const payload = {
    event_id: eventId,
    event_type: String(event.event_type || "security_event").slice(0, 120),
    severity: String(event.severity || "info").slice(0, 20),
    ip: event.ip == null ? null : String(event.ip).slice(0, 128),
    user_agent: event.user_agent == null ? null : String(event.user_agent).slice(0, 1024),
    route: event.route == null ? null : String(event.route).slice(0, 512),
    detail: serializeDetail(event.detail),
    created_at: createdAt
  };
  try {
    await neonQuery(env, INSERT_EVENT_SQL, [
      payload.event_id,payload.event_type,payload.severity,payload.ip,
      payload.user_agent,payload.route,payload.detail,payload.created_at
    ]);
    return { delivered: true, event_id: eventId };
  } catch (neonError) {
    const d1 = env.D1_DB || env.DB;
    if (!d1) throw neonError;
    await d1.prepare(
      "INSERT INTO neon_security_event_outbox " +
      "(event_id,event_type,severity,ip,user_agent,route,detail,created_at,enqueued_at) " +
      "VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING"
    ).bind(
      payload.event_id,payload.event_type,payload.severity,payload.ip,payload.user_agent,
      payload.route,payload.detail,payload.created_at,Date.now()
    ).run();
    console.error("neon_security_event_queued", eventId, String(neonError?.message || neonError).slice(0, 180));
    return { delivered: false, queued: true, event_id: eventId };
  }
}

export async function flushNeonSecurityEventOutbox(env, limit = 100) {
  const d1 = env.D1_DB || env.DB;
  if (!d1) throw new Error("d1_outbox_binding_missing");
  const pending = await d1.prepare(
    "SELECT event_id,event_type,severity,ip,user_agent,route,detail,created_at " +
    "FROM neon_security_event_outbox ORDER BY enqueued_at,event_id LIMIT ?"
  ).bind(Math.max(1, Math.min(500, Number(limit) || 100))).all();
  const rows = pending.results || [];
  let delivered = 0, failed = 0;
  for (const row of rows) {
    try {
      await neonQuery(env, INSERT_EVENT_SQL, [
        row.event_id,row.event_type,row.severity,row.ip,row.user_agent,row.route,row.detail,row.created_at
      ]);
      await d1.prepare("DELETE FROM neon_security_event_outbox WHERE event_id=?").bind(row.event_id).run();
      delivered++;
    } catch (error) {
      failed++;
      await d1.prepare(
        "UPDATE neon_security_event_outbox SET attempts=attempts+1,last_error=? WHERE event_id=?"
      ).bind(String(error?.message || error).slice(0, 500), row.event_id).run().catch(() => {});
    }
  }
  return { pending: rows.length, delivered, failed };
}
