import { parseEnv } from 'node:util';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const modes = {
  main: ['scripts/start-ai.sh', 1, 0],
  hospital: ['extras/hospital/start.sh', 1, 0],
  ai: ['scripts/start-ai.sh', 0, 0],
  gemini: ['scripts/start-ai.sh', 1, 1],
  greet: ['scripts/start-greeting.sh', 0, 0],
};
const [requested, ...args] = process.argv.slice(2);
const hosted = requested === 'hosted';
// Existing VPS unit launches hospital; this branch runs the general assistant instead.
const selected = hosted ? process.env.APP_MODE || 'main' : requested;
const mode = selected === 'hospital' ? 'gemini' : selected;
if (!Object.hasOwn(modes, mode)) throw Error('Choose main, hospital, ai, gemini or greet.');
const [script, bilingual, gemini] = modes[mode];
const env = { ...process.env };
try {
  const settings = parseEnv(readFileSync('.env', 'utf8'));
  const allowed = parseEnv(readFileSync('.env.example', 'utf8'));
  for (const key of Object.keys(allowed)) {
    if (settings[key] && !env[key]) env[key] = settings[key];
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (
  !/^\d+$/.test(env.PORT || '10000') ||
  Number(env.PORT || 10000) < 1 ||
  Number(env.PORT) > 65535
) {
  console.error('Choose a port between 1 and 65535 in .env.');
  process.exit(1);
}
env.HOSPITAL = '0';
if (selected === 'hospital') {
  env.GREETING_TEXT = 'Hello! Welcome to our AI assistant. You can speak in English or Sinhala. ආයුබෝවන්! ඔබට සිංහලෙන් හෝ ඉංග්‍රීසියෙන් කතා කරන්න පුළුවන්.';
  env.GREETING_VOICE = 'en-US-JennyNeural';
}
env.BILINGUAL = bilingual ? '1' : env.BILINGUAL || '0';
env.USE_GEMINI = selected === 'hospital' && !env.GEMINI_API_KEY ? '0' : String(gemini);
env.PRIVATE_DASHBOARD = hosted ? '0' : '1';
if (hosted) {
  const required = ['QR_PASSWORD', 'AZURE_SPEECH_KEY', 'AZURE_SPEECH_REGION'];
  if (mode !== 'greet') required.push('AZURE_OPENAI_ENDPOINT', 'AZURE_OPENAI_API_KEY');
  if (mode === 'gemini') required.push('GEMINI_API_KEY');
  const missing = required.filter((key) => !env[key]?.trim());
  if (missing.length) throw Error('Set these service variables: ' + missing.join(', '));
  if (env.QR_PASSWORD.length < 16)
    throw Error('Use a dashboard password with at least 16 characters.');
  env.DATA_DIR ||= '/data';
}
if (mode === 'greet') env.ENABLE_AI = '0';
const child = spawn('bash', [script, ...args], { stdio: 'inherit', env });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
});
