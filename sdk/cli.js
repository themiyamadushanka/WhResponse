#!/usr/bin/env node
import { writeFile, readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { WhResponse } from './index.js';

async function main(command) {
  if (command === 'init') {
    await writeFile('.env', `# Keep this file private. Use web mode for a remote server.
QR_MODE=terminal
QR_PASSWORD=
PORT=10000
PROFILE=./profile
# Enable automatic pickup only after configuring speech
AUTO_ANSWER=0
AZURE_SPEECH_KEY=
AZURE_SPEECH_REGION=eastasia
AZURE_OPENAI_ENDPOINT=
AZURE_OPENAI_API_KEY=
AZURE_OPENAI_DEPLOYMENT=gpt-5-mini
GREETING_TEXT=
AI_INSTRUCTIONS=
`, { flag: 'wx', mode: 0o600 });
    console.log('Created .env. Exclude .env and profile/ from Git. Run whresponse start.');
    return;
  }
  if (command !== 'start') {
    console.log('Usage: whresponse init | whresponse start');
    return;
  }
  const file = await readFile('.env', 'utf8').catch(e => {
    if (e.code !== 'ENOENT') throw e;
    return '';
  });
  const env = { ...parseEnv(file), ...process.env };
  const bot = new WhResponse({
    qr: env.QR_MODE || 'terminal',
    dashboard: { password: env.QR_PASSWORD, port: Number(env.PORT || 10000) },
    profile: env.PROFILE, autoAnswer: env.AUTO_ANSWER === '1',
    speech: env.AZURE_SPEECH_KEY ? { key: env.AZURE_SPEECH_KEY, region: env.AZURE_SPEECH_REGION } : undefined,
    ai: env.AZURE_OPENAI_API_KEY ? { provider: 'azure', key: env.AZURE_OPENAI_API_KEY,
      endpoint: env.AZURE_OPENAI_ENDPOINT, model: env.AZURE_OPENAI_DEPLOYMENT } : undefined,
    greeting: env.GREETING_TEXT, instructions: env.AI_INSTRUCTIONS,
  });
  if (env.QR_MODE === 'custom') throw Error('Use the JavaScript API for custom QR events');
  if (env.AUTO_ANSWER === '1' && !env.AZURE_SPEECH_KEY) throw Error('Configure speech before enabling automatic pickup');
  bot.on('dashboard', url => console.log('Open', url, 'and sign in as admin'));
  bot.on('connected', () => console.log('WhatsApp linked'));
  bot.on('disconnected', () => console.log('Checking WhatsApp link'));
  bot.on('status', message => console.log(message));
  bot.on('error', error => { console.error(error.message); process.exitCode = 1; });
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => void bot.stop());
  await bot.start();
}
main(process.argv[2]).catch(error => {
  console.error(error.code === 'EEXIST' ? '.env already exists. Leaving it unchanged.' : error.message);
  process.exitCode = 1;
});
