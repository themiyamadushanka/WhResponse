import { configureSinhalaTts, warmSinhala, hasSinhalaTts } from './src/remote-sinhala-tts.js';
import { openAIConfig } from './src/assistant.js';
import { liveFeed, livePanel } from './src/live.js';
import { speechSettings, aiSettings, geminiSettings } from './src/speech-settings.js';
import { greetingOptions, prepareGreeting } from './src/greeting.js';
import { monitorCalls } from './src/calls.js';
import http from 'node:http';
import { join } from 'node:path';
import { mkdirSync, accessSync, constants } from 'node:fs';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
const exec = promisify(execFile);
import { timingSafeEqual } from 'node:crypto';
import WhatsAppVoice from './src/whatsapp.js';

const dataDir = process.env.DATA_DIR;
if (dataDir) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  accessSync(dataDir, constants.W_OK);
}
const client = new WhatsAppVoice({ profile: dataDir ? join(dataDir, 'profile') : undefined });
let status = 'waiting for configuration',
  started = false,
  qrCache = null,
  linked = false,
  qrAt = 0,
  qrPending = null;
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const dashboard = readFileSync(new URL('./src/dashboard.html', import.meta.url), 'utf8');
const password = process.env.QR_PASSWORD;
// Keep credentials out of the browser, display and audio child processes.
const ai =
  process.env.ENABLE_AI === '1'
    ? openAIConfig(process.env.LOAD_SAVED_AI === '1' ? await aiSettings().load() : process.env)
    : undefined;
const hospital =
  ai && process.env.HOSPITAL === '1' ? await import('./extras/hospital/index.js') : null;
if (hospital) ai.clinic = hospital.schedule(dataDir ? join(dataDir, 'bookings') : undefined);
delete process.env.AZURE_OPENAI_API_KEY;
if (ai && process.env.USE_GEMINI === '1') {
  ai.geminiKey = process.env.GEMINI_API_KEY?.trim() || (await geminiSettings().load()).key;
}
delete process.env.GEMINI_API_KEY;
if (hospital && process.env.CLINIC_INTERPRETER === 'gemini')
  ai.intentToken = process.env.TTS_BEARER_TOKEN?.trim();
