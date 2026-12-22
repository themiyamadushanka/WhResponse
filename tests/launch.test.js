import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

test('one command reads private settings without shell expansion or mixing modes', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'wh-launch-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const path of ['scripts', 'extras', '.env.example'])
    symlinkSync(resolve(path), join(home, path));
  writeFileSync(
    join(home, '.env'),
    [
      'QR_PASSWORD="Example # protected"',
      'AZURE_SPEECH_KEY=example',
      'AZURE_OPENAI_API_KEY=example',
      'AZURE_OPENAI_ENDPOINT=https://demo.openai.azure.com',
      'AI_INSTRUCTIONS="Use the price $50"',
      'GREETING_TEXT="Hello there"',
      'PORT=12345',
      'HOSPITAL=1',
      'GEMINI_API_KEY=example',
    ].join('\n'),
  );
  writeFileSync(
    join(home, 'cloud.js'),
    `
 const e=process.env;
 console.log(JSON.stringify([e.HOSPITAL,e.PRIVATE_DASHBOARD,e.BILINGUAL,e.PORT,e.QR_PASSWORD==='Example # protected',e.AI_INSTRUCTIONS,e.GREETING_TEXT]));`,
  );
  const run = (mode, extra = {}) =>
    spawnSync(process.execPath, ['scripts/launch.js', mode], {
      cwd: home,
      env: { PATH: process.env.PATH, HOME: home, ...extra },
      encoding: 'utf8',
      timeout: 5000,
    });
  const main = run('main', { HOSPITAL: '1', PORT: '12346' });
  assert.equal(main.status, 0, main.stderr);
  assert.deepEqual(JSON.parse(main.stdout), [
    '0',
    '1',
    '1',
    '12346',
    true,
    'Use the price $50',
    'Hello there',
  ]);
  const hospital = run('hospital');
  assert.equal(hospital.status, 0, hospital.stderr);
  assert.deepEqual(JSON.parse(hospital.stdout).slice(0, 5), ['0', '1', '1', '12345', true]);
  const hosted = run('hosted', { AZURE_SPEECH_REGION: 'eastasia' });
  assert.equal(hosted.status, 0, hosted.stderr);
  assert.equal(JSON.parse(hosted.stdout)[1], '0');
  assert.notEqual(run('hosted', { QR_PASSWORD: 'short' }).status, 0);
});
