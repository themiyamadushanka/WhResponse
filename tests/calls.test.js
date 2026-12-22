import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { monitorCalls } from '../src/calls.js';

test(
  'cloud monitor skips unrelated buttons and video, answers consecutive voice calls',
  { skip: !process.env.TEST_CHROMIUM },
  async (t) => {
    const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const events = [];
    const task = monitorCalls(page, { interval: 25, report: (message) => events.push(message) });
    const prompt = (type) =>
      page.setContent(`<style>@keyframes move {to {transform:translateX(120px)}}</style><div><span>Incoming ${type} call</span>
      <button style='animation:move .4s linear infinite' onclick="if(!event.isTrusted)return; document.body.innerHTML='<button>End call</button>'">Accept</button>
      <button>Decline</button></div>`);
    await page.setContent('<button onclick="this.remove()">Accept</button>');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('button').count(), 1);
    await prompt('video');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('button').count(), 2);
    await page.setContent(
      '<div><span>Incoming voice call</span><button onclick="document.body.replaceChildren()">Answer</button><button>Reject</button></div>',
    );
    await page.locator('button').first().waitFor({ state: 'detached', timeout: 3000 });
    await page.waitForTimeout(200);
    for (let i = 1; i <= 2; i++) {
      if (i === 1) await prompt('voice');
      else
        await page.setContent(`<div><span>Incoming voice call</span>
        <div role="button" onclick="if(event.isTrusted)document.body.innerHTML='<button>End call</button>'">Answer</div>
        <button>Decline</button></div>`);
      await page.getByText('End call').waitFor({ timeout: 3000 });
      await page.waitForTimeout(150);
      await page.setContent('<main>Chats</main>');
      for (let j = 0; j < 50 && events.filter((e) => e === 'Call ended').length < i; j++)
        await page.waitForTimeout(50);
      assert.equal(events.filter((e) => e === 'Call ended').length, i);
    }
    await page.close();
    await task;
  },
);

import { callState, checkMicrophone } from '../src/diagnostics.js';

test(
  'classifies visible warnings privately and releases the diagnostic microphone',
  { skip: !process.env.TEST_CHROMIUM },
  async (t) => {
    const browser = await chromium.launch({
      executablePath: process.env.TEST_CHROMIUM,
      args: ['--use-fake-device-for-media-stream'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ permissions: ['microphone'] });
    await page.route('**/*', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<div role="dialog">Caller 12345: microphone permission denied</div><div hidden role="alert">network</div>',
      }),
    );
    await page.goto('https://web.whatsapp.com/');
    assert.deepEqual(await page.evaluate(callState), {
      dialogs: 1,
      hints: ['microphone', 'permission'],
      playing: false,
    });
    await page.evaluate(() => {
      const devices = navigator.mediaDevices;
      const get = devices.getUserMedia.bind(devices);
      devices.getUserMedia = async (options) => (window.testStream = await get(options));
    });
    assert.equal(await page.evaluate(checkMicrophone), 'live');
    assert.equal(await page.evaluate(() => window.testStream.getTracks()[0].readyState), 'ended');
  },
);

test(
  'Chromium opens the real PulseAudio virtual microphone without fake audio',
  { skip: !process.env.TEST_CHROMIUM || process.env.TEST_PULSE !== '1' },
  async (t) => {
    assert.equal(process.env.PULSE_SOURCE, 'wa_input');
    const browser = await chromium.launch({
      executablePath: process.env.TEST_CHROMIUM,
      args: ['--use-fake-ui-for-media-stream'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ permissions: ['microphone'] });
    await page.route('**/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
    );
    await page.goto('https://web.whatsapp.com/');
    assert.equal(await page.evaluate(checkMicrophone), 'live');
    const labels = await page.evaluate(async () =>
      (await navigator.mediaDevices.enumerateDevices())
        .filter((device) => device.kind === 'audioinput')
        .map((device) => device.label),
    );
    assert.ok(labels.includes('WhResponse_Microphone'));
  },
);

test(
  'idle monitor wakes on a new voice prompt without the periodic check',
  { skip: !process.env.TEST_CHROMIUM },
  async (t) => {
    const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.setContent('<main>Chats</main>');
    const events = [];
    const task = monitorCalls(page, { report: (message) => events.push(message) });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      document.body.innerHTML =
        '<div><span>Incoming voice call</span><button onclick="document.body.innerHTML=\'<button>End call</button>\'">Answer</button><button>Reject</button></div>';
    });
    await page.getByText('End call').waitFor({ timeout: 2000 });
    assert.ok(events.includes('Answering incoming call'));
    await page.close();
    await task;
  },
);

test('slow Chromium accepts one trusted input even with a busy focus handler',
  { skip: !process.env.TEST_CHROMIUM }, async (t) => {
    const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.setContent('<main>' + '<div>Chat</div>'.repeat(500) + '</main>');
    await page.evaluate(() => {
      document.body.insertAdjacentHTML('afterbegin',
        '<section> <span>Incoming voice call</span><button>Answer</button><button>Decline</button></section>');
      const button = document.querySelector('button');
      button.onfocus = () => {
        const until = performance.now() + 500;
        while (performance.now() < until) {}
      };
      button.onclick = e => {
        if (e.isTrusted) document.body.innerHTML = '<button>End call</button>';
      };
    });
    const events = [];
    const task = monitorCalls(page, { report: message => events.push(message) });
    await page.getByText('End call').waitFor({ timeout: 8000 });
    await page.close();
    await task;
    assert.equal(events.filter(e => e === 'Answering incoming call').length, 1);
    assert.ok(events.some(e => e.startsWith('Answer input sent')));
    assert.ok(!events.some(e => e.includes('Timeout')));
  });
