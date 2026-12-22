import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment, decodeTurn, wave } from '../src/voice-input.js';

const opts = {
  token: 'render',
  key: 'azure',
  region: 'eastasia',
  signal: new AbortController().signal,
  locale: () => 'si-LK',
};
const audio = wave(Buffer.alloc(16000));
test('a short word surrounded by silence becomes one WAV even on uneven reads', () => {
  let starts = 0;
  const clips = [];
  const feed = segment(
    () => starts++,
    (wav) => clips.push(wav),
  );
  const bytes = Buffer.concat([
    Buffer.alloc(640 * 50),
    Buffer.alloc(640 * 7, 10),
    Buffer.alloc(640 * 50),
  ]);
  for (let i = 0; i < bytes.length; i += 377) feed(bytes.subarray(i, i + 377));
  assert.equal(starts, 1);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].readUInt32LE(40), clips[0].length - 44);
  assert.ok(clips[0].includes(Buffer.alloc(640 * 7, 10)));
});
test('successful Gemini speech never reaches Azure', async () => {
  let calls = 0;
  const result = await decodeTurn(audio, opts, async (url, init) => {
    calls++;
    assert.match(url, /transcribe$/);
    return Response.json({ text: 'හෙට', language: 'si-LK' });
  });
  assert.equal(calls, 1);
  assert.equal(result.text, 'හෙට');
});
test('after quota failure Azure gets the same bytes and only its own credential', async () => {
  const calls = [];
  const result = await decodeTurn(audio, opts, async (url, init) => {
    calls.push(init);
    return calls.length === 1
      ? new Response('', { status: 429 })
      : Response.json({ RecognitionStatus: 'Success', DisplayText: 'මායා' });
  });
  assert.equal(result.text, 'මායා');
  assert.equal(calls[0].body, calls[1].body);
  assert.equal(calls[1].headers.Authorization, undefined);
  assert.equal(calls[0].headers['Ocp-Apim-Subscription-Key'], undefined);
});
