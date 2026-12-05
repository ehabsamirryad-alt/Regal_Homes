import test from "node:test";
import assert from "node:assert/strict";
import {detectTextLanguage,splitTranslationText,translateText} from "../translations.mjs";

test("detects Arabic and English listing fields",()=>{
  assert.equal(detectTextLanguage("شقة للبيع في مدينتي"),"ar");
  assert.equal(detectTextLanguage("Apartment for sale in Madinaty"),"en");
  assert.equal(detectTextLanguage("125 ²"),null);
});

test("splits long text below Azure Translator's 50,000-character request ceiling",()=>{
  const text="شقة فاخرة في مدينتي ".repeat(3000);
  const chunks=splitTranslationText(text,45000);
  assert.ok(chunks.length>1);
  for(const chunk of chunks) assert.ok(chunk.length<=45000);
  assert.equal(chunks.join(""),text);
});

test("translates Arabic listing text into English through Azure Translator",async()=>{
  let calls=0;
  const fakeFetch=async(url,options)=>{
    calls++;
    const parsed=new URL(url);
    assert.equal(parsed.searchParams.get("from"),"ar");
    assert.equal(parsed.searchParams.get("to"),"en");
    assert.equal(options.headers["Ocp-Apim-Subscription-Key"],"test-secret");
    assert.equal(JSON.parse(options.body)[0].text,"شقة فاخرة في مدينتي");
    return {ok:true,json:async()=>[{translations:[{text:"Luxury apartment in Madinaty",to:"en"}]}]};
  };
  const result=await translateText("شقة فاخرة في مدينتي","en",fakeFetch,{MICROSOFT_TRANSLATOR_KEY:"test-secret"});
  assert.equal(result,"Luxury apartment in Madinaty");
  assert.equal(calls,1);
});

test("translates English listing text into Arabic and sends optional Azure region",async()=>{
  let calls=0;
  const fakeFetch=async(url,options)=>{
    calls++;
    assert.equal(options.headers["Ocp-Apim-Subscription-Key"],"test-secret");
    assert.equal(options.headers["Ocp-Apim-Subscription-Region"],"eastus");
    return {ok:true,json:async()=>[{translations:[{text:"شقة للبيع في مدينتي",to:"ar"}]}]};
  };
  const result=await translateText("Apartment for sale in Madinaty","ar",fakeFetch,{MICROSOFT_TRANSLATOR_KEY:"test-secret",MICROSOFT_TRANSLATOR_REGION:"eastus"});
  assert.equal(result,"شقة للبيع في مدينتي");
  assert.equal(calls,1);
});

test("does not call a provider when a field is already in the requested language",async()=>{
  let called=false;
  const result=await translateText("Apartment for sale","en",async()=>{called=true;throw new Error("unexpected");},{});
  assert.equal(result,"Apartment for sale");
  assert.equal(called,false);
});

test("does not send listing text to third-party public mirrors when the Azure secret is missing",async()=>{
  let called=false;
  await assert.rejects(
    translateText("Apartment for sale","ar",async()=>{called=true;throw new Error("unexpected");},{}),
    /translation_provider_not_configured/
  );
  assert.equal(called,false);
});

test("rejects provider errors instead of caching source text as a translation",async()=>{
  await assert.rejects(
    translateText("Apartment for sale","ar",async()=>({ok:false,status:401}),{MICROSOFT_TRANSLATOR_KEY:"bad-secret"}),
    /azure_translator_http_401/
  );
});

test("strips HTML tags from translated output",async()=>{
  const result=await translateText("Apartment for sale","ar",async()=>({ok:true,json:async()=>[{translations:[{text:"<b>شقة للبيع</b>",to:"ar"}]}]}),{MICROSOFT_TRANSLATOR_KEY:"test-secret"});
  assert.equal(result,"شقة للبيع");
});
