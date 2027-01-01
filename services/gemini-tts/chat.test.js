import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createChat } from './chat.js';

test('structured responses require explicit WhatsApp bridge access', async (t) => {
  const chat = createChat(['test-key']);
  let structured;
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const config = JSON.parse(options.body).generationConfig;
    structured = config.responseMimeType === 'application/json';
    const text = structured ? JSON.stringify({answer:'Welcome!', buttons:['Plans']}) : 'Hello';
    return Response.json({ usageMetadata:{promptTokenCount:8,candidatesTokenCount:3,totalTokenCount:11}, candidates: [{content:{parts:[{text}]}}] });
  });
  for (const [bridge,format] of [[false,'whatsapp'],[true,undefined],[true,'whatsapp']]) {
    const req = Readable.from([Buffer.from(JSON.stringify({messages:['Hi'],instruction:'Be helpful',format}))]);
    let result;
    const res = {once(){}, writeHead(){}, end(text){result=JSON.parse(text);}};
    await chat(req,res,()=>assert.fail(),bridge);
    assert.equal(structured, Boolean(bridge && format));
    assert.deepEqual(result.usage,bridge ? {input:8,output:3,total:11} : undefined);
    delete result.usage;
    assert.deepEqual(result,structured ? {answer:'Welcome!',buttons:['Plans']} : {answer:'Hello'});
  }
});

test('sales extraction is restricted to scoped bridge requests',async t=>{
  const chat=createChat(['test']);
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    const schema=JSON.parse(options.body).generationConfig.responseSchema;
    if(schema) {
      assert.ok(schema.properties.action.enum.includes('negotiate'));
      assert.ok(schema.required.includes('extras'));
    }
    const text=schema?JSON.stringify({answer:'Which site?',action:'discover',language:'en',service:'Website',buttons:[],plan:'mini',extras:[{id:'page',qty:1}]}):'Hello';
    return Response.json({candidates:[{content:{parts:[{text}]}}]});
  });
  for(const bridge of [true,false]){
    const req=Readable.from([Buffer.from(JSON.stringify({format:'sales',instruction:'Help',messages:['Hi']}))]);
    let result;
    await chat(req,{once(){},writeHead(){},end(text){result=JSON.parse(text)}},()=>assert.fail(),bridge);
    assert.equal(result.sales?.action,bridge?'discover':undefined);
  }
});
