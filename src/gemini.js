import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
const base = 'https://generativelanguage.googleapis.com/v1beta/models/';
export async function generate(key, model, body, signal, request = fetch) {
  const response = await request(base + encodeURIComponent(model) + ':generateContent', {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('HTTP ' + response.status);
  }
  const candidate = (await response.json()).candidates?.[0];
  if (candidate?.finishReason && candidate.finishReason !== 'STOP')
    throw Error('Incomplete response');
  if (!candidate?.content?.parts?.length) throw Error('Empty response');
  return candidate.content.parts;
}

export async function geminiText(key, messages, signal) {
  const [instruction, ...turns] = messages;
  const parts = await generate(
    key,
    process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    {
      systemInstruction: { parts: [{ text: instruction.content }] },
      contents: turns.map(({ role, content }) => ({
        role: role === 'assistant' ? 'model' : 'user',
        parts: [{ text: content }],
      })),
    },
    signal,
  );
  const text = parts
    .filter((p) => !p.thought)
    .map((p) => p.text || '')
    .join('')
    .trim();
  if (!text) throw Error('Empty text');
  return text;
}

// Gemini can return a WAV container or raw signed 16-bit mono samples.
export function decodeAudio(inline) {
  const audio = Buffer.from(inline?.data || '', 'base64');
  let rate = Number(inline?.mimeType?.match(/rate=(\d+)/i)?.[1] || 24000);
  let pcm;
  if (audio.toString('ascii', 0, 4) === 'RIFF' && audio.toString('ascii', 8, 12) === 'WAVE') {
    let valid = false;
    for (let pos = 12; pos + 8 <= audio.length; ) {
      const tag = audio.toString('ascii', pos, pos + 4);
      const size = audio.readUInt32LE(pos + 4);
      pos += 8;
      if (pos + size > audio.length) throw Error('Truncated WAV');
      if (tag === 'fmt ' && size >= 16) {
        valid =
          audio.readUInt16LE(pos) === 1 &&
          audio.readUInt16LE(pos + 2) === 1 &&
          audio.readUInt16LE(pos + 14) === 16;
        rate = audio.readUInt32LE(pos + 4);
      }
      if (tag === 'data' && valid) {
        pcm = audio.subarray(pos, pos + size);
        break;
      }
      pos += size + (size % 2);
    }
  } else if (/^audio\/(l16|pcm|raw)\b/i.test(inline?.mimeType)) pcm = audio;
  if (!pcm?.length || pcm.length % 2 || ![16000, 24000, 48000].includes(rate))
    throw Error('Unsupported audio');
  return { pcm, rate };
}

async function generateVoice(key, text, language, signal) {
  const style =
    language === 'si-LK'
      ? 'everyday Sri Lankan Sinhala, with a natural local accent'
      : 'natural conversational English';
  const parts = await generate(
    key,
    process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts',
    {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text:
                'Read only the following text in ' +
                style +
                '. Warm, relaxed phone conversation. No extra words.\n' +
                text,
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: process.env.GEMINI_VOICE || 'Kore' },
          },
        },
      },
    },
    signal,
  );
  return decodeAudio(parts.find((p) => p.inlineData)?.inlineData);
}

// Persist successful Sinhala speech across VPS restarts. Cache failures never block calls.
export async function geminiVoice(key, text, language, signal) {
  if (language !== 'si-LK') return generateVoice(key, text, language, signal);
  signal?.throwIfAborted();
  const dir = process.env.TTS_CACHE_DIR || join(homedir(), '.cache', 'whresponse', 'tts');
  const hash = createHash('sha256').update(JSON.stringify([1, language, text, process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts', process.env.GEMINI_VOICE || 'Kore'])).digest('hex');
  const file = join(dir, hash + '.json');
  try {
    const cached = JSON.parse(await readFile(file, 'utf8'));
    const pcm = Buffer.from(cached.pcm, 'base64');
    if (Date.now() - cached.created < 86400000 && pcm.length && !(pcm.length % 2) && [16000,24000,48000].includes(cached.rate)) {
      signal?.throwIfAborted();
      return { pcm, rate: cached.rate };
    }
  } catch {}
  signal?.throwIfAborted();
  const audio = await generateVoice(key, text, language, signal);
  // Only cache explicitly enabled, non-sensitive shared phrases.
  const phrases = (process.env.TTS_CACHE_PHRASES || 'ආයුබෝවන්|හරි, පොඩ්ඩක් ඉන්න.').split('|');
  if (phrases.includes(text)) {
    const temp = file + '.' + randomUUID();
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(temp, JSON.stringify({ created: Date.now(), rate: audio.rate, pcm: audio.pcm.toString('base64') }), { mode: 0o600, flag: 'wx' });
      await rename(temp, file);
    } catch { await unlink(temp).catch(() => {}); }
  }
  return audio;
}

// Keep independent cooldowns so a voice outage does not disable text generation.
export function failover(log = console.log) {
  const retryAt = new Map();
  return async (stage, signal, ms, primary, backup) => {
    signal.throwIfAborted();
    if ((retryAt.get(stage) || 0) > Date.now()) return backup();
    const timeout = AbortSignal.timeout(ms);
    const attempt = AbortSignal.any([signal, timeout]);
    try {
      const value = await primary(attempt);
      attempt.throwIfAborted();
      return value;
    } catch (error) {
      signal.throwIfAborted();
      retryAt.set(stage, Date.now() + 60000);
      // Both languages use the same direct Google voice model and quota.
      if (error.message === 'HTTP 429' && ['voice', 'voice-si'].includes(stage)) {
        retryAt.set('voice', Date.now() + 60000);
        retryAt.set('voice-si', Date.now() + 60000);
      }
      const reason = timeout.aborted
        ? 'timeout'
        : /^HTTP \d+$/.test(error.message)
          ? error.message
          : 'unavailable';
      log('[Fallback]', stage, 'Gemini', reason, 'using Azure for 60s');
      return backup();
    }
  };
}
