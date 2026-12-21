import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  handleSpeech,
  playGreeting,
  greetingOptions,
  synthesizeGreeting,
} from '../src/greeting.js';

test('one Sinhala greeting precedes final caller text, ignoring late results', async () => {
  const options = greetingOptions('si-LK', {});
  assert.equal(options.text, 'සුබ උදෑසනක්! ඔබට සහාය වන්නේ කෙසේද?');
  assert.match(options.voice, /^si-LK-/);
  const events = [];
  const controller = new AbortController();
  await handleSpeech({
    greeting: Buffer.from([1, 2]),
    signal: controller.signal,
    settleMs: 0,
    ringStart: performance.now(),
    report: () => {},
    log: (...args) => events.push(args),
    play: async () => events.push('greeting'),
    recognize: async ({ onText }) => {
      onText('හෙලෝ');
      controller.abort();
      onText('late');
    },
  });
  const [label, elapsed] = events.shift();
  assert.equal(label, '[TIMING] detected-to-playback-request-ms');
  assert.ok(elapsed >= 0);
  assert.deepEqual(events, ['greeting', ['[USER]', 'හෙලෝ']]);
});

test('hangup during greeting cancels playback without starting recognition', async () => {
  const controller = new AbortController();
  let listened = false;
  await assert.rejects(
    handleSpeech({
      greeting: Buffer.alloc(2),
      signal: controller.signal,
      report: () => {},
      settleMs: 0,
      play: async (_, signal) => {
        controller.abort();
        signal.throwIfAborted();
      },
      recognize: async () => {
        listened = true;
      },
    }),
    { name: 'AbortError' },
  );
  assert.equal(listened, false);
});

test(
  'PulseAudio routes greeting only into the virtual microphone',
  { skip: process.env.TEST_PULSE !== '1', timeout: 10000 },
  async (t) => {
    function capture(source) {
      const chunks = [];
      const proc = spawn('parec', [
        '--raw',
        '--format=s16le',
        '--rate=16000',
        '--channels=1',
        '--latency-msec=50',
        '--device=' + source,
      ]);
      t.after(() => proc.kill());
      proc.stdout.on('data', (chunk) => chunks.push(chunk));
      return () => Buffer.concat(chunks);
    }
    const mic = capture('wa_input');
    const caller = capture('wa_out.monitor');
    for (let n = 0; n < 40 && (!mic().length || !caller().length); n++) await delay(100);
    const tone = Buffer.alloc(32000);
    for (let i = 0; i < 16000; i++) tone.writeInt16LE(Math.round(8000 * Math.sin(i * 0.2)), 2 * i);
    await playGreeting(tone, new AbortController().signal);
    await delay(300);
    function peak(data) {
      assert.ok(data.length > 16000);
      let max = 0;
      for (let i = 0; i < data.length; i += 2) max = Math.max(max, Math.abs(data.readInt16LE(i)));
      return max;
    }
    assert.ok(peak(mic()) > 1000);
    assert.ok(peak(caller()) < 100);
  },
);

test('greeting uses East Asia raw PCM and escapes SSML', async () => {
  const options = greetingOptions('si-LK', { GREETING_TEXT: 'A & <B>' });
  const pcm = Buffer.from([1, 2, 3, 4]);
  let sent;
  const audio = await synthesizeGreeting(
    { key: 'test', region: 'eastasia' },
    options,
    async (url, init) => {
      sent = { url, ...init };
      return new Response(pcm, { headers: { 'Content-Type': 'audio/raw' } });
    },
  );
  assert.equal(sent.url, 'https://eastasia.tts.speech.microsoft.com/cognitiveservices/v1');
  assert.equal(sent.headers['X-Microsoft-OutputFormat'], 'raw-16khz-16bit-mono-pcm');
  assert.match(sent.body, /si-LK-ThiliniNeural/);
  assert.match(sent.body, /A &amp; &lt;B&gt;/);
  assert.deepEqual(audio, pcm);
});

test('Azure startup errors show status without disclosing keys or response text', async () => {
  await assert.rejects(
    synthesizeGreeting(
      { key: 'private-key', region: 'eastasia' },
      greetingOptions('si-LK', {}),
      async () => new Response('private-body', { status: 401 }),
    ),
    (error) => error.message.includes('HTTP 401') && !error.message.includes('private'),
  );
});
