import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';

for (const hospital of [false, true]) {
  test('private dashboard with hospital mode ' + hospital, { timeout: 10000 }, async (t) => {
    const password = randomUUID();
    // An empty command path prevents audio, browser and network service startup.
    const child = spawn(process.execPath, ['cloud.js'], {
      env: {
        PATH: '',
        PORT: '0',
        QR_PASSWORD: password,
        ENABLE_AI: '1',
        HOSPITAL: hospital ? '1' : '0',
        AZURE_OPENAI_ENDPOINT: 'https://test.openai.azure.com',
        AZURE_OPENAI_API_KEY: 'dummy',
      },
    });
    t.after(() => child.kill());
    const [line] = await once(child.stdout, 'data');
    const base = 'http://127.0.0.1:' + line.toString().match(/Listening on (\d+)/)[1];
    const get = (path) =>
      fetch(base + path, {
        headers: { Authorization: 'Basic ' + Buffer.from('admin:' + password).toString('base64') },
      });
    assert.equal((await fetch(base + '/hospital')).status, 401);
    const page = await (await get('/')).text();
    assert.equal(page.includes('Appointments'), hospital);
    assert.ok(page.includes('v1.0.2'));
    assert.ok(page.includes(hospital ? 'Hospital appointments' : 'AI voice assistant'));
    assert.ok(page.includes('Live conversation'));
    assert.equal((await get('/hospital')).status, hospital ? 200 : 404);
    assert.equal((await get('/api/schedule')).status, hospital ? 200 : 404);
  });
}

test(
  'link screen waits for confirmation, hides the code on request and fits phones',
  { skip: !process.env.TEST_CHROMIUM },
  async (t) => {
    const { chromium } = await import('playwright');
    const { readFileSync } = await import('node:fs');
    const html = readFileSync(new URL('../src/dashboard.html', import.meta.url), 'utf8');
    const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
    page.setDefaultTimeout(6000);
    let status = 404;
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    );
    await page.route('http://localhost/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/status')
        return route.fulfill({ json: { status: 'Waiting for incoming voice calls' } });
      if (path === '/qr.png')
        return route.fulfill(status === 200 ? { contentType: 'image/png', body: png } : { status });
      return route.fulfill({ contentType: 'text/html', body: html });
    });
    await page.goto('http://localhost/');
    await page.getByText('Scan later').waitFor();
    assert.equal(await page.locator('body').getAttribute('data-mode'), 'waiting');
    status = 200;
    await page.reload();
    await page.locator('#qr').waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    await page.getByText('Scan later').click();
    assert.equal(await page.locator('#qr').getAttribute('src'), null);
    await page.getByText('Show code').click();
    await page.locator('#qr').waitFor();
    status = 204;
    await page.getByText('Ready for calls').waitFor();
    assert.equal(await page.locator('#qr').getAttribute('src'), null);
    assert.equal(await page.locator('#steps').isVisible(), false);
  },
);