const geminiSpeech = ai && (!hospital || (process.env.CLINIC_SPEECH || process.env.CLINIC_INTERPRETER) === 'gemini');
if (geminiSpeech && process.env.TTS_BEARER_TOKEN?.trim()) ai.speechToken = process.env.TTS_BEARER_TOKEN.trim();
if (hospital && ai?.speechToken && process.env.CLINIC_LIVE !== '0') ai.live = true;
configureSinhalaTts(process.env.TTS_BEARER_TOKEN);
delete process.env.TTS_BEARER_TOKEN;
const speechKey = process.env.AZURE_SPEECH_KEY?.trim();
delete process.env.AZURE_SPEECH_KEY;
delete process.env.QR_PASSWORD;
function auth(req) {
  const a = Buffer.from(req.headers.authorization || '');
  const b = Buffer.from('Basic ' + Buffer.from('admin:' + password).toString('base64'));
  return !!password && a.length === b.length && timingSafeEqual(a, b);
}
const server = http
  .createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.url === '/healthz') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('ok');
      return;
    }
    if (!password) {
      res.statusCode = 503;
      res.end('Set QR_PASSWORD in Render environment first');
      return;
    }
    if (!auth(req)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="WhResponse"' });
      res.end();
      return;
    }
    try {
      if (['/hospital', '/api/schedule'].includes(req.url.split('?')[0])) {
        if (!hospital) {
          res.writeHead(404);
          return res.end('Not found');
        }
        return await hospital.clinicRequest(req, res, ai.clinic);
      }
      if (req.url === '/status') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ status }));
        return;
      }
      if (req.url?.split('?')[0] === '/qr.png') {
        if (!started || !client.page || client.page.isClosed()) {
          res.statusCode = 503;
          res.end('Browser starting');
          return;
        }
        // A connected call already confirms linkage. Avoid Chromium work during audio.
        if (status.startsWith('Connected')) {
          res.writeHead(204);
          return res.end();
        }
        if (!qrPending && Date.now() - qrAt > 3000)
          qrPending = (async () => {
            const result = await client.page.evaluate(() => {
              // Missing QR alone can also mean WhatsApp is still loading.
              const chats = document.querySelector(
                '#pane-side, [data-testid="chat-list"], #side [aria-label="Chats"]',
              );
              if (chats?.checkVisibility()) return { linked: true };
              const canvases = [...document.querySelectorAll('canvas')].filter((c) => {
                const r = c.getBoundingClientRect();
                return (
                  r.width >= 120 &&
                  r.height >= 120 &&
                  Math.abs(r.width - r.height) < 10 &&
                  c.checkVisibility()
                );
              });
              const canvas =
                canvases.find((c) => c.closest('[data-ref]')) ||
                canvases.find((c) => c.getAttribute('aria-label')?.toLowerCase().includes('qr')) ||
                canvases[0];
              return { linked: false, data: canvas?.toDataURL('image/png') };
            });
            linked = result.linked;
            const data = result.data;
            qrCache = data ? Buffer.from(data.split(',')[1], 'base64') : null;
            qrAt = Date.now();
          })().finally(() => {
            qrPending = null;
          });
        if (qrPending) await qrPending;
        if (linked) {
          res.writeHead(204);
          return res.end();
        }
        if (!qrCache) {
          res.statusCode = 404;
          res.end('QR not visible');
          return;
        }
        res.setHeader('Content-Type', 'image/png');
        res.end(qrCache);
        return;
      }
      if (req.url === '/inspect' && process.env.PRIVATE_DASHBOARD !== '0') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(await client.inspect()));
        return;
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(
        dashboard
          .replace('<!--version-->', version)
          .replace(
            '<!--mode-->',
            hospital ? 'Hospital appointments' : ai ? 'AI voice assistant' : 'WhatsApp calls',
          )
          .replace('<!--hospital-->', hospital?.navigation || '')
          .replace('<!--live-->', () => (ai ? livePanel : '')),
      );
    } catch {
      res.statusCode = 503;
      res.end('Browser not ready');
    }
  })
  .listen(
    Number(process.env.PORT || 10000),
    (ai?.clinic && process.env.PRIVATE_DASHBOARD !== '0') || process.env.PRIVATE_DASHBOARD === '1'
      ? '127.0.0.1'
      : '0.0.0.0',
    () => {
      console.log('[HTTP] Listening on ' + server.address().port);
      const port = server.address().port;
      const publicUrl =
        process.env.PUBLIC_URL ||
        process.env.RENDER_EXTERNAL_URL ||
        (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : '');
      const link =
        process.env.PRIVATE_DASHBOARD === '0'
          ? /^https:\/\/[a-z0-9.-]+\/?$/i.test(publicUrl)
            ? publicUrl
            : 'Use your hosting dashboard’s HTTPS link'
          : process.env.CODESPACE_NAME && process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN
            ? 'https://' +
              process.env.CODESPACE_NAME +
              '-' +
              port +
              '.' +
              process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN
            : 'http://127.0.0.1:' + port;
      console.log(
        '\nWhResponse v' +
          version +
          ' · ' +
          (hospital ? 'Hospital appointments' : ai ? 'AI voice assistant' : 'WhatsApp calls'),
      );
      console.log(
        'Open your dashboard  ' + link + '\nSign in as admin with your dashboard password.\n',
      );
      if (
        process.env.DISPLAY &&
        !process.env.SSH_CONNECTION &&
        process.env.PRIVATE_DASHBOARD === '1'
      ) {
        const opener = spawn('xdg-open', [link], { stdio: 'ignore', detached: true });
        opener.on('error', () => {});
        opener.unref();
      }
      void startBrowser();
    },
  );
