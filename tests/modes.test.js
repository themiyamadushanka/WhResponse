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
    assert.equal(page.includes('Doctor channeling'), hospital);
    assert.equal((await get('/hospital')).status, hospital ? 200 : 404);
    assert.equal((await get('/api/schedule')).status, hospital ? 200 : 404);
  });
}
