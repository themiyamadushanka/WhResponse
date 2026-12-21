import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { livePanel, liveFeed } from '../src/live.js';
import { handleSpeech } from '../src/greeting.js';
import { conversation, openAIConfig, streamReply } from '../src/assistant.js';

const config = openAIConfig({
  AZURE_OPENAI_API_KEY: 'dummy',
  AZURE_OPENAI_ENDPOINT: 'https://sample.openai.azure.com/',
});
test('SSE handles split Sinhala bytes, Azure filter metadata and deployment', async () => {
  const chunks = [];
  const data = Buffer.from(
    'data: {"choices":[]}\n\ndata: {"choices":[{"delta":{"content":"හෙලෝ"}}]}\r\n\r\ndata: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n',
  );
  const result = await streamReply(
    config,
    [],
    new AbortController().signal,
    (s) => chunks.push(s),
    async (url, init) => {
      assert.equal(url, 'https://sample.openai.azure.com/openai/v1/chat/completions');
      assert.equal(JSON.parse(init.body).model, 'gpt-5-mini');
      return new Response(
        new ReadableStream({
          start(c) {
            for (const byte of data) c.enqueue(Uint8Array.of(byte));
            c.close();
          },
        }),
      );
    },
  );
  assert.deepEqual(chunks, ['හෙලෝ']);
  assert.equal(result, 'හෙලෝ');
  assert.throws(() =>
    openAIConfig({ AZURE_OPENAI_ENDPOINT: 'https://other.example', AZURE_OPENAI_API_KEY: 'dummy' }),
  );
});

test(
  'speech partials stay local and final text gets one spoken reply',
  { timeout: 3000 },
  async () => {
    const c = new AbortController(),
      events = [],
      played = [],
      asked = [];
    await handleSpeech({
      report: () => {},
      speech: { language: 'si-LK' },
      ai: config,
      signal: c.signal,
      emit: (type, text) => events.push([type, text]),
      log: () => {},
      recognize: async ({ onPartial, onText }) => {
        const done = once(c.signal, 'abort');
        onPartial('හෙ');
        onText('හෙලෝ');
        await done;
      },
      ask: async (_, messages, signal, delta) => {
        asked.push(messages.at(-1).content);
        delta('ආයුබෝවන්');
        return 'ආයුබෝවන්';
      },
      synthesize: async (_, { text }) => text,
      play: async (text) => {
        played.push(text);
        c.abort();
      },
    });
    assert.deepEqual(asked, ['හෙලෝ']);
    assert.deepEqual(played, ['ආයුබෝවන්']);
    assert.deepEqual(
      events.map((e) => e[0]),
      ['partial', 'user', 'start', 'delta', 'reply'],
    );
  },
);

test('serializes replies, keeps per-call context and suppresses late answers', async () => {
  const c = new AbortController(),
    requests = [],
    played = [];
  const options = {
    signal: c.signal,
    emit: () => {},
    log: () => {},
    ask: async (_, messages) => {
      requests.push(messages);
      return 'answer';
    },
    speak: async (text) => played.push(text),
  };
  const submit = conversation(options);
  await Promise.all([submit('one'), submit('two')]);
  assert.deepEqual(
    requests[1].slice(1).map((m) => m.content),
    ['one', 'answer', 'two'],
  );
  const late = conversation(options)('new call');
  c.abort();
  await late;
  assert.equal(requests[2].length, 2);
  assert.equal(played.length, 2);
});

test('dashboard WebSocket accepts authenticated same-origin browsers only', async (t) => {
  const server = http.createServer();
  const emit = liveFeed(server, (r) => r.headers.authorization === 'Basic test');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const host = '127.0.0.1:' + server.address().port;
  const connect = (origin, authorization) =>
    new WebSocket('ws://' + host + '/live', { origin, headers: { authorization } });
  for (const args of [
    ['https://other.example', 'Basic test'],
    ['http://' + host, 'invalid'],
  ]) {
    const rejected = connect(...args);
    await once(rejected, 'error');
  }
  const client = connect('http://' + host, 'Basic test');
  t.after(() => client.terminate());
  await once(client, 'open');
  const received = once(client, 'message');
  emit('delta', 'hi');
  assert.deepEqual(JSON.parse((await received)[0]), { type: 'delta', text: 'hi' });
});

test(
  'Chromium dashboard receives and clears an authenticated live turn',
  { skip: !process.env.TEST_CHROMIUM },
  async (t) => {
    const { chromium } = await import('playwright');
    const auth = (req) =>
      req.headers.authorization === 'Basic ' + Buffer.from('admin:example').toString('base64');
    const server = http.createServer((req, res) => {
      if (!auth(req)) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="WhResponse"' });
        res.end();
        return;
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(livePanel);
    });
    const emit = liveFeed(server, auth);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM });
    t.after(() => browser.close());
    const page = await browser.newPage({
      httpCredentials: { username: 'admin', password: 'example' },
    });
    page.setDefaultTimeout(4000);
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.getByText('Live · waiting for speech').waitFor();
    emit('partial', 'හෙ');
    await page.getByText('හෙ').waitFor();
    emit('user', 'හෙලෝ');
    emit('start');
    emit('delta', 'ආයු');
    emit('delta', 'බෝවන්');
    await page.getByText('ආයුබෝවන්').waitFor();
    emit('end');
    await page.getByText('Call ended').waitFor();
    assert.equal(await page.locator('#caller').textContent(), '');
    assert.equal(await page.locator('#reply').textContent(), '');
  },
);

test(
  'caller can cut off Sinhala reply and receive the next answer without restarting',
  { timeout: 3000 },
  async () => {
    const controller = new AbortController();
    let callbacks;
    const heard = [],
      rates = [],
      stopped = [];
    await handleSpeech({
      ai: config,
      signal: controller.signal,
      speech: { language: 'si-LK' },
      log: () => {},
      report: () => {},
      recognize: async (handlers) => {
        callbacks = handlers;
        const done = once(controller.signal, 'abort');
        handlers.onText('one');
        await done;
      },
      ask: async (_, messages) => messages.at(-1).content,
      synthesize: async (_, { text, rate }) => {
        rates.push(rate);
        return text;
      },
      play: async (text, signal) => {
        heard.push(text);
        if (text === 'one') {
          callbacks.onPartial('two');
          stopped.push(signal.aborted);
          callbacks.onText('two');
          signal.throwIfAborted();
        } else controller.abort();
      },
    });
    assert.deepEqual(heard, ['one', 'two']);
    assert.deepEqual(stopped, [true]);
    assert.deepEqual(rates, [-12, -12]);
  },
);
