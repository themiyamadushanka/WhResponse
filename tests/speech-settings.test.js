import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, chmod, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { speechSettings } from '../src/speech-settings.js';

test('Speech credentials are private, replaceable and exclude unrelated settings', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'speech-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const settings = speechSettings(home);
  const file = join(home, '.config/whresponse/speech.json');
  await settings.save({ key: 'test', region: 'eastasia', password: 'unrelated' });
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await settings.load(), { key: 'test', region: 'eastasia' });
  await settings.save({ key: 'replacement', region: 'eastus' });
  assert.deepEqual(await settings.load(), { key: 'replacement', region: 'eastus' });
  await chmod(file, 0o644);
  await assert.rejects(settings.load(), /Unsafe permissions/);
});

import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { aiSettings } from '../src/speech-settings.js';

test('setup confirms pasted length and preserves validated settings after a 401', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'ai-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const mock = join(home, 'mock.mjs');
  await writeFile(
    mock,
    `globalThis.fetch=async(url,{headers})=>{
    if(headers['api-key']!=='dummy-key')return new Response('Rejected',{status:401});
    return new Response('data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\\n\\ndata: [DONE]\\n');
  };`,
  );
  function setup(key) {
    const result = spawnSync('bash', ['scripts/start-ai.sh', '--setup-ai'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: home, NODE_OPTIONS: '--import=' + mock },
      input: 'https://example.openai.azure.com/\n\n\n  ' + key + '  \n',
    });
    assert.ifError(result.error);
    assert.ok(!(result.stdout + result.stderr).includes(key));
    return result;
  }
  const ok = setup('dummy-key');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Nothing received/);
  assert.match(ok.stdout, /9 characters/);
  assert.equal((await stat(join(home, '.config/whresponse/openai.json'))).mode & 0o777, 0o600);
  const failed = setup('bad-key');
  assert.equal(failed.status, 1);
  assert.match(failed.stdout + failed.stderr, /401/);
  assert.equal((await aiSettings(home).load()).AZURE_OPENAI_API_KEY, 'dummy-key');
});
