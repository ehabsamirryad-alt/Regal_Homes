import test from "node:test";
import assert from "node:assert/strict";
import {detectTextLanguage,splitTranslationText,translateText} from "../translations.mjs";

test("detects Arabic and English listing fields",()=>{
  assert.equal(detectTextLanguage("شقة للبيع في مدينتي"),"ar");
  assert.equal(detectTextLanguage("Apartment for sale in Madinaty"),"en");
  assert.equal(detectTextLanguage("125 ²"),null);
});

test("splits translation requests below the provider UTF-8 byte limit",()=>{
  const chunks=splitTranslationText("شقة فاخرة في مدينتي ".repeat(100),450);
  assert.ok(chunks.length>1);
  for(const chunk of chunks) assert.ok(new TextEncoder().encode(chunk).length<=450);
  assert.equal(chunks.join(""),"شقة فاخرة في مدينتي ".repeat(100));
});

test("translates Arabic text into English and sends a bounded request",async()=>{
  const calls=[];
  const fakeFetch=async(url)=>{
    const parsed=new URL(url);calls.push(parsed);
    return {ok:true,json:async()=>({responseStatus:200,responseData:{translatedText:"Luxury apartment in Madinaty"}})};
  };
  const result=await translateText("شقة فاخرة في مدينتي","en",fakeFetch);
  assert.equal(result,"Luxury apartment in Madinaty");
  assert.equal(calls.length,1);
  assert.equal(calls[0].searchParams.get("langpair"),"ar|en");
  assert.ok(new TextEncoder().encode(calls[0].searchParams.get("q")).length<=450);
});

test("translates English listing text into Arabic",async()=>{const fakeFetch=async url=>({ok:true,json:async()=>({responseStatus:200,responseData:{translatedText:"شقة للبيع في مدينتي"}})});const result=await translateText("Apartment for sale in Madinaty","ar",fakeFetch);assert.equal(result,"شقة للبيع في مدينتي");});

test("does not call a provider when a field is already in the requested language",async()=>{
  let called=false;
  const result=await translateText("Apartment for sale","en",async()=>{called=true;throw new Error("unexpected");});
  assert.equal(result,"Apartment for sale");
  assert.equal(called,false);
});

test("uses Microsoft Translator F0 when a Worker secret is configured",async()=>{
  let calls=0;
  const fakeFetch=async(url,options)=>{calls++;assert.ok(url.startsWith("https://api.cognitive.microsofttranslator.com/translate?"));assert.equal(options.headers["Ocp-Apim-Subscription-Key"],"test-secret");assert.equal(options.headers["Ocp-Apim-Subscription-Region"],"eastus");assert.equal(JSON.parse(options.body)[0].text,"Apartment for sale");return {ok:true,json:async()=>[{translations:[{text:"شقة للبيع",to:"ar"}]}]};};
  const result=await translateText("Apartment for sale","ar",fakeFetch,"",{MICROSOFT_TRANSLATOR_KEY:"test-secret",MICROSOFT_TRANSLATOR_REGION:"eastus"});
  assert.equal(result,"شقة للبيع");assert.equal(calls,1);
});

test("falls back to LibreTranslate when MyMemory blocks the Worker request",async()=>{const calls=[];const fakeFetch=async(url,options)=>{calls.push({url,options});if(url.includes("mymemory.translated.net"))return {ok:false,status:403};return {ok:true,json:async()=>({translatedText:"شقة للبيع في مدينتي"})};};const result=await translateText("Apartment for sale in Madinaty","ar",fakeFetch);assert.equal(result,"شقة للبيع في مدينتي");assert.equal(calls.length,2);assert.ok(calls[1].url.includes("libretranslate.de/translate"));assert.equal(JSON.parse(calls[1].options.body).source,"en");assert.equal(JSON.parse(calls[1].options.body).target,"ar");});

test("provider quota and service errors fail safely instead of caching source text as a translation",async()=>{
  await assert.rejects(
    translateText("شقة للبيع","en",async url=>url.includes("mymemory.translated.net")?({ok:true,json:async()=>({responseStatus:429,responseDetails:"quota exceeded"})}):url.includes("libretranslate.de")?({ok:false,status:403}):({ok:false,status:503})),
    /translation_providers_failed:mymemory_rejected_request:libretranslate_http_403\|libretranslate_http_503/
  );
});
