import test from "node:test";
import assert from "node:assert/strict";
import {detectTextLanguage,splitTranslationText,translateText} from "../translations.mjs";

test("detects Arabic and English listing fields",()=>{
  assert.equal(detectTextLanguage("شقة للبيع في مدينتي"),"ar");
  assert.equal(detectTextLanguage("Apartment for sale in Madinaty"),"en");
  assert.equal(detectTextLanguage("125 ²"),null);
});

test("splits large descriptions into bounded model inputs without losing text",()=>{
  const text="شقة فاخرة في مدينتي ".repeat(1000);
  const chunks=splitTranslationText(text,4000);
  assert.ok(chunks.length>1);
  for(const chunk of chunks) assert.ok(chunk.length<=4000);
  assert.equal(chunks.join(""),text);
});

test("translates Arabic property copy into English using the dedicated Cloudflare translation model",async()=>{
  let calls=0;
  const env={AI:{run:async(model,input)=>{
    calls++;
    assert.equal(model,"@cf/meta/m2m100-1.2b");
    assert.equal(input.source_lang,"ar");
    assert.equal(input.target_lang,"en");
    assert.equal(input.text,"شقة فاخرة في ZXQREGALPLACEZEROQXZ");
    return {translated_text:"Luxury apartment in ZXQREGALPLACEZEROQXZ"};
  }}};
  assert.equal(await translateText("شقة فاخرة في مدينتي","en",env),"Luxury apartment in Madinaty");
  assert.equal(calls,1);
});

test("translates English property copy into Arabic using Cloudflare AI",async()=>{
  let calls=0;
  const env={AI:{run:async(model,input)=>{
    calls++;
    assert.equal(model,"@cf/meta/m2m100-1.2b");
    assert.equal(input.source_lang,"en");
    assert.equal(input.target_lang,"ar");
    return {translated_text:"شقة للبيع في مدينتي"};
  }}};
  assert.equal(await translateText("Apartment for sale in Madinaty","ar",env),"شقة للبيع في مدينتي");
  assert.equal(calls,1);
});

test("preserves Madinaty as a proper place name when translating Arabic to English",async()=>{
  const env={AI:{run:async(model,input)=>{
    assert.match(input.text,/ZXQREGALPLACEZEROQXZ/);
    return {translated_text:"Luxury apartment for sale in ZXQREGALPLACEZEROQXZ."};
  }}};
  assert.equal(await translateText("شقة فاخرة للبيع في مدينتي.","en",env),"Luxury apartment for sale in Madinaty.");
});

test("preserves New Cairo as a proper place name when translating English to Arabic",async()=>{
  const env={AI:{run:async(model,input)=>{
    assert.match(input.text,/ZXQREGALPLACEONEQXZ/);
    return {translated_text:"شقة للبيع في ZXQREGALPLACEONEQXZ."};
  }}};
  assert.equal(await translateText("Apartment for sale in New Cairo.","ar",env),"شقة للبيع في القاهرة الجديدة.");
});

test("does not call AI when text is already in the requested language",async()=>{
  let called=false;
  const result=await translateText("Apartment for sale","en",{AI:{run:async()=>{called=true;throw new Error("unexpected");}}});
  assert.equal(result,"Apartment for sale");
  assert.equal(called,false);
});

test("does not fall back to third-party providers when Workers AI is unavailable",async()=>{
  await assert.rejects(translateText("Apartment for sale","ar",{}),/translation_ai_unavailable/);
});

test("rejects model errors instead of caching the source as a translation",async()=>{
  await assert.rejects(translateText("Apartment for sale","ar",{AI:{run:async()=>{throw new Error("quota exceeded");}}}),/quota exceeded/);
});

test("strips HTML tags from model output",async()=>{
  const result=await translateText("Apartment for sale","ar",{AI:{run:async()=>({translated_text:"<b>شقة للبيع</b>"})}});
  assert.equal(result,"شقة للبيع");
});
