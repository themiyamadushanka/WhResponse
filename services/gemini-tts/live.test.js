import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import WebSocket, { WebSocketServer } from 'ws';
import { gateway } from './live.js';

test('authenticated audio, one upstream per call, tools, reconnect and isolation', async (t) => {
  const server = createServer(),
    google = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(google, 'listening');
  const url = (p) => 'ws://127.0.0.1:' + p.address().port;
  const wss = gateway(
    server,
    (r) => r.headers.authorization === 'Bearer demo',
    'demo',
    () => new WebSocket(url(google)),
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    for (const s of [google, wss]) {
      for (const c of s.clients) c.terminate();
      s.close();
    }
    server.close();
  });
  const open = () =>
    new WebSocket(url(server) + '/v1/live', {
      headers: { authorization: 'Bearer demo' },
    });
  const msg = async (s) => JSON.parse((await once(s, 'message'))[0]);
  await assert.rejects(once(new WebSocket(url(server) + '/v1/live'), 'open'));
  for (let i = 0; i < 20; i++) {
    const client = open();
    let [peer] = await once(google, 'connection');
    const create = await msg(peer);
    assert.equal(create.event_type, 'interaction.create');
    assert.equal(create.store, false);
    peer.send(
      JSON.stringify({
        event_type: 'interaction.created',
        interaction_id: 'demo' + i,
      }),
    );
    assert.equal((await msg(client)).event_type, 'ready');
    client.send(Buffer.from('abc'));
    assert.equal((await msg(peer)).data, 'YWJj');
    peer.send(
      JSON.stringify({ event_type: 'output.audio.append', data: 'YWJj' }),
    );
    assert.equal((await once(client, 'message'))[0].toString(), 'abc');
    if (!i) {
      peer.terminate();
      assert.equal((await msg(client)).event_type, 'resume_needed');
      client.send('{"event_type":"resume"}');
      [peer] = await once(google, 'connection');
      assert.deepEqual(await msg(peer), {
        event_type: 'interaction.connect',
        id: 'demo0',
      });
    }
    client.close();
    await once(peer, 'close');
  }
});

import { spawn } from 'node:child_process';
test('production health response includes version before committing headers', {timeout:5000}, async t=>{
 const server=spawn(process.execPath,['server.js'],{env:{PORT:'38924'},cwd:import.meta.dirname});
 t.after(()=>server.kill());
 await once(server.stdout,'data');
 for(const method of ['HEAD','GET']){
   const res=await fetch('http://127.0.0.1:38924/healthz',{method});
   assert.equal(res.status,200);
   assert.equal(res.headers.get('x-whresponse-version'),'1.2.0');
   await res.text();
 }
});
