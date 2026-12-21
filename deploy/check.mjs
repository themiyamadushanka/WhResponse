import {execFileSync} from 'node:child_process';
import {readFileSync, existsSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {homedir} from 'node:os';
import {pathToFileURL} from 'node:url';

const repo = 'themiyamadushanka/WhResponse';
export function passed(runs, sha) {
  const run = runs.find(r => r.head_sha === sha && r.event === 'push' &&
    r.head_branch === 'low-memory-1gb' && r.head_repository?.full_name === repo &&
    r.path === '.github/workflows/low-memory.yml');
  return run?.status === 'completed' && run.conclusion === 'success';
}

async function check([command, arg]) {
  if (command === 'ci') {
    if (!/^[a-f0-9]{40}$/.test(arg)) throw Error('Invalid revision');
    const url = 'https://api.github.com/repos/'+repo+'/actions/runs?event=push&branch=low-memory-1gb&head_sha='+arg;
    const result = execFileSync('curl',['-fsS','--max-time','15',url],{encoding:'utf8'});
    return passed(JSON.parse(result).workflow_runs,arg);
  }
  const env = parseEnv(readFileSync('.env','utf8'));
  const port = Number(env.PORT || 10000);
  if (!env.QR_PASSWORD || !Number.isInteger(port) || port < 1 || port > 65535)
    throw Error('Set QR_PASSWORD and a valid PORT in .env first.');
  if (command === 'config') {
    const saved = name => existsSync(homedir()+'/.config/whresponse/'+name+'.json');
    if (!env.AZURE_SPEECH_KEY && !saved('speech')) throw Error('Set Azure Speech settings in .env');
    if (env.AZURE_OPENAI_API_KEY ? !env.AZURE_OPENAI_ENDPOINT : !saved('openai'))
      throw Error('Set Azure OpenAI settings in .env');
    console.log(port);
    return true;
  }
  const auth = Buffer.from('admin:'+env.QR_PASSWORD).toString('base64');
  const r = await fetch('http://127.0.0.1:'+port+'/status',{
    headers:{Authorization:'Basic '+auth},signal:AbortSignal.timeout(3000),redirect:'error'
  });
  if (!r.ok) return false;
  const {status} = await r.json();
  return status === 'Waiting for incoming voice calls' ||
    (command === 'ready' && /^(Incoming call|Connected,|Answering incoming call|Answer input sent)/.test(status));
}
if (pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { if (!await check(process.argv.slice(2))) process.exitCode=1; }
  catch (error) { console.error(error.message); process.exitCode=1; }
}
