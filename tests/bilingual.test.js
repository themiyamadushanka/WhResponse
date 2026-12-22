import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { languageSelector } from '../src/language.js';
import { failover, decodeAudio } from '../src/gemini.js';
import { handleSpeech } from '../src/greeting.js';

test('explicit requests switch language and ordinary phrases keep it', () => {
  const english = languageSelector();
  assert.equal(english('Hello', 'en-US'), 'en-US');
  assert.equal(english('හරි', 'si-LK'), 'en-US');
  assert.equal(english('Please speak Sinhala', 'en-US'), 'si-LK');
  const sinhala = languageSelector();
  assert.equal(sinhala('හෙලෝ', 'si-LK'), 'si-LK');
  assert.equal(sinhala('auto detect', 'en-US'), 'si-LK');
  assert.equal(sinhala('Please speak English', 'en-US'), 'en-US');
  assert.equal(english('Okay', 'en-US'), 'si-LK');
  assert.equal(english('Can we continue the conversation in English?', 'si-LK'), 'en-US');
  assert.equal(english('Do not switch to Sinhala', 'en-US'), 'en-US');
  assert.equal(english('සිංහලෙන් කතා කරමු', 'en-US'), 'si-LK');
  const fresh = languageSelector();
  assert.equal(fresh('...', 'si-LK'), 'si-LK');
  assert.equal(fresh('ඉංග්‍රීසියෙන් කතා කරන්න', 'si-LK'), 'en-US');
  assert.equal(fresh('හරි', 'si-LK'), 'en-US');
  assert.equal(languageSelector()('Hello', undefined), 'en-US');
});

test('timeout bypasses primary for this stage only and hangup never calls Azure', async () => {
  const run = failover(() => {});
  const controller = new AbortController();
  let backups = 0;
  const backup = () => {
    backups++;
    return 'azure';
  };
  const timeout = (signal) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 1000);
      signal.onabort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
    });
  assert.equal(await run('text', controller.signal, 10, timeout, backup), 'azure');
  assert.equal(await run('text', controller.signal, 10, () => 'wrong', backup), 'azure');
  assert.equal(await run('voice', controller.signal, 10, () => 'gemini', backup), 'gemini');
  const pending = run('voice', controller.signal, 500, timeout, backup);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(backups, 2);
});

test('24kHz mono WAV and raw PCM, reject missing audio', () => {
  const wav = Buffer.alloc(48);
  wav.write('RIFF');
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(24000, 24);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(4, 40);
  const result = decodeAudio({ data: wav.toString('base64'), mimeType: 'audio/wav' });
  assert.equal(result.rate, 24000);
  assert.equal(result.pcm.length, 4);
  assert.deepEqual(decodeAudio({ data: 'AAAAAA==', mimeType: 'audio/L16;rate=24000' }), result);
  assert.throws(() => decodeAudio(undefined));
});

test(
  'Gemini quota error uses Azure for text and voice in requested language',
  { timeout: 3000 },
  async (t) => {
    const c = new AbortController(),
      voices = [],
      messages = [];
    t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 429 }));
    const turns = [
      ['Speak Sinhala', 'en-US'],
      ['අද කාලගුණය කොහොමද?', 'si-LK'],
      ['ඉංග්‍රීසියෙන් කතා කරන්න', 'si-LK'],
      ['What is the weather?', 'en-US'],
    ];
    let next;
    await handleSpeech({
      ai: { geminiKey: 'fake' },
      speech: { language: 'si-LK', bilingual: true },
      signal: c.signal,
      report: () => {},
      log: () => {},
      recognize: async ({ onText }) => {
        const done = once(c.signal, 'abort');
        next = () => onText(...turns.shift());
        next();
        await done;
      },
      ask: async (_, history) => {
        messages.push(history);
        return 'test';
      },
      synthesize: async (_, { voice }) => {
        voices.push(voice);
        return Buffer.alloc(2);
      },
      play: async () => {
        if (turns.length) setImmediate(next);
        else c.abort();
      },
    });
    assert.equal(fetch.mock.calls.length, 2);
    assert.match(messages[0][0].content, /Answer in si-LK/);
    assert.match(messages[1][0].content, /Answer in en-US/);
    assert.equal(messages[1][1].content, 'අද කාලගුණය කොහොමද?');
    assert.equal(messages.length, 2);
    assert.match(voices[0], /^si-LK/);
    assert.match(voices[1], /^si-LK/);
    assert.match(voices[2], /^en-US/);
    assert.match(voices[3], /^en-US/);
  },
);

test('model can close without thanks only after the farewell plays', {timeout: 3000}, async () => {
  const c = new AbortController();
  const events = [];
  await handleSpeech({
    ai: {},
    speech: { language: 'en-US', bilingual: true },
    signal: c.signal,
    report: () => {},
    log: () => {},
    recognize: async ({ onText }) => {
      const done = once(c.signal, 'abort');
      onText("That's all.", 'en-US');
      await done;
    },
    ask: async () => 'Thank you for calling. Have a lovely day!',
    synthesize: async (_, { text }) => text,
    play: async text => events.push(text),
    hangup: async () => {
      events.push('hangup');
      c.abort();
    },
  });
  assert.deepEqual(events, ['Thank you for calling. Have a lovely day!', 'hangup']);
});
