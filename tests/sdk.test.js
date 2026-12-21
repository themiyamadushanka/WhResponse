import test from 'node:test';
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import decode from 'jsqr';
import { chromium } from 'playwright';
import { WhResponse, WhatsAppVoice } from 'whresponse';
import { terminalQR } from '../sdk/qr.js';

const token = 'test-fixture,' + 'abcXYZ+/='.repeat(24);
const image = await QRCode.toBuffer(token, { scale: 6 });

test('terminal blocks round-trip to the original QR payload without printing raw credentials', async () => {
  let text;
  await terminalQR(image, { write: s => text = s });
  assert.ok(!text.includes(token));
  const rows = text.split('\x1b[97;40m')[1].split('\x1b')[0].split('\n');
  const width = rows[0].length * 5;
  const height = rows.length * 10;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = rows[Math.floor(y / 10)][Math.floor(x / 5)];
      const white = cell === '█' || cell === (y % 10 < 5 ? '▀' : '▄');
      const v = white ? 255 : 0;
      pixels.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  assert.equal(decode(pixels, width, height)?.data, token);
});

test('web requires authentication and invalid options fail before opening a browser', async () => {
  await assert.rejects(new WhResponse({ qr: 'web' }).start(), /password/);
  await assert.rejects(new WhResponse({ qr: 'custom', ai: async () => 'ok' }).start(), /speech/);
});

test('web QR is private and disappears on linking, including restored sessions', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'sdk-web-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  let linked = false;
  t.mock.method(WhatsAppVoice.prototype, 'connect', async function () {
    assert.equal(this.options.profile, profile);
    this.context = Object.assign(new EventEmitter(), { close() {} });
    this.page = { isClosed: () => false, evaluate: async () => linked
      ? { linked } : { data: 'data:image/png;base64,' + image.toString('base64') } };
  });
  const bot = new WhResponse({ qr: 'web', dashboard: { port: 0, password: 'test' }, profile });
  t.after(() => bot.stop());
  await bot.start();
  const get = () => fetch(bot.dashboardUrl + '/qr.png', {
    headers: { Authorization: 'Basic ' + Buffer.from('admin:test').toString('base64') },
  });
  assert.equal((await fetch(bot.dashboardUrl + '/qr.png')).status, 401);
  assert.deepEqual(Buffer.from(await (await get()).arrayBuffer()), image);
  linked = true;
  await once(bot, 'connected', { signal: AbortSignal.timeout(4000) });
  assert.equal((await get()).status, 204);
  await bot.stop();
  const restored = once(bot, 'connected', { signal: AbortSignal.timeout(3000) });
  await bot.start();
  await restored;
  assert.equal((await get()).status, 204);
});

test('custom mode delivers PNG changes from Chromium, then confirms linkage without a port',
  { skip: !process.env.TEST_CHROMIUM, timeout: 15000 }, async t => {
    const profile = await mkdtemp(join(tmpdir(), 'sdk-custom-'));
    const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM });
    const page = await browser.newPage();
    t.mock.method(WhatsAppVoice.prototype, 'connect', async function () {
      this.context = page.context();
      this.page = page;
    });
    const draw = async token => page.evaluate(async data => {
      const img = new Image();
      img.src = data;
      await img.decode();
      document.querySelector('canvas').getContext('2d').drawImage(img, 0, 0);
    }, await QRCode.toDataURL(token, { width: 300 }));
    await page.setContent('<canvas aria-label="QR" width="300" height="300"></canvas>');
    await draw('first');
    const bot = new WhResponse({ qr: 'custom', profile });
    t.after(async () => {
      await bot.stop();
      await browser.close();
      await rm(profile, { recursive: true, force: true });
    });
    const first = once(bot, 'qr');
    await bot.start();
    assert.equal(bot.dashboardUrl, undefined);
    const [png] = await first;
    assert.equal(png.subarray(1,4).toString(), 'PNG');
    const next = once(bot, 'qr');
    await draw('second');
    assert.ok(!png.equals((await next)[0]));
    const linked = once(bot, 'connected');
    await page.setContent('<div id="pane-side">Chats</div>');
    await linked;
  });

test('manual pickup waits for answer and invalidates the call on disconnect',
  { skip: !process.env.TEST_CHROMIUM, timeout: 12000 }, async t => {
    const { monitorCalls } = await import('../src/calls.js');
    const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.setContent(`<div><span>Incoming voice call</span>
      <button onclick="document.body.innerHTML='<button>End call</button>'">Answer voice call</button>
      <button>Decline</button></div>`);
    const events = new EventEmitter();
    const ringing = once(events, 'ringing');
    const active = once(events, 'active');
    const task = monitorCalls(page, {
      report() {}, interval: 30,
      onRing: answer => events.emit('ringing', answer),
      onActive: signal => events.emit('active', signal),
    });
    const [answer] = await ringing;
    await page.waitForTimeout(150);
    assert.ok(await page.getByText('Answer voice call').isVisible());
    answer();
    const [signal] = await active;
    const ended = once(signal, 'abort');
    await page.setContent('<div>Chats</div>');
    await ended;
    assert.throws(answer, /no longer ringing/);
    await page.close();
    await task;
  });
