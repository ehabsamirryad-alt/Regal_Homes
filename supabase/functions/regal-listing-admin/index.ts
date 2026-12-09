import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const enc = new TextEncoder();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));
function safeEqual(a: string, b: string) {
  const x = enc.encode(a), y = enc.encode(b); let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}
function parsePhotos(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter(x => typeof x === "string").slice(0, 4);
  if (typeof value === "string") { try { const v = JSON.parse(value); return Array.isArray(v) ? v.filter(x => typeof x === "string").slice(0, 4) : []; } catch { return []; } }
  return [];
}
function cleanListing(v: any) {
  const title = String(v?.title || "").trim(), location = String(v?.location || "").trim();
  if (!title || title.length > 240 || !location || location.length > 160) throw new Error("invalid_title_or_location");
  const status = String(v.status || "published").slice(0, 30);
  return {
    title, description: String(v.description || "").slice(0, 12000),
    deal_type: String(v.deal_type || "بيع").slice(0, 40),
    property_type: String(v.property_type || "شقة").slice(0, 80),
    location, address: String(v.address || "").slice(0, 500),
    price: Number.isFinite(Number(v.price)) && Number(v.price) > 0 ? Number(v.price) : null,
    price_period: String(v.price_period || "").slice(0, 80),
    area: Number.isFinite(Number(v.area)) && Number(v.area) > 0 ? Number(v.area) : null,
    bedrooms: Math.max(0, Math.min(50, Math.trunc(Number(v.bedrooms) || 0))),
    bathrooms: Math.max(0, Math.min(50, Math.trunc(Number(v.bathrooms) || 0))),
    status, photos: JSON.stringify(parsePhotos(v.photos)),
    updated_at: new Date().toISOString()
  };
}

