import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const { GEMINI_API_KEY, TTS_BEARER_TOKEN, PORT = '10000',
  GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts' } = process.env;

const keys = [...new Set((process.env.GEMINI_API_KEYS || GEMINI_API_KEY || '').split(/[\s,]+/).map(k => k.trim()).filter(Boolean))];
const cooldowns = keys.map(() => 0);
let cursor = 0;
const cache = new Map();
let cacheBytes = 0;
const maxCache = 32 * 1024 * 1024;
const ttl = 60 * 60 * 1000;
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

function authorized(req) {
  const supplied = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from('Bearer ' + TTS_BEARER_TOKEN);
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

const browserPage = "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>WhResponse TTS</title><style>body{font:16px system-ui,sans-serif;background:#f4f6f8;color:#17212b;margin:0;padding:24px}main{max-width:600px;margin:40px auto;background:white;border:1px solid #ddd;border-radius:16px;padding:24px}label{display:block;margin:18px 0 6px}textarea,input,button,audio{box-sizing:border-box;width:100%;font:inherit}textarea,input{padding:12px;border:1px solid #aaa;border-radius:8px}button{margin:20px 0;padding:12px;background:#146c55;color:white;border:0;border-radius:8px}button:disabled{opacity:.6}#status{overflow-wrap:anywhere}</style><main><h1>WhResponse TTS</h1><p>Generate Sinhala or English speech.</p><form id=\"form\"><label for=\"token\">TTS Bearer token</label><input id=\"token\" type=\"password\" required autocomplete=\"off\"><label for=\"speech\">Text</label><textarea id=\"speech\" rows=\"5\" maxlength=\"500\" required>ආයුබෝවන්, ඔබට කොහොමද?</textarea><button id=\"go\">Generate speech</button></form><p id=\"status\" role=\"status\"></p><audio id=\"audio\" controls hidden></audio></main><script>const form=document.getElementById('form'),token=document.getElementById('token'),speech=document.getElementById('speech'),go=document.getElementById('go'),status=document.getElementById('status'),audio=document.getElementById('audio');let url;form.addEventListener('submit',async e=>{e.preventDefault();go.disabled=true;audio.pause();audio.hidden=true;if(url){URL.revokeObjectURL(url);audio.removeAttribute('src');url=null;}status.textContent='Generating speech…';const start=performance.now();try{const r=await fetch('/tts',{method:'POST',headers:{'Authorization':'Bearer '+token.value.trim(),'Content-Type':'application/json'},body:JSON.stringify({text:speech.value}),cache:'no-store'});if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error('HTTP '+r.status+': '+(d.error||'Request failed')+(r.headers.get('Retry-After')?' — retry after '+r.headers.get('Retry-After')+' seconds':''));}if(!r.headers.get('Content-Type')?.startsWith('audio/wav'))throw new Error('Unexpected audio format');url=URL.createObjectURL(await r.blob());audio.src=url;audio.hidden=false;status.textContent='Ready in '+((performance.now()-start)/1000).toFixed(1)+' seconds. Press play to listen.';audio.play().catch(()=>{});}catch(err){status.textContent=err.message;}finally{go.disabled=false;}});</script></html>";

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (['GET', 'HEAD'].includes(req.method) && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
    return res.end(req.method === 'HEAD' ? undefined : browserPage);
  }
  if (['GET', 'HEAD'].includes(req.method) && req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok\n');
  }
  if (req.method !== 'POST' || req.url !== '/tts') return json(res, 404, 'not_found');
  if (!TTS_BEARER_TOKEN || !keys.length) return json(res, 503, 'tts_not_configured');
  if (!authorized(req)) return json(res, 401, 'unauthorized');
  const chunks = [];
  let size = 0;
  let text;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > 8192) {
        res.setHeader('Connection', 'close');
        return json(res, 413, 'body_too_large');
      }
      chunks.push(chunk);
    }
    ({ text } = JSON.parse(Buffer.concat(chunks)));
    if (typeof text !== 'string' || !text.trim() || text.length > 500)
      return json(res, 400, 'expected_text_1_to_500_characters');
  } catch {
    return json(res, 400, 'invalid_json');
  }
  text = text.trim();
  const cached = cache.get(text);
  if (cached) {
    cache.delete(text);
    if (cached.expires > Date.now()) {
      cache.set(text, cached);
      console.log('[TTS] Cache HIT');
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'X-TTS-Cache': 'HIT', 'Server-Timing': 'cache;dur=0' });
      return res.end(cached.audio);
    }
    cacheBytes -= cached.audio.length;
  }
  const cancel = new AbortController();
  res.once('close', () => cancel.abort());
  const start = performance.now();
  try {
    const first = cursor;
    cursor = (cursor + 1) % keys.length;
    let upstream;
    for (let offset = 0; offset < keys.length; offset++) {
      const index = (first + offset) % keys.length;
      if (cooldowns[index] > Date.now()) continue;
      if (cancel.signal.aborted) return;
      upstream = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(GEMINI_TTS_MODEL) + ':generateContent',
      {
        method: 'POST',
        redirect: 'error',
        headers: { 'x-goog-api-key': keys[index], 'Content-Type': 'application/json' },
        signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(60000)]),
        body: JSON.stringify({
          contents: [{ parts: [{ text: (/[\u0D80-\u0DFF]/u.test(text) ? 'Read the following text aloud in natural Sri Lankan Sinhala, without translating or adding words:\n' : 'Read aloud exactly as written:\n') + text.trim() }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
          },
        }),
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
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((Math.min(...cooldowns) - Date.now()) / 1000))));
      return json(res, 429, 'gemini_rate_limited');
    }
    if (!upstream.ok) {
      console.warn('[TTS] Gemini HTTP', upstream.status, 'model', GEMINI_TTS_MODEL);
      await upstream.body?.cancel();
      return json(res, 502, 'gemini_http_' + upstream.status);
    }
    const result = await upstream.json();
    const audio = result.candidates?.flatMap(c => c.content?.parts || []).find(part => {
      const mime = part.inlineData?.mimeType?.toLowerCase() || '';
      return /^audio\/(l16|pcm)(;|$)/.test(mime) && /rate=24000(?:;|$)/.test(mime.replace(/\s/g, ''));
    })?.inlineData;
    if (!audio?.data) {
      console.warn('[TTS] Missing PCM audio', result.candidates?.map(c => c.finishReason));
      return json(res, 502, 'gemini_audio_missing');
    }
    const pcm = Buffer.from(audio.data, 'base64');
    if (!pcm.length || pcm.length % 2) return json(res, 502, 'gemini_audio_invalid');
    const output = wav(pcm);
    remember(text, output);
    console.log('[TTS] Gemini synthesis ms', Math.round(performance.now() - start));
    res.writeHead(200, {
      'X-TTS-Cache': 'MISS',
      'Content-Type': 'audio/wav',
      'Server-Timing': 'gemini;dur=' + Math.round(performance.now() - start),
    });
    res.end(output);
  } catch (error) {
    if (!cancel.signal.aborted) {
      console.warn('[TTS] Request failed', error.name);
      json(res, error.name === 'TimeoutError' ? 504 : 502, 'gemini_request_failed');
    }
  }
});
server.listen(Number(PORT), '0.0.0.0', () => console.log('[TTS] Ready; configured key slots', keys.length));
