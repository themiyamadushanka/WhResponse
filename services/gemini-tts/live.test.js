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
test(
  'production health response includes version before committing headers',
  { timeout: 5000 },
  async (t) => {
    const server = spawn(process.execPath, ['server.js'], {
      env: { PORT: '38924' },
      cwd: import.meta.dirname,
    });
    t.after(() => server.kill());
    await once(server.stdout, 'data');
    for (const method of ['HEAD', 'GET']) {
      const res = await fetch('http://127.0.0.1:38924/healthz', { method });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-whresponse-version'), '1.2.0');
      await res.text();
    }
  },
);

import { browserSession } from './chat.js';
test(
  'studio requires signed cookie and exact origin and uses general voice without clinic tools',
  { timeout: 5000 },
  async (t) => {
    const prior = process.env.TTS_BEARER_TOKEN;
    process.env.TTS_BEARER_TOKEN = 'test-secret';
    t.after(() => {
      if (prior) process.env.TTS_BEARER_TOKEN = prior;
      else delete process.env.TTS_BEARER_TOKEN;
    });
    let cookie;
    browserSession(
      {
        url: '/session',
        headers: { 'x-whresponse': '1', authorization: 'Bearer test-secret' },
      },
      {
        setHeader(_, v) {
          cookie = v.split(';')[0];
        },
        writeHead() {},
        end() {},
      },
      () => true,
    );
    const server = createServer(),
      google = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await once(google, 'listening');
    const wss = gateway(
      server,
      () => false,
      'mock',
      () => new WebSocket('ws://127.0.0.1:' + google.address().port),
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
    const host = '127.0.0.1:' + server.address().port;
    const open = (origin, cookie) =>
      new WebSocket('ws://' + host + '/studio/live/si', {
        origin,
        headers: { cookie },
      });
    await assert.rejects(once(open('https://example.com', cookie), 'open'));
    await assert.rejects(once(open('https://' + host, 'bad'), 'open'));
    const client = open('https://' + host, cookie);
    const [peer] = await once(google, 'connection');
    const create = JSON.parse((await once(peer, 'message'))[0]);
    assert.match(create.system_instruction, /Sinhala/);
    assert.equal(create.tools, undefined);
    client.close();
  },
);

test('YCloud session uses its own instructions without clinic tools', { timeout: 5000 }, async t => {
  const server = createServer();
  const google = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(google, 'listening');
  const url = s => 'ws://127.0.0.1:' + s.address().port;
  const bridge = gateway(server, r => r.headers.authorization === 'Bearer sample',
    'demo', () => new WebSocket(url(google)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    for (const s of [bridge, google]) {
      for (const c of s.clients) c.terminate();
      s.close();
    }
    server.close();
  });
  const endpoint = url(server) + '/ycloud/live';
  await assert.rejects(once(new WebSocket(endpoint), 'open'));
  const client = new WebSocket(endpoint, { headers: { authorization: 'Bearer sample' } });
  assert.equal(JSON.parse((await once(client, 'message'))[0]).event_type, 'prepared');
  client.send(JSON.stringify({event_type:'activate', instruction:'Speak Sinhala'}));
  const [peer] = await once(google, 'connection');
  const configuration = JSON.parse((await once(peer,'message'))[0]);
  assert.equal(configuration.system_instruction,'Speak Sinhala');
  assert.equal(configuration.tools,undefined);
});
