import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const encoder = new TextEncoder();
const STAGING_SOURCE = "cc08fd81-dbd4-4b4a-9bba-596385788c3d";
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function constantTimeEqual(a: string, b: string): boolean {
  const x = encoder.encode(a), y = encoder.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}
async function sha256(value: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}
Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const suppliedSecret = request.headers.get("x-regal-sync-secret") || "";
  const timestampText = request.headers.get("x-regal-sync-timestamp") || "";
  const timestamp = Number(timestampText);
  if (!suppliedSecret || !/^\d{13}$/.test(timestampText) ||
      !Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > 300000) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > 6000000) return json({ ok: false, error: "payload_too_large" }, 413);
  const raw = await request.text();
  if (encoder.encode(raw).length > 6000000) return json({ ok: false, error: "payload_too_large" }, 413);
  let payload: any;
  try { payload = JSON.parse(raw); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  if (payload?.source_database_id !== STAGING_SOURCE ||
      typeof payload?.sync_id !== "string" || !/^[0-9a-f-]{36}$/i.test(payload.sync_id) ||
      !Array.isArray(payload?.listings) || !Array.isArray(payload?.translations) ||
      payload.listings.length > 1000 || payload.translations.length > 10000 ||
      typeof payload?.checksum !== "string" || !/^[0-9a-f]{64}$/i.test(payload.checksum)) {
    return json({ ok: false, error: "invalid_staging_snapshot" }, 400);
  }
  const computedChecksum = await sha256(JSON.stringify({
    listings: payload.listings,
    translations: payload.translations,
  }));
  if (!constantTimeEqual(computedChecksum, payload.checksum)) {
    return json({ ok: false, error: "snapshot_checksum_mismatch" }, 400);
  }
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "server_configuration_missing" }, 503);
  const rpcResponse = await fetch(supabaseUrl.replace(/\/+$/, "") +
    "/rest/v1/rpc/apply_staging_failover_snapshot_secure", {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: "Bearer " + serviceKey,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      p_source_database_id: payload.source_database_id,
      p_sync_id: payload.sync_id,
      p_listings: payload.listings,
      p_translations: payload.translations,
      p_checksum: payload.checksum,
      p_secret_sha256: await sha256(suppliedSecret),
      p_timestamp_ms: timestamp,
    }),
    signal: AbortSignal.timeout(20000),
  });
  const rpcBody = await rpcResponse.text();
  if (!rpcResponse.ok) {
    console.error("staging_snapshot_apply_failed", rpcResponse.status);
    return json({ ok: false, error: "staging_snapshot_apply_failed", status: rpcResponse.status }, 502);
  }
  let result: unknown = null;
  try { result = JSON.parse(rpcBody); } catch {}
  return json({ ok: true, result });
});
