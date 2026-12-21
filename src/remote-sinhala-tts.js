// Remote Sinhala synthesis; no local model or additional dependencies.
let token;
let blockedUntil = 0;
const cache = new Map();
let cacheBytes = 0;
const CACHE_LIMIT = 4 * 1024 * 1024;
const CACHE_TTL = 5 * 60 * 1000;
export function configureSinhalaTts(value) { token = value?.trim(); cache.clear(); cacheBytes = 0; blockedUntil = 0; }
export function hasSinhalaTts() { return Boolean(token); }
export async function remoteSinhalaTts(text, signal, request = fetch) {
  if (!token) throw Error('Sinhala TTS token not configured');
  const parts = [];
  let remaining = text.trim();
  while (remaining.length) {
    let end = Math.min(remaining.length, 500);
    if (end < remaining.length) {
      const boundary = remaining.lastIndexOf(' ', end);
      if (boundary > 0) end = boundary;
    }
    const chunk = remaining.slice(0, end);
    remaining = remaining.slice(end).trimStart();
    signal?.throwIfAborted();
    const cached = cache.get(chunk);
    if (cached) {
      cache.delete(chunk);
      if (cached.expires > Date.now()) {
        cache.set(chunk, cached);
        parts.push(cached.pcm);
        continue;
      }
      cacheBytes -= cached.pcm.length;
    }
    if (Date.now() < blockedUntil) throw Error('Remote Sinhala TTS rate-limit cooldown');
    const timeout = AbortSignal.timeout(65000);
    const response = await request('https://whresponse-gemini-tts.onrender.com/tts', {
      method: 'POST', redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: chunk }),
    });
    if (!response.ok) {
      if (response.status === 429) {
        const retry = response.headers.get('retry-after');
        const seconds = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry || '') - Date.now();
        blockedUntil = Date.now() + Math.max(1000, Number.isFinite(seconds) ? seconds : 60000);
      }
      await response.body?.cancel();
      throw Error('Remote Sinhala TTS HTTP ' + response.status);
    }
    if (!/^audio\/wav\b/i.test(response.headers.get('content-type') || '')) {
      await response.body?.cancel();
      throw Error('Remote Sinhala TTS invalid content type');
    }
    const reader = response.body.getReader();
    const buffers = [];
    let length = 0;
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        length += value.length;
        if (length > 8 * 1024 * 1024) throw Error('Remote Sinhala TTS audio too large');
        buffers.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => {}); }
    const wav = Buffer.concat(buffers);
    if (wav.length < 46 || wav.toString('ascii',0,4) !== 'RIFF' ||
        wav.toString('ascii',8,16) !== 'WAVEfmt ' ||
        wav.readUInt32LE(16) !== 16 || wav.readUInt16LE(20) !== 1 ||
        wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== 24000 ||
        wav.readUInt16LE(34) !== 16 || wav.toString('ascii',36,40) !== 'data' ||
        wav.readUInt32LE(40) !== wav.length - 44 || (wav.length-44)%2)
      throw Error('Remote Sinhala TTS invalid WAV');
    // Convert 24 kHz PCM to the existing 16 kHz greeting/playback contract.
    const n = (wav.length-44)/2;
    const pcm = Buffer.alloc(Math.floor(n*2/3)*2);
    for(let i=0;i<pcm.length/2;i++){
      const pos=i*1.5, j=Math.floor(pos), f=pos-j;
      const a=wav.readInt16LE(44+j*2), b=wav.readInt16LE(44+Math.min(j+1,n-1)*2);
      pcm.writeInt16LE(Math.round(a+(b-a)*f),i*2);
    }
    signal?.throwIfAborted();
    if (pcm.length <= CACHE_LIMIT) {
      const prior = cache.get(chunk);
      if (prior) { cacheBytes -= prior.pcm.length; cache.delete(chunk); }
      while (cache.size && (cacheBytes + pcm.length > CACHE_LIMIT || cache.size >= 32)) {
        const key = cache.keys().next().value;
        cacheBytes -= cache.get(key).pcm.length;
        cache.delete(key);
      }
      cache.set(chunk, {pcm, expires: Date.now() + CACHE_TTL});
      cacheBytes += pcm.length;
    }
    parts.push(pcm);
  }
  if (!parts.length) throw Error('Empty Sinhala TTS text');
  return Buffer.concat(parts);
}
