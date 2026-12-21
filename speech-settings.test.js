import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,chmod,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {speechSettings} from './speech-settings.js';

test('Speech credentials are private, replaceable and exclude unrelated settings',async t=>{
  const home=await mkdtemp(join(tmpdir(),'speech-test-'));
  t.after(()=>rm(home,{recursive:true,force:true}));
  const settings=speechSettings(home);
  const file=join(home,'.config/whresponse/speech.json');
  await settings.save({key:'test',region:'eastasia',password:'unrelated'});
  assert.equal((await stat(file)).mode & 0o777,0o600);
  assert.deepEqual(await settings.load(),{key:'test',region:'eastasia'});
  await settings.save({key:'replacement',region:'eastus'});
  assert.deepEqual(await settings.load(),{key:'replacement',region:'eastus'});
  await chmod(file,0o644);
  await assert.rejects(settings.load(),/Unsafe permissions/);
});
