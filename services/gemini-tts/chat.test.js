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
    return Response.json({ candidates: [{content:{parts:[{text}]}}] });
  });
  for (const [bridge,format] of [[false,'whatsapp'],[true,undefined],[true,'whatsapp']]) {
    const req = Readable.from([Buffer.from(JSON.stringify({messages:['Hi'],instruction:'Be helpful',format}))]);
    let result;
    const res = {once(){}, writeHead(){}, end(text){result=JSON.parse(text);}};
    await chat(req,res,()=>assert.fail(),bridge);
    assert.equal(structured, Boolean(bridge && format));
    assert.deepEqual(result,structured ? {answer:'Welcome!',buttons:['Plans']} : {answer:'Hello'});
  }
});