server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(
    'Port ' +
      (process.env.PORT || 10000) +
      ' is busy. Stop the previous app with Ctrl+C before starting another mode.',
  );
  process.exitCode = 1;
});
const emit = ai ? liveFeed(server, auth) : undefined;
async function startBrowser() {
  if (!password) {
    console.log('[PROBE] Set QR_PASSWORD to enable browser');
    return;
  }
  try {
    status = 'Starting audio';
    console.log('[AUDIO] Starting');
    const audio = await exec('bash', ['scripts/setup-audio.sh', 'true'], { timeout: 20000 });
    console.log('[AUDIO]', audio.stdout, audio.stderr);
    process.env.PULSE_SINK = 'wa_out';
    process.env.PULSE_SOURCE = 'wa_input';
    status = 'Starting display';
    console.log('[DISPLAY] Starting Xvfb');
    let displayNumber = 100;
    while (
      existsSync('/tmp/.X' + displayNumber + '-lock') ||
      existsSync('/tmp/.X11-unix/X' + displayNumber)
    )
      displayNumber++;
    const displayName = ':' + displayNumber;
    const display = spawn(
      'Xvfb',
      [displayName, '-screen', '0', '900x700x16', '-nolisten', 'tcp', '-ac'],
      { stdio: 'inherit' },
    );
    let displayError;
    display.on('error', (e) => {
      displayError = e;
    });
    display.on('exit', (code) => {
      displayError = new Error('Xvfb exited ' + code);
      console.error('[DISPLAY]', displayError.message);
    });
    for (let i = 0; i < 100; i++) {
      if (displayError) throw displayError;
      if (existsSync('/tmp/.X11-unix/X' + displayNumber)) {
        await delay(300);
        break;
      }
      await delay(100);
    }
    if (displayError) throw displayError;
    if (!existsSync('/tmp/.X11-unix/X' + displayNumber)) throw new Error('Xvfb startup timeout');
    process.env.DISPLAY = displayName;
    console.log('[DISPLAY] Ready ' + displayName);
    status = 'Starting browser';
    console.log('[PROBE] Launching Chromium');
    await client.connect();
    status = 'Browser started';
    started = true;
    console.log('[PROBE] Browser started');
    if (process.env.AUTO_ANSWER === '1') {
      const selectors = process.env.CALL_SELECTORS
        ? JSON.parse(process.env.CALL_SELECTORS)
        : undefined;
      const speech =
        process.env.TRANSCRIBE === '1'
          ? {
              ...(process.env.SPEECH_SETTINGS_MODE === 'load'
                ? await speechSettings().load()
                : { key: speechKey, region: process.env.AZURE_SPEECH_REGION }),
              preferGemini: Boolean(ai?.speechToken),
              bilingual: !!ai && process.env.BILINGUAL === '1',
              language: process.env.SPEECH_LANGUAGE || 'si-LK',
            }
          : undefined;
      if (speech && (!speech.key || !speech.region))
        throw Error('Azure credentials required for TRANSCRIBE=1');
      const report = (message) => {
        if (status === message) return;
        status = message;
        console.log('[CALL]', message);
      };
      let greeting;
      if (process.env.GREET === '1') {
        if (!speech) throw Error('Set TRANSCRIBE=1 with GREET=1');
        report('Preparing spoken greeting');
        if (ai?.clinic && speech.bilingual) {
          greeting = await hospital.welcome(speech, prepareGreeting);
        } else greeting = await prepareGreeting(speech, greetingOptions(speech.language));
        console.log('[TTS] Greeting ready');
        if (process.env.SPEECH_SETTINGS_MODE === 'save') {
          await speechSettings().save(speech);
          console.log('[TTS] Speech key and region saved');
        }
      }
      if (ai)
        console.log(
          '[AI] Enabled',
          ai.geminiKey ? 'Gemini with Azure fallback' : 'Azure',
          ai.model,
          speech?.bilingual ? 'si-LK + en-US' : '',
        );
      if (ai?.speechToken) console.log('[STT] Gemini Sinhala with Azure backup');
      if (ai?.clinic && hasSinhalaTts() && speech?.language === 'si-LK') {
        const { commonQuestions } = await import('./extras/hospital/booking.js');
        for (const phrase of commonQuestions) void warmSinhala(phrase);
      }
      await monitorCalls(client.page, { selectors, speech, greeting, report, ai, emit });
    }
  } catch (e) {
    status = started ? 'Call setup failed, check logs' : 'Browser startup failed, check logs';
    console.error('[STARTUP]', e);
  }
}
