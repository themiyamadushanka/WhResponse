import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const { GEMINI_API_KEY, TTS_BEARER_TOKEN, PORT = '10000',
  GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts' } = process.env;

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

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (['GET', 'HEAD'].includes(req.method) && req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok\n');
  }
  if (req.method !== 'POST' || req.url !== '/tts') return json(res, 404, 'not_found');
  if (!TTS_BEARER_TOKEN || !GEMINI_API_KEY) return json(res, 503, 'tts_not_configured');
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
  const cancel = new AbortController();
  res.once('close', () => cancel.abort());
  const start = performance.now();
  try {
    const upstream = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(GEMINI_TTS_MODEL) + ':generateContent',
      {
        method: 'POST',
        redirect: 'error',
        headers: { 'x-goog-api-key': GEMINI_API_KEY, 'Content-Type': 'application/json' },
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
      if (retryAfter) res.setHeader('Retry-After', retryAfter);
      else if (typeof delay === 'string' && /^\d+(?:\.\d+)?s$/.test(delay))
        res.setHeader('Retry-After', String(Math.ceil(parseFloat(delay))));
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
    res.writeHead(200, {
      'Content-Type': 'audio/wav',
      'Server-Timing': 'gemini;dur=' + Math.round(performance.now() - start),
    });
    res.end(wav(pcm));
  } catch (error) {
    if (!cancel.signal.aborted) {
      console.warn('[TTS] Request failed', error.name);
      json(res, error.name === 'TimeoutError' ? 504 : 502, 'gemini_request_failed');
    }
  }
});
server.listen(Number(PORT), '0.0.0.0');
