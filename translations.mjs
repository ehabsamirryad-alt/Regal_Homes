const FIELDS = ["title","description","location","address","deal_type","property_type","price_period"];
const MAX_QUERY_BYTES = 450;

export function detectTextLanguage(value) {
  const text = String(value || "");
  const arabic = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (!arabic && !latin) return null;
  return arabic >= latin ? "ar" : "en";
}

export function splitTranslationText(value, maxBytes = MAX_QUERY_BYTES) {
  const text = String(value || "");
  if (!text) return [];
  const encoder = new TextEncoder();
  const chunks = [];
  let current = "";
  const tokens = text.match(/\S+\s*/gu) || [text];
  for (const token of tokens) {
    if (encoder.encode(token).length > maxBytes) {
      if (current) { chunks.push(current); current = ""; }
      for (const character of Array.from(token)) {
        if (encoder.encode(current + character).length > maxBytes) {
          if (current) chunks.push(current);
          current = character;
        } else current += character;
      }
      continue;
    }
    if (encoder.encode(current + token).length > maxBytes) {
      if (current) chunks.push(current);
      current = token;
    } else current += token;
  }
  if (current) chunks.push(current);
  return chunks;
}

export async function translateText(value, targetLang, fetchImpl = fetch, contactEmail = "", env = {}) {
  const text = String(value || "");
  if (!text.trim() || !["ar","en"].includes(targetLang)) return text;
  const sourceLang = detectTextLanguage(text);
  if (!sourceLang || sourceLang === targetLang) return text;
  const chunks = splitTranslationText(text);
  if (chunks.length > 50) throw new Error("translation_text_too_long");
  const translated = [];
  const clean = value => String(value || "").replace(/<[^>]*>/g, "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  const requestChunk = async chunk => {
    const providerErrors = [];
    if (env.MICROSOFT_TRANSLATOR_KEY) {
      try {
        const params = new URLSearchParams({ "api-version": "3.0", from: sourceLang, to: targetLang });
        const headers = {
          "content-type": "application/json",
          "accept": "application/json",
          "Ocp-Apim-Subscription-Key": env.MICROSOFT_TRANSLATOR_KEY
        };
        if (env.MICROSOFT_TRANSLATOR_REGION) headers["Ocp-Apim-Subscription-Region"] = env.MICROSOFT_TRANSLATOR_REGION;
        const response = await fetchImpl("https://api.cognitive.microsofttranslator.com/translate?" + params.toString(), {
          method: "POST",
          headers,
          body: JSON.stringify([{ text: chunk }]),
          signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error("azure_translator_http_" + response.status);
        const payload = await response.json();
        const translatedText = payload?.[0]?.translations?.find(item => item.to === targetLang)?.text || payload?.[0]?.translations?.[0]?.text;
        if (typeof translatedText !== "string" || !translatedText.trim()) throw new Error("azure_translator_empty_response");
        return clean(translatedText);
      } catch (error) {
        providerErrors.push(error?.message || "azure_translator_error");
      }
    }
    try {
      const params = new URLSearchParams({ q: chunk, langpair: sourceLang + "|" + targetLang });
      if (contactEmail) params.set("de", contactEmail);
      const response = await fetchImpl("https://api.mymemory.translated.net/get?" + params.toString(), {
        method: "GET",
        headers: { "accept": "application/json" },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error("mymemory_http_" + response.status);
      const payload = await response.json();
      if (Number(payload?.responseStatus) !== 200 || typeof payload?.responseData?.translatedText !== "string") {
        throw new Error("mymemory_rejected_request");
      }
      return clean(payload.responseData.translatedText);
    } catch (error) {
      providerErrors.push(error?.message || "mymemory_error");
    }
    const fallbackErrors = [];
    for (const endpoint of ["https://libretranslate.de/translate","https://translate.terraprint.co/translate"]) {
      try {
        const response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", "accept": "application/json" },
          body: JSON.stringify({ q: chunk, source: sourceLang, target: targetLang, format: "text" }),
          signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) throw new Error("libretranslate_http_" + response.status);
        const payload = await response.json();
        if (typeof payload?.translatedText !== "string" || !payload.translatedText.trim()) {
          throw new Error("libretranslate_empty_response");
        }
        return clean(payload.translatedText);
      } catch (fallbackError) {
        fallbackErrors.push(fallbackError?.message || "fallback_error");
      }
    }
    throw new Error("translation_providers_failed:" + providerErrors.join("|") + ":" + fallbackErrors.join("|"));
  };
  for (let index = 0; index < chunks.length; index += 3) {
    const batch = await Promise.all(chunks.slice(index,index + 3).map(requestChunk));
    translated.push(...batch);
  }
  return translated.join("");
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function translateListing(env, listingId, targetLang, fetchImpl = fetch) {
  if (!["ar","en"].includes(targetLang)) return "unsupported";
  const db = env?.DB;
  if (!db) throw new Error("translation_database_unavailable");
  const listing = await db.prepare("SELECT id,title,description,location,address,deal_type,property_type,price_period,status FROM listings WHERE id=?").bind(listingId).first();
  if (!listing || listing.status !== "published") return "not_found";
  const source = FIELDS.map(field => String(listing[field] || ""));
  const sourceHash = await sha256("bilingual-v2:" + JSON.stringify(source));
  const existing = await db.prepare("SELECT 1 AS found FROM listing_translations WHERE listing_id=? AND target_lang=? AND source_hash=?").bind(listingId,targetLang,sourceHash).first();
  if (existing) return "cached";

  const retryKey = "translation_retry_" + targetLang + "_" + sourceHash;
  const retry = await db.prepare("SELECT setting_value FROM admin_settings WHERE setting_key=?").bind(retryKey).first();
  const now = Date.now();
  if (retry && now - Number(retry.setting_value) < 21600000) return "cooldown";

  const lockKey = "translation_lock_" + targetLang + "_" + sourceHash;
  const lock = await db.prepare("INSERT INTO admin_settings(setting_key,setting_value) VALUES(?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value WHERE CAST(admin_settings.setting_value AS INTEGER)<?").bind(lockKey,String(now),now - 300000).run();
  if (!Number(lock.meta?.changes || 0)) return "busy";
  try {
    const translated = [];
    for (let index = 0; index < FIELDS.length; index++) {
      translated.push(await translateText(source[index],targetLang,fetchImpl,env.TRANSLATION_CONTACT_EMAIL || "",env));
    }
    await db.prepare("INSERT OR REPLACE INTO listing_translations(listing_id,target_lang,source_hash,title,description,location,address,deal_type,property_type,price_period,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(listingId,targetLang,sourceHash,...translated,new Date().toISOString()).run();
    await db.prepare("DELETE FROM admin_settings WHERE setting_key=?").bind(retryKey).run();
    return "translated";
  } catch (error) {
    await db.prepare("INSERT OR REPLACE INTO admin_settings(setting_key,setting_value) VALUES(?,?)").bind(retryKey,String(now)).run();
    throw error;
  } finally {
    await db.prepare("DELETE FROM admin_settings WHERE setting_key=?").bind(lockKey).run();
  }
}
