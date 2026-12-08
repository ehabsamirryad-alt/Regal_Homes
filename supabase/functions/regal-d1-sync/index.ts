import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const encoder = new TextEncoder();

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

function equalConstantTime(a: string, b: string): boolean {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const suppliedSecret = request.headers.get("x-regal-sync-secret") || "";
  const timestamp = Number(request.headers.get("x-regal-sync-timestamp") || 0);
  if (!suppliedSecret || !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 300000) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  let secretKeys: Record<string, string> = {};
  try { secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); } catch {}
  const serviceKey = secretKeys.default || Object.values(secretKeys)[0] || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "server_configuration_missing" }, 503);

  const apiHeaders = {
    apikey: serviceKey,
    authorization: "Bearer " + serviceKey,
    accept: "application/json",
  };

  const authUrl = supabaseUrl.replace(/\/+$/, "") + "/rest/v1/failover_sync_auth?id=eq.1&select=secret_sha256,enabled";
  const authResponse = await fetch(authUrl, { headers: apiHeaders, signal: AbortSignal.timeout(8000) });
  if (!authResponse.ok) return json({ ok: false, error: "sync_auth_unavailable" }, 503);
  const authRows = await authResponse.json();
  const authRow = Array.isArray(authRows) ? authRows[0] : null;
  if (!authRow?.enabled || !equalConstantTime(await sha256(suppliedSecret), String(authRow.secret_sha256 || ""))) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > 6000000) return json({ ok: false, error: "payload_too_large" }, 413);
  const raw = await request.text();
  if (encoder.encode(raw).length > 6000000) return json({ ok: false, error: "payload_too_large" }, 413);

  let payload: any;
  try { payload = JSON.parse(raw); } catch { return json({ ok: false, error: "invalid_json" }, 400); }

  if (
    typeof payload?.source_database_id !== "string" ||
    typeof payload?.sync_id !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(payload.sync_id) ||
    !Array.isArray(payload?.listings) ||
    !Array.isArray(payload?.translations) ||
    payload.listings.length > 1000 ||
    payload.translations.length > 10000 ||
    typeof payload?.checksum !== "string" ||
    !/^[0-9a-f]{64}$/i.test(payload.checksum)
  ) {
    return json({ ok: false, error: "invalid_sync_payload" }, 400);
  }

  const computedChecksum = await sha256(JSON.stringify({
    listings: payload.listings,
    translations: payload.translations,
  }));
  if (!equalConstantTime(computedChecksum, payload.checksum)) {
    return json({ ok: false, error: "snapshot_checksum_mismatch" }, 400);
  }

  const rpcResponse = await fetch(supabaseUrl.replace(/\/+$/, "") + "/rest/v1/rpc/apply_failover_snapshot", {
    method: "POST",
    headers: { ...apiHeaders, "content-type": "application/json", prefer: "return=representation" },
    body: JSON.stringify({
      p_source_database_id: payload.source_database_id,
      p_sync_id: payload.sync_id,
      p_listings: payload.listings,
      p_translations: payload.translations,
      p_checksum: payload.checksum,
    }),
    signal: AbortSignal.timeout(20000),
  });

  const rpcBody = await rpcResponse.text();
  if (!rpcResponse.ok) {
    console.error("failover_snapshot_rpc_failed", rpcResponse.status);
    return json({ ok: false, error: "snapshot_apply_failed", status: rpcResponse.status }, 502);
  }

  let result: unknown = null;
  try { result = JSON.parse(rpcBody); } catch { result = rpcBody.slice(0, 300); }
  return json({ ok: true, result });
});
