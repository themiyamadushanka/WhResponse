import { gateway } from './live.js';
import { interpreter } from './intent.js';
import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';

const { GEMINI_API_KEY, TTS_BEARER_TOKEN, PORT = '10000' } = process.env;

const keys = [...new Set((process.env.GEMINI_API_KEYS || GEMINI_API_KEY || '').split(/[\s,]+/).map(k => k.trim()).filter(Boolean))];
const intent = interpreter(keys);
const transcribe = interpreter(keys, true);
const cooldowns = keys.map(() => 0);
let cursor = 0;
const cache = new Map();
let cacheBytes = 0;
const maxCache = 32 * 1024 * 1024;
const ttl = 24 * 60 * 60 * 1000;
function remember(key, audio) {
  if (audio.length > maxCache) return;
  if (cache.has(key)) { cacheBytes -= cache.get(key).audio.length; cache.delete(key); }
  while (cache.size && (cacheBytes + audio.length > maxCache || cache.size >= 256)) {
    const oldest = cache.keys().next().value;
    cacheBytes -= cache.get(oldest).audio.length;
    cache.delete(oldest);
  }
  cache.set(key, { audio, expires: Date.now() + ttl });
  cacheBytes += audio.length;
}
function json(res, status, error) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error }));
}

function authorized(req, token = TTS_BEARER_TOKEN) {
  if (!token) return false;
  const supplied = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from('Bearer ' + token);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function wav(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(pcm.length + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

import {readFileSync} from 'node:fs';
import {browserSession,createChat} from './chat.js';
const worklet=readFileSync(new URL('./mic.js',import.meta.url));
const browserPage=readFileSync(new URL('./index.html',import.meta.url),'utf8').replace('/*TAILWIND*/',()=>readFileSync(new URL('./app.css',import.meta.url),'utf8'));
const chat=createChat(keys);
import { models, speechBody, readSpeech } from './stream.js';
const active = new Map();
// Optional digest lets clients detect a truncated stream even behind HTTP proxies.
function finish(client, audio) {
  client.end(client.digest ? createHash('sha256').update(audio).digest() : undefined);
}
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if(req.method==='GET'&&req.url==='/mic.js'){
    res.writeHead(200,{'Content-Type':'application/javascript','X-Content-Type-Options':'nosniff'});
    return res.end(worklet);
  }
  if (['GET', 'HEAD'].includes(req.method) && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; worker-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
    return res.end(req.method === 'HEAD' ? undefined : browserPage);
  }
  if (['GET', 'HEAD'].includes(req.method) && req.url === '/healthz') {
    res.setHeader('X-WhResponse-Version','1.2.0');
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok\n');
  }
  // A dedicated server-to-server credential. No access to the studio, TTS or clinic.
  if (req.method === 'POST' && req.url === '/ycloud/chat') {
    const desk = process.env.DESK_BRIDGE_TOKEN;
    if (!bridgeAuthorized(req) && !(desk && authorized(req, desk))) return json(res, 401, 'unauthorized');
    if (!keys.length) return json(res, 503, 'unavailable');
    return chat(req, res, json, true);
  }
  const stream = req.url === '/tts/stream';
  if (req.method !== 'POST' || (!stream && !['/chat','/session','/intent','/tts','/transcribe'].includes(req.url))) return json(res, 404, 'not_found');
  if (!TTS_BEARER_TOKEN || !keys.length) return json(res, 503, 'tts_not_configured');
  if (req.url === '/session') {
    if(req.headers['x-whresponse']!=='1')return json(res,403,'forbidden');
    return browserSession(req,res,authorized,json);
  }
  const browser = req.url==='/chat' && browserSession(req,res,authorized,json);
  if (!browser && !authorized(req)) return json(res, 401, 'unauthorized');
  if(req.url==='/transcribe') return transcribe(req,res,json);
  if(req.url==='/chat') return chat(req,res,json);
  if (req.url === '/intent') return intent(req,res,json);
  const chunks = [];
  let size = 0;
  let text, model;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > 8192) {
        res.setHeader('Connection', 'close');
        return json(res, 413, 'body_too_large');
      }
      chunks.push(chunk);
    }
    ({ text, model = models[0] } = JSON.parse(Buffer.concat(chunks)));
    if (typeof text !== 'string' || !text.trim() || text.length > 500)
      return json(res, 400, 'expected_text_1_to_500_characters');
  } catch {
    return json(res, 400, 'invalid_json');
  }
  text = text.trim();
  if (!models.includes(model)) return json(res, 400, 'unsupported_model');
  const privateClip = req.headers['x-tts-private'] === '1';
  const id = privateClip ? Symbol() : JSON.stringify([stream, model, text]);
  const type = stream ? 'audio/pcm;rate=24000;channels=1;format=s16le' : 'audio/wav';
  if (stream && req.headers['x-tts-integrity'] === 'sha256') {
    res.digest = true;
    res.setHeader('X-TTS-Integrity', 'sha256');
  }
  const cached = cache.get(id);
  if (cached) {
    cache.delete(id);
    if (cached.expires > Date.now()) {
      cache.set(id, cached);
      res.writeHead(200, { 'Content-Type': type, 'X-TTS-Cache': 'HIT' });
      res.write(cached.audio);
      return finish(res, cached.audio);
    }
    cacheBytes -= cached.audio.length;
  }
  const existing = active.get(id);
  if ((!existing && active.size >= 8) || existing?.clients.size >= 8)
    return json(res, 503, 'busy');
  const job = existing || { clients: new Set(), chunks: [], cancel: new AbortController() };
  const { clients, chunks: audioChunks, cancel } = job;
  res.setHeader('Content-Type', type);
  res.setHeader('X-TTS-Cache', existing ? 'JOIN' : 'MISS');
  clients.add(res);
  res.once('close', () => {
    clients.delete(res);
    if (!clients.size && active.get(id) === job) cancel.abort();
  });
  if (existing) {
    for (const chunk of audioChunks) res.write(chunk);
    return;
  }
  active.set(id, job);
  const start = performance.now();
  function fail(status, code, retry) {
    for (const client of clients) {
      if (client.headersSent) client.destroy();
      else {
        if (retry) client.setHeader('Retry-After', retry);
        json(client, status, code);
      }
    }
  }
  function publish(chunk) {
    if (!audioChunks.length) console.log('[TTS]', model, 'first-ms', Math.round(performance.now()-start));
    audioChunks.push(chunk);
    for (const client of clients) client.write(chunk);
  }
  try {
    const first = cursor;
    cursor = (cursor + 1) % keys.length;
    let upstream;
    for (let offset = 0; offset < keys.length; offset++) {
      const index = (first + offset) % keys.length;
      if (cooldowns[index] > Date.now()) continue;
      if (cancel.signal.aborted) return;
      upstream = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/interactions',
      {
        method: 'POST',
        redirect: 'error',
        headers: { 'x-goog-api-key': keys[index], 'Content-Type': 'application/json' },
        signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(60000)]),
        body: speechBody(model, text),
      },
    );
    if (upstream.status === 429) {
      const retryAfter = upstream.headers.get('retry-after');
      const details = await upstream.json().catch(() => null);
      const delay = details?.error?.details?.find(detail =>
        detail['@type'] === 'type.googleapis.com/google.rpc.RetryInfo')?.retryDelay;
      const retry = retryAfter || (typeof delay === 'string' && /^\d+(?:\.\d+)?s$/.test(delay) ? String(Math.ceil(parseFloat(delay))) : '');
      const ms = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      cooldowns[index] = Math.max(cooldowns[index], Date.now() + Math.max(1000, Number.isFinite(ms) ? ms : 60000));
      console.warn('[TTS] Key slot', index + 1, 'rate limited');
      upstream = undefined;
      continue;
    }
    console.log('[TTS] Key slot', index + 1, 'HTTP', upstream.status);
    break;
    }
    if (!upstream) {
      return fail(429, 'gemini_rate_limited', String(Math.max(1, Math.ceil((Math.min(...cooldowns) - Date.now()) / 1000))));
    }
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return fail(502, 'gemini_http_' + upstream.status);
    }
    if (stream) {
      await readSpeech(upstream.body, publish);
    } else {
      const frames = [];
      await readSpeech(upstream.body, frame => frames.push(frame));
      publish(wav(Buffer.concat(frames)));
    }
    const output = Buffer.concat(audioChunks);
    if (!privateClip) remember(id, output);
    console.log('[TTS] Gemini synthesis ms', Math.round(performance.now() - start));
    for (const client of clients) finish(client, output);
  } catch (error) {
    console.warn('[TTS] Request failed', error.name);
    fail(error.name === 'TimeoutError' ? 504 : 502, 'gemini_request_failed');
  } finally {
    active.delete(id);
  }
});
function bridgeAuthorized(req) {
  return Boolean(process.env.YCLOUD_BRIDGE_TOKEN) && authorized(req, process.env.YCLOUD_BRIDGE_TOKEN);
}
gateway(server, req => req.url === '/ycloud/live' ? bridgeAuthorized(req) : authorized(req), keys[0]);
server.listen(Number(PORT), '0.0.0.0', () => console.log('[TTS] Ready; configured key slots', keys.length));
