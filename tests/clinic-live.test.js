import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { budget, liveSession } from '../src/clinic-live.js';
import { handleSpeech } from '../src/greeting.js';
import { schedule } from '../extras/hospital/schedule.js';

function temp(t) {
  const path = mkdtempSync(join(tmpdir(), 'clinic-live-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
test('project budget persists, resets Pacific day and observes token and retry limits', (t) => {
  const dir = temp(t);
  let now = Date.parse('2026-12-01T12:00Z');
  const check = () => budget(dir, () => now);
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 4; j++) assert.ok(check().update());
    assert.equal(check().update(), false);
    now += 61000;
  }
  assert.equal(check().update(), false);
  now += 86400000;
  assert.ok(check().update());
  check().cooldown();
  assert.equal(check().update(), false);
  now += 61000;
  assert.equal(check().update(52000), false);
  assert.equal(check().update(), false);
});

test('live audio requires speech and tool result, duplicate calls do not replay, interruption flushes audio', async (t) => {
  const stop = new AbortController();
  t.after(() => stop.abort());
  const ws = Object.assign(new EventEmitter(), {
    readyState: 1,
    bufferedAmount: 0,
    send() {},
    terminate() {},
  });
  const children = [];
  let calls = 0,
    writes = 0;
  const session = liveSession({
    signal: stop.signal,
    dial: () => ws,
    quota: { update: () => true },
    onSpeech() {},
    onTurn: async () => {
      calls++;
      return { language: 'si-LK', reply: 'හරි' };
    },
    start() {
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(),
        stdin: Object.assign(new EventEmitter(), {
          write() {
            writes++;
          },
        }),
        kill() {
          this.killed = true;
        },
      });
      children.push(child);
      return child;
    },
  });
  const event = (e) => ws.emit('message', JSON.stringify(e), false);
  const audio = () => ws.emit('message', Buffer.alloc(640), true);
  event({ event_type: 'ready' });
  audio();
  assert.equal(writes, 0);
  const speech = (frames = 6) =>
    children[0].stdout.emit(
      'data',
      Buffer.concat([Buffer.alloc(640 * frames, 6), Buffer.alloc(640 * 28)]),
    );
  speech();
  const tool = {
    event_type: 'function_call',
    name: 'clinic_turn',
    call_id: 'one',
    arguments: { text: 'සිංහල', language: 'si-LK' },
  };
  event(tool);
  await new Promise((resolve) => setImmediate(resolve));
  event(tool);
  assert.equal(calls, 1);
  audio();
  audio();
  assert.equal(writes, 2);
  speech();
  assert.equal(children[1].killed, undefined, 'short noise must not interrupt playback');
  speech(12);
  assert.ok(children[1].killed);
  audio();
  assert.equal(writes, 2);
  ws.emit('close', 1006);
  const recovery = await session;
  assert.ok(recovery.audio.length > 44);
  assert.equal(recovery.reply, undefined);
  assert.ok(children[0].killed);
});

for (const locale of ['si-LK', 'en-US'])
  test('hospital keeps ' + locale + ' after Live fallback and a conflicting request', async (t) => {
    const c = new AbortController();
    const other = locale === 'si-LK' ? 'en-US' : 'si-LK';
    const results = [];
    await handleSpeech({
      ai: { clinic: schedule(temp(t)), live: true, speechToken: 'mock' },
      speech: { language: 'si-LK', bilingual: true },
      signal: c.signal,
      report() {},
      log() {},
      greeting: 'hello',
      play: async () => {},
      connectLive: async ({ onSpeech, onTurn, signal }) => {
        for (const language of [locale, other]) {
          onSpeech();
          results.push(
            await onTurn(
              { language, text: language === 'si-LK' ? 'සිංහල' : 'English', intent: 'switch' },
              signal,
            ),
          );
        }
      },
      recognize: async (options) => {
        assert.equal(options.locale(), locale);
        c.abort();
      },
    });
    assert.deepEqual(
      results.map((r) => r.language),
      [locale, locale],
    );
    assert.ok(results.every((r) => /[\u0d80-\u0dff]/u.test(r.reply) === (locale === 'si-LK')));
  });