Deno.serve(async (req: Request) => {
  if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method)) return json({ ok: false, error: "method_not_allowed" }, 405);
  const secret = req.headers.get("x-regal-sync-secret") || "";
  const ts = Number(req.headers.get("x-regal-sync-timestamp") || 0);
  if (!secret || !Number.isFinite(ts) || Math.abs(Date.now() - ts) > 300000) return json({ ok: false, error: "unauthorized" }, 401);

  const base = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  let keys: Record<string,string> = {};
  try { keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); } catch {}
  const key = keys.default || Object.values(keys)[0] || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!base || !key) return json({ ok: false, error: "server_configuration_missing" }, 503);
  const headers = { apikey: key, authorization: "Bearer " + key, accept: "application/json" };

  try {
    const auth = await fetch(base + "/rest/v1/failover_sync_auth?enabled=eq.true&select=secret_sha256", { headers, signal: AbortSignal.timeout(8000) });
    if (!auth.ok) return json({ ok: false, error: "auth_store_unavailable" }, 503);
    const rows = await auth.json(), incomingHash = await sha256(secret);
    if (!Array.isArray(rows) || !rows.some(row => safeEqual(incomingHash, String(row.secret_sha256 || "")))) return json({ ok: false, error: "unauthorized" }, 401);

    const url = new URL(req.url), action = url.searchParams.get("action") || "";
    const isMultipart = req.headers.get("content-type")?.includes("multipart/form-data") || false;
    const payload = req.method === "GET" || isMultipart ? {} : await req.json().catch(() => ({}));
    const rest = async (path: string, init: RequestInit = {}) => {
      const r = await fetch(base + path, { ...init, headers: { ...headers, ...(init.headers || {}) }, signal: AbortSignal.timeout(15000) });
      const body = await r.text();
      if (!r.ok) throw new Error("database_http_" + r.status + ":" + body.slice(0, 240));
      return { response: r, body: body ? JSON.parse(body) : null };
    };
    const listingUrl = (id: string) => "/rest/v1/listings?id=eq." + encodeURIComponent(id) + "&select=*";
    const storageObjectUrl = (path: string) => base + "/storage/v1/object/property-images/" + path.split("/").map(encodeURIComponent).join("/");
    const publicObjectUrl = (path: string) => base + "/storage/v1/object/public/property-images/" + path.split("/").map(encodeURIComponent).join("/");
    const removeStorageObject = async (path: string): Promise<boolean> => {
      const response = await fetch(storageObjectUrl(path), { method: "DELETE", headers, signal: AbortSignal.timeout(10000) });
      return response.ok || response.status === 404;
    };
    const cleanupNewAssets = async (assets: Array<{ asset_id?: string; object_path: string }>) => {
      const failures: string[] = [];
      for (const asset of [...assets].reverse()) {
        try {
          if (!await removeStorageObject(asset.object_path)) { failures.push(asset.object_path); continue; }
          if (asset.asset_id) await rest("/rest/v1/listing_assets?asset_id=eq." + encodeURIComponent(asset.asset_id), { method: "DELETE" });
          else await rest("/rest/v1/listing_assets?object_path=eq." + encodeURIComponent(asset.object_path), { method: "DELETE" });
        } catch { failures.push(asset.object_path); }
      }
      return failures;
    };
    const removeObsoleteAssets = async (listingId: string, keepUrls: string[]) => {
      const existing = await rest("/rest/v1/listing_assets?listing_id=eq." + encodeURIComponent(listingId) + "&select=asset_id,object_path");
      const failures: string[] = [];
      for (const asset of existing.body || []) {
        if (keepUrls.includes(publicObjectUrl(String(asset.object_path)))) continue;
        try {
          if (!await removeStorageObject(String(asset.object_path))) { failures.push(String(asset.object_path)); continue; }
          await rest("/rest/v1/listing_assets?asset_id=eq." + encodeURIComponent(asset.asset_id), { method: "DELETE" });
        } catch { failures.push(String(asset.object_path)); }
      }
      if (failures.length) throw new Error("obsolete_image_cleanup_pending_" + failures.length);
    };
    const persistListingPhotos = async (listingId: string, input: unknown, createdAssets: Array<{ asset_id?: string; object_path: string }> = []): Promise<string[]> => {
      const values = parsePhotos(input).slice(0, 4), urls: string[] = [];
      for (const value of values) {
        if (!value.startsWith("data:")) { urls.push(value); continue; }
        const match = value.match(/^data:(image\/(?:jpeg|png|webp|avif));base64,([A-Za-z0-9+/=]+)$/);
        if (!match) throw new Error("invalid_legacy_image_data_url");
        const mime = match[1], binary = atob(match[2]), bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        if (!bytes.length || bytes.length > 8388608) throw new Error("legacy_image_size_limit");
        const ext = ({ "image/jpeg":"jpg", "image/png":"png", "image/webp":"webp", "image/avif":"avif" } as Record<string,string>)[mime];
        const path = listingId + "/" + crypto.randomUUID() + "." + ext;
        const uploaded = await fetch(storageObjectUrl(path), {
          method: "POST", headers: { apikey: key, authorization: "Bearer " + key, "content-type": mime, "x-upsert": "false" }, body: bytes, signal: AbortSignal.timeout(20000)
        });
        if (!uploaded.ok) throw new Error("legacy_image_storage_upload_failed_" + uploaded.status);
        try {
          const saved = await rest("/rest/v1/listing_assets", { method: "POST", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ listing_id: listingId, object_path: path, content_type: mime, byte_size: bytes.length, alt_text: "", sort_order: urls.length }) });
          createdAssets.push({ asset_id: saved.body?.[0]?.asset_id, object_path: path });
          urls.push(publicObjectUrl(path));
        } catch (error) {
          const cleaned = await removeStorageObject(path).catch(() => false);
          if (!cleaned) console.error("regal_storage_orphan_cleanup_pending", path);
          throw error;
        }
      }
      return urls.slice(0, 4);
    };

    if (req.method === "GET" && action === "migration_status") {
      const { body } = await rest("/rest/v1/legacy_migration_status?id=eq.1&select=*");
      return json({ ok: true, migration: body?.[0] || null });
    }

    if (req.method === "POST" && action === "finalize_import") {
      const sourceId = String(payload.source_database_id || ""), checksum = String(payload.checksum || "");
      const listingCount = Number(payload.listing_count), translationCount = Number(payload.translation_count);
      if (!/^[0-9a-f-]{36}$/i.test(sourceId) || !/^[0-9a-f]{64}$/i.test(checksum) || !Number.isInteger(listingCount) || listingCount < 0 || !Number.isInteger(translationCount) || translationCount < 0)
        return json({ ok: false, error: "invalid_migration_manifest" }, 400);
      const now = new Date().toISOString();
      await rest("/rest/v1/legacy_migration_status?on_conflict=id", { method: "POST", headers: { "content-type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ id: 1, source_database_id: sourceId, checksum, status: "completed", listing_count: listingCount, translation_count: translationCount, completed_at: now, updated_at: now }) });
      await rest("/rest/v1/failover_health?id=eq.1", { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ sync_status: "healthy", last_success_at: now, last_row_count: listingCount, updated_at: now }) });
      return json({ ok: true, status: "completed", listing_count: listingCount, translation_count: translationCount });
    }

    if (req.method === "GET" && action === "list") {
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit")) || 25));
      const offset = Math.max(0, Math.min(10000, Number(url.searchParams.get("offset")) || 0));
      const status = url.searchParams.get("status");
      const filter = status === "draft" || status === "published" ? "&status=eq." + status : "";
      const { response, body } = await rest("/rest/v1/listings?select=*&order=created_at.desc&limit=" + limit + "&offset=" + offset + filter, { headers: { Prefer: "count=exact" } });
      const range = response.headers.get("content-range") || "";
      const total = Number(range.split("/")[1]) || body.length;
      return json({ ok: true, items: body, total, limit, offset, hasMore: offset + body.length < total, nextOffset: offset + body.length });
    }

    if (req.method === "GET" && action === "get") {
      const id = url.searchParams.get("id") || "";
      if (!id) return json({ ok: false, error: "listing_id_required" }, 400);
      const { body } = await rest(listingUrl(id));
      if (!body?.length) return json({ ok: false, error: "not_found" }, 404);
      return json({ ok: true, item: body[0] });
    }

    if (req.method === "POST" && req.headers.get("content-type")?.includes("multipart/form-data")) {
      if (action !== "upload") return json({ ok: false, error: "invalid_action" }, 400);
      const form = await req.formData(), id = String(form.get("listing_id") || ""), file = form.get("file");
      if (!id || !(file instanceof File)) return json({ ok: false, error: "listing_and_file_required" }, 400);
      if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.type) || file.size < 1 || file.size > 8388608)
        return json({ ok: false, error: "unsupported_image_or_size" }, 400);
      const exists = await rest(listingUrl(id));
      if (!exists.body?.length) return json({ ok: false, error: "listing_not_found" }, 404);
      const current = parsePhotos(exists.body[0].photos);
      if (current.length >= 4) return json({ ok: false, error: "image_limit_reached" }, 409);
      const ext = ({ "image/jpeg":"jpg", "image/png":"png", "image/webp":"webp", "image/avif":"avif" } as Record<string,string>)[file.type];
      const path = id + "/" + crypto.randomUUID() + "." + ext;
      const upload = await fetch(base + "/storage/v1/object/property-images/" + path.split("/").map(encodeURIComponent).join("/"), {
        method: "POST", headers: { apikey: key, authorization: "Bearer " + key, "content-type": file.type, "x-upsert": "false" }, body: file, signal: AbortSignal.timeout(20000)
      });
      if (!upload.ok) return json({ ok: false, error: "storage_upload_failed", status: upload.status }, 502);
      const asset = { listing_id: id, object_path: path, content_type: file.type, byte_size: file.size, alt_text: String(form.get("alt_text") || "").slice(0, 240), sort_order: Math.max(0, Math.min(3, Number(form.get("sort_order")) || 0)) };
      let saved: any = null, assetSaved = false;
      try {
        saved = await rest("/rest/v1/listing_assets", { method: "POST", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify(asset) });
        assetSaved = true;
        const publicUrl = publicObjectUrl(path), photos = [...current, publicUrl].slice(0, 4);
        await rest(listingUrl(id), { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ photos: JSON.stringify(photos), updated_at: new Date().toISOString() }) });
        return json({ ok: true, asset: saved.body?.[0] || asset, url: publicUrl });
      } catch (error) {
        const cleaned = await removeStorageObject(path).catch(() => false);
        if (assetSaved && cleaned) await rest("/rest/v1/listing_assets?object_path=eq." + encodeURIComponent(path), { method: "DELETE" }).catch(() => null);
        if (!cleaned) console.error("regal_storage_orphan_cleanup_pending", path);
        throw error;
      }
    }


    if (req.method === "POST" && action === "import_batch") {
      const listings = Array.isArray(payload.listings) ? payload.listings : [];
      const translations = Array.isArray(payload.translations) ? payload.translations : [];
      if (listings.length > 100 || translations.length > 500) return json({ ok: false, error: "batch_limit_exceeded" }, 413);
      const normalized = listings.map((v: any) => {
        if (!v?.id) throw new Error("listing_id_required");
        const clean = cleanListing(v);
        return { id: String(v.id), ...clean, created_at: String(v.created_at || new Date().toISOString()), updated_at: String(v.updated_at || clean.updated_at) };
      });
      if (normalized.length) {
        const withoutPhotos = normalized.map((v: any) => ({ ...v, photos: "[]" }));
        await rest("/rest/v1/listings?on_conflict=id", { method: "POST", headers: { "content-type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(withoutPhotos) });
        for (const v of normalized) {
          const photoUrls = await persistListingPhotos(String(v.id), v.photos);
          await rest(listingUrl(String(v.id)), { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ photos: JSON.stringify(photoUrls) }) });
        }
      }
      if (translations.length) {
        const cleanTranslations = translations.map((t: any) => {
          if (!t.listing_id || !(/^[a-z]{2}(?:-[A-Z]{2})?$/.test(String(t.target_lang || ""))) || !/^[0-9a-f]{64}$/i.test(String(t.source_hash || ""))) throw new Error("invalid_translation");
          return { listing_id: String(t.listing_id), target_lang: t.target_lang, source_hash: t.source_hash, title: t.title ?? null, description: t.description ?? null, location: t.location ?? null, address: t.address ?? null, deal_type: t.deal_type ?? null, property_type: t.property_type ?? null, price_period: t.price_period ?? null, updated_at: String(t.updated_at || new Date().toISOString()) };
        });
        await rest("/rest/v1/listing_translations?on_conflict=listing_id,target_lang,source_hash", { method: "POST", headers: { "content-type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(cleanTranslations) });
      }
      return json({ ok: true, listings: normalized.length, translations: translations.length });
    }

    if (req.method === "POST" && action === "delete_asset") {
      const assetId = String(payload.asset_id || "");
      if (!assetId) return json({ ok: false, error: "asset_id_required" }, 400);
      const assetRows = await rest("/rest/v1/listing_assets?asset_id=eq." + encodeURIComponent(assetId) + "&select=listing_id,object_path");
      const asset = assetRows.body?.[0];
      if (!asset) return json({ ok: false, error: "asset_not_found" }, 404);
      const storageDelete = await fetch(base + "/storage/v1/object/property-images/" + String(asset.object_path).split("/").map(encodeURIComponent).join("/"), { method: "DELETE", headers, signal: AbortSignal.timeout(10000) });
      if (!storageDelete.ok && storageDelete.status !== 404) throw new Error("storage_delete_failed_" + storageDelete.status);
      await rest("/rest/v1/listing_assets?asset_id=eq." + encodeURIComponent(assetId), { method: "DELETE" });
      const listingRows = await rest(listingUrl(String(asset.listing_id)));
      if (listingRows.body?.[0]) {
        const publicUrl = base + "/storage/v1/object/public/property-images/" + String(asset.object_path).split("/").map(encodeURIComponent).join("/");
        const photos = parsePhotos(listingRows.body[0].photos).filter(x => x !== publicUrl);
        await rest(listingUrl(String(asset.listing_id)), { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ photos: JSON.stringify(photos), updated_at: new Date().toISOString() }) });
      }
      return json({ ok: true });
    }

    if (req.method === "POST" && action === "create") {
      const v = cleanListing(payload), id = crypto.randomUUID(), now = new Date().toISOString();
      const inputPhotos = v.photos, createdAssets: Array<{ asset_id?: string; object_path: string }> = [];
      const { body } = await rest("/rest/v1/listings", { method: "POST", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ id, ...v, photos: "[]", created_at: now }) });
      try {
        const photoUrls = await persistListingPhotos(id, inputPhotos, createdAssets);
        await rest(listingUrl(id), { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ photos: JSON.stringify(photoUrls) }) });
        return json({ ok: true, item: { ...(body?.[0] || { id, ...v, created_at: now }), photos: JSON.stringify(photoUrls) } }, 201);
      } catch (error) {
        const failures = await cleanupNewAssets(createdAssets);
        if (!failures.length) await rest("/rest/v1/listings?id=eq." + encodeURIComponent(id), { method: "DELETE" }).catch(() => null);
        else console.error("regal_create_compensation_incomplete", id, failures.length);
        throw error;
      }
    }
    if ((req.method === "PATCH" || req.method === "POST") && (action === "update" || action === "save")) {
      const id = String(payload.id || url.searchParams.get("id") || "");
      if (!id) return json({ ok: false, error: "listing_id_required" }, 400);
      const current = await rest(listingUrl(id));
      if (!current.body?.length) return json({ ok: false, error: "not_found" }, 404);
      const v = cleanListing({ ...current.body[0], ...payload }), createdAssets: Array<{ asset_id?: string; object_path: string }> = [];
      try {
        const photoUrls = await persistListingPhotos(id, v.photos, createdAssets);
        v.photos = JSON.stringify(photoUrls);
        const { body } = await rest(listingUrl(id), { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify(v) });
        if (!body?.length) throw new Error("listing_update_not_confirmed");
        let cleanupPending = false;
        try { await removeObsoleteAssets(id, photoUrls); }
        catch (cleanupError) { cleanupPending = true; console.error("regal_obsolete_asset_cleanup_pending", id, String((cleanupError as Error)?.message || cleanupError).slice(0, 160)); }
        return json({ ok: true, item: body[0], cleanup_pending: cleanupPending });
      } catch (error) {
        const failures = await cleanupNewAssets(createdAssets);
        if (failures.length) console.error("regal_update_compensation_incomplete", id, failures.length);
        throw error;
      }
    }
    if ((req.method === "DELETE" || req.method === "POST") && action === "delete") {
      const id = String(payload.id || url.searchParams.get("id") || "");
      if (!id) return json({ ok: false, error: "listing_id_required" }, 400);
      const assets = await rest("/rest/v1/listing_assets?listing_id=eq." + encodeURIComponent(id) + "&select=asset_id,object_path");
      const listing = await rest(listingUrl(id));
      if (!listing.body?.length) return json({ ok: false, error: "not_found" }, 404);
      await rest(listingUrl(id), { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ photos: "[]", updated_at: new Date().toISOString() }) });
      const failedPaths: string[] = [];
      for (const asset of assets.body || []) {
        try {
          if (!await removeStorageObject(String(asset.object_path))) failedPaths.push(String(asset.object_path));
        } catch { failedPaths.push(String(asset.object_path)); }
      }
      if (failedPaths.length) return json({ ok: false, error: "storage_cleanup_incomplete", pending_assets: failedPaths.length, retry_required: true }, 502);
      await rest("/rest/v1/listing_assets?listing_id=eq." + encodeURIComponent(id), { method: "DELETE" });
      await rest("/rest/v1/listing_translations?listing_id=eq." + encodeURIComponent(id), { method: "DELETE" });
      await rest("/rest/v1/listings?id=eq." + encodeURIComponent(id), { method: "DELETE" });
      return json({ ok: true });
    }
    if (req.method === "POST" && action === "upsert_translation") {
      const t = payload;
      if (!t.listing_id || !["ar","en"].includes(t.target_lang) || !/^[0-9a-f]{64}$/i.test(String(t.source_hash || ""))) return json({ ok: false, error: "invalid_translation" }, 400);
      const { body } = await rest("/rest/v1/listing_translations?on_conflict=listing_id,target_lang,source_hash", { method: "POST", headers: { "content-type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" }, body: JSON.stringify(t) });
      return json({ ok: true, item: body?.[0] || null });
    }
    return json({ ok: false, error: "unsupported_action" }, 400);
  } catch (e) {
    console.error("regal_listing_admin_error", String((e as Error)?.message || e).slice(0, 240));
    return json({ ok: false, error: String((e as Error)?.message || "internal_error").slice(0, 240) }, 502);
  }
});
