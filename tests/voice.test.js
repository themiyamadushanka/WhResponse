import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, utimes, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSpeechPool } from '../src/remote-sinhala-tts.js';
import { synthesizeGreeting } from '../src/greeting.js';

async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'voice-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const text = 'කීයටද ඕනේ?';
const pcm = Buffer.alloc(12000, 21);
const checksum = createHash('sha256').update(pcm).digest();
const headers = {
  'content-type': 'audio/pcm;rate=24000;channels=1;format=s16le',
  'x-tts-integrity': 'sha256',
};
test('fast first audio streams before completion and joins a warm request', async (t) => {
  const dir = await directory(t);
  let sender,
    calls = 0;
  const pool = createSpeechPool('test', {
    dir,
    request: async () => {
      calls++;
      return new Response(
        new ReadableStream({
          start(c) {
            sender = c;
            c.enqueue(pcm);
          },
        }),
        { headers },
      );
    },
  });
  const fill = pool.warm(text);
  const result = await pool.speak('  ' + text);
  const first = await result.stream.next();
  assert.equal(first.value.length, pcm.length - 32);
  sender.enqueue(checksum);
  sender.close();
  const second = await result.stream.next();
  assert.deepEqual(Buffer.concat([first.value, second.value]), pcm);
  assert.equal((await result.stream.next()).done, true);
  assert.deepEqual(await fill, pcm);
  assert.deepEqual((await pool.speak(text)).pcm, pcm);
  assert.equal(calls, 1);
});
test('slow speech falls back once, completes after hangup, survives restart and expires', async (t) => {
  const dir = await directory(t);
  let release,
    calls = 0;
  const gate = new Promise((done) => {
    release = done;
  });
  const request = async () => {
    calls++;
    await gate;
    return new Response(Buffer.concat([pcm, checksum]), { headers });
  };
  const pool = createSpeechPool('test', { dir, request, wait: 30 });
  const call = new AbortController();
  assert.equal(await pool.speak(text, call.signal), null);
  call.abort();
  const fill = pool.warm(text);
  release();
  assert.deepEqual(await fill, pcm);
  assert.deepEqual(await createSpeechPool('test', { dir, request }).warm(text), pcm);
  assert.equal(calls, 1);
  const [file] = await readdir(dir);
  await utimes(join(dir, file), 0, 0);
  assert.deepEqual(await createSpeechPool('test', { dir, request }).warm(text), pcm);
  assert.equal(calls, 2);
});
test('interruption detaches a listener and damaged clips never enter cache', async (t) => {
  const dir = await directory(t);
  let release;
  const gate = new Promise((done) => {
    release = done;
  });
  const pool = createSpeechPool('test', {
    dir,
    request: async () => {
      await gate;
      return new Response(pcm, { headers });
    },
  });
  const c = new AbortController();
  const active = pool.speak(text, c.signal);
  c.abort();
  await assert.rejects(active, { name: 'AbortError' });
  release();
  assert.equal(await pool.warm(text), null);
  assert.deepEqual(await readdir(dir), []);
});
test('slower paced SSML is limited to Sinhala', async () => {
  for (const si of [true, false]) {
    await synthesizeGreeting(
      { key: 'test', region: 'eastasia' },
      {
        voice: si ? 'si-LK-ThiliniNeural' : 'en-US-JennyNeural',
        text: 'Hello! A & B.',
      },
      async (_, { body }) => {
        assert.equal(body.includes('rate="-12%"'), si);
        assert.equal(body.includes('<break time="200ms"/>'), si);
        assert.match(body, /A &amp; B/);
        return new Response(Buffer.alloc(4), { headers: { 'Content-Type': 'audio/raw' } });
      },
    );
  }
});

test(
  'one slow Gemini turn plays Azure once and the same next turn plays verified PCM',
  { timeout: 4000 },
  async (t) => {
    const { configureSinhalaTts, warmSinhala } = await import('../src/remote-sinhala-tts.js');
    const { handleSpeech } = await import('../src/greeting.js');
    const { once } = await import('node:events');
    const controller = new AbortController();
    const dir = await directory(t);
    const env = { TTS_CACHE_DIR: dir, SINHALA_WAIT_MS: '30', TTS_CACHE_PHRASES: text };
    for (const [key, value] of Object.entries(env)) {
      const old = process.env[key];
      process.env[key] = value;
      t.after(() => {
        if (old == null) delete process.env[key];
        else process.env[key] = old;
      });
    }
    let release, next;
    const gate = new Promise((done) => {
      release = done;
    });
    const request = t.mock.method(globalThis, 'fetch', async () => {
      await gate;
      return new Response(Buffer.concat([pcm, checksum]), { headers });
    });
    configureSinhalaTts('test');
    t.after(() => configureSinhalaTts(''));
    const heard = [];
    await handleSpeech({
      ai: {},
      signal: controller.signal,
      speech: { language: 'si-LK' },
      report: () => {},
      log: () => {},
      ask: async () => text,
      recognize: async ({ onText }) => {
        const done = once(controller.signal, 'abort');
        next = () => onText('හෙලෝ');
        next();
        await done;
      },
      synthesize: async (_, options) => {
        assert.equal(options.text, text);
        return 'azure';
      },
      play: async (audio) => {
        heard.push(audio);
        if (heard.length === 1) {
          release();
          await warmSinhala(text);
          setImmediate(next);
        } else controller.abort();
      },
    });
    assert.equal(request.mock.calls.length, 1);
    assert.deepEqual(heard, ['azure', { pcm, rate: 24000 }]);
  },
);

test('Gemini gets the remaining turn budget and cached audio wins after the deadline', async (t) => {
  const dir = await directory(t);
  let release;
  const gate = new Promise((done) => {
    release = done;
  });
  const pool = createSpeechPool('test', {
    dir,
    request: async () => {
      await gate;
      return new Response(Buffer.concat([pcm, checksum]), { headers });
    },
  });
  const filling = pool.warm(text);
  const expired = performance.now() - 2600;
  assert.equal(await pool.speak(text, undefined, expired), null);
  const onTime = pool.speak(text, undefined, performance.now() - 1200);
  setTimeout(release, 50);
  assert.ok(await onTime);
  await filling;
  assert.deepEqual((await pool.speak(text, undefined, expired)).pcm, pcm);
});

test('private readbacks bypass both caches', async (t) => {
  const dir = await directory(t);
  let calls = 0;
  const pool = createSpeechPool('test', {
    dir,
    request: async (_, opts) => {
      calls++;
      assert.equal(opts.headers['X-TTS-Private'], '1');
      return new Response(Buffer.concat([pcm, checksum]), { headers });
    },
  });
  for (let i = 0; i < 2; i++) {
    const result = await pool.speak(text, undefined, performance.now(), true, true);
    for await (const chunk of result.stream) assert.ok(chunk.length);
  }
  assert.equal(calls, 2);
  assert.deepEqual(await readdir(dir), []);
});
