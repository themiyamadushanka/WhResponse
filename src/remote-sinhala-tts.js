import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { voiceCache } from './voice-cache.js';

const url = 'https://whresponse-gemini-tts.onrender.com/tts/stream';
const hash = (data) => createHash('sha256').update(data).digest();
const rate = 24000;
let service;
export function configureSinhalaTts(value) {
  service = value?.trim() ? createSpeechPool(value.trim()) : undefined;
}
export function hasSinhalaTts() {
  return Boolean(service);
}
export function warmSinhala(text) {
  return service?.warm(text);
}
export function remoteSinhalaTts(text, signal, turnStart, privateClip, preferGemini) {
  return service?.speak(text, signal, turnStart, privateClip, preferGemini);
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// Multiple listeners can join the same generation. Detaching one caller never
// interrupts the bounded producer or causes late audio to start a second player.
function recording() {
  const chunks = [];
  let changed = deferred(),
    done = false,
    failure;
  async function* stream() {
    let index = 0;
    while (true) {
      if (index < chunks.length) yield chunks[index++];
      else if (failure) throw failure;
      else if (done) return;
      else await changed.promise;
    }
  }
  return {
    stream,
    chunks,
    append(chunk) {
      chunks.push(chunk);
      changed.resolve();
      changed = deferred();
    },
    finish(error) {
      failure = error;
      done = true;
      changed.resolve();
    },
  };
}

export function createSpeechPool(
  token,
  {
    request = fetch,
    model = process.env.SINHALA_MODEL || 'gemini-3.8-flash-lite-tts',
    wait = Number(process.env.SINHALA_WAIT_MS || 2500),
    dir = join(process.env.TTS_CACHE_DIR || join(homedir(), '.cache', 'whresponse'), 'sinhala-v2'),
  } = {},
) {
  if (!Number.isInteger(wait) || wait < 0 || wait > 5000) throw Error('Invalid SINHALA_WAIT_MS');
  const cache = voiceCache(dir);
  const jobs = new Map(),
    queue = [];
  let running = 0,
    blockedUntil = 0,
    timer;

  async function generate(job) {
    const start = performance.now();
    const response = await request(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(65000),
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'X-TTS-Integrity': 'sha256',
        ...(job.privateClip ? { 'X-TTS-Private': '1' } : {}),
      },
      body: JSON.stringify({ text: job.text, model }),
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get('retry-after')) || 60;
      blockedUntil = Math.max(blockedUntil, Date.now() + Math.max(1, seconds) * 1000);
      await response.body?.cancel();
      if (!job.retry && !job.privateClip) {
        job.retry = true;
        job.active = false;
        queue.unshift(job);
        return;
      }
    }
    if (
      !response.ok ||
      response.headers.get('content-type') !== 'audio/pcm;rate=24000;channels=1;format=s16le' ||
      response.headers.get('x-tts-integrity') !== 'sha256'
    ) {
      await response.body?.cancel();
      throw Error('Invalid Gemini response HTTP ' + response.status);
    }
    const track = job.track;
    let tail = Buffer.alloc(0),
      size = 0;
    for await (const data of response.body) {
      const bytes = Buffer.concat([tail, data]);
      const end = Math.max(0, bytes.length - 32) & ~1;
      tail = bytes.subarray(end);
      if (!end) continue;
      size += end;
      if (size > 4 * 1024 * 1024) throw Error('Oversized audio');
      track.append(bytes.subarray(0, end));
      if (size >= 9600 && !job.playable) {
        job.playable = true;
        console.log('[TTS] Gemini playable-ms', Math.round(performance.now() - start));
        job.ready.resolve({ stream: track.stream, rate });
      }
    }
    const pcm = Buffer.concat(track.chunks);
    if (!size || !hash(pcm).equals(tail)) throw Error('Incomplete audio');
    track.finish();
    job.ready.resolve({ pcm, rate });
    if (!job.privateClip) await cache.put(job.id, pcm);
    job.complete.resolve(pcm);
  }

  function pump() {
    clearTimeout(timer);
    if (!queue.length) return;
    if (Date.now() < blockedUntil) {
      timer = setTimeout(pump, Math.min(2147483647, blockedUntil - Date.now())).unref();
      return;
    }
    while (running < 2 && queue.length) {
      // Reserve a slot for live callers during speculative warmup.
      if (running && !queue[0].active) break;
      const job = queue.shift();
      running++;
      generate(job)
        .catch((error) => {
          console.warn('[TTS] Background speech unavailable', error.name);
          job.track.finish(error);
        })
        .finally(() => {
          running--;
          if (!queue.includes(job)) {
            jobs.delete(job.id);
            job.ready.resolve(null);
            job.complete.resolve(null);
          }
          pump();
        });
    }
  }

  async function lookup(value, active, privateClip = false) {
    const text = value.normalize('NFC').trim().replace(/\s+/gu, ' ');
    if (!text || text.length > 500) return;
    if (privateClip && blockedUntil > Date.now()) return;
    const id = privateClip
      ? Symbol()
      : hash(JSON.stringify([2, model, 'Kore', text])).toString('hex');
    const pcm = privateClip ? null : await cache.get(id);
    if (pcm) return { pcm, rate };
    let job = jobs.get(id);
    if (!job) {
      if (jobs.size >= 100) return;
      job = {
        id,
        text,
        active,
        privateClip,
        ready: deferred(),
        complete: deferred(),
        track: recording(),
      };
      jobs.set(id, job);
      queue.push(job);
    }
    const index = queue.indexOf(job);
    if (active && index >= 0) {
      job.active = true;
      queue.splice(index, 1);
      queue.unshift(job);
    }
    pump();
    return job;
  }
  async function warm(text) {
    const job = await lookup(text, false);
    return job?.pcm || job?.complete.promise;
  }
  async function speak(
    text,
    signal,
    turnStart = performance.now(),
    privateClip = false,
    preferGemini = false,
  ) {
    signal?.throwIfAborted();
    // A slow LLM consumes the same budget. Local clips still win after expiry.
    const job = await lookup(text, true, privateClip);
    signal?.throwIfAborted();
    if (job?.pcm) return job;
    if (!job || Date.now() < blockedUntil) return null;
    const remaining = (preferGemini ? 5000 : wait) - (performance.now() - turnStart);
    if (remaining <= 0) return null;
    const cutoff = deferred();
    const timeout = setTimeout(() => cutoff.resolve(null), remaining);
    const stop = () => cutoff.resolve(null);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const audio = await Promise.race([cutoff.promise, job.ready.promise]);
      signal?.throwIfAborted();
      return audio?.stream ? { stream: audio.stream(), rate } : audio;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', stop);
    }
  }
  return { speak, warm };
}
