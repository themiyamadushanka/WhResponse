import WebSocket from 'ws';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { segment } from './voice-input.js';

// One VPS, one linked account, one project budget. Count reconnects conservatively.
export function budget(dir = join(homedir(), '.local/share/whresponse'), clock = Date.now) {
  const path = join(dir, 'live-budget.json');
  let ledger = { starts: [], tokens: [] };
  try {
    ledger = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  function save() {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(path + '.tmp', JSON.stringify(ledger), { mode: 0o600 });
    renameSync(path + '.tmp', path);
  }
  function update(tokens = 0) {
    const now = clock();
    const day = new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    if (day !== ledger.day) {
      ledger.day = day;
      ledger.count = 0;
    }
    ledger.starts = ledger.starts.filter((t) => now - t < 60000);
    ledger.tokens = ledger.tokens.filter(([t]) => now - t < 60000);
    if (tokens > 0) ledger.tokens.push([now, tokens]);
    const used = ledger.tokens.reduce((s, [, n]) => s + n, 0);
    const ok =
      used < 52000 &&
      (tokens > 0 || (ledger.count < 20 && ledger.starts.length < 4 && !(ledger.retry > now)));
    if (ok && !tokens) {
      ledger.starts.push(now);
      ledger.count++;
    }
    save();
    return ok;
  }
  return {
    update,
    cooldown() {
      ledger.retry = clock() + 60000;
      save();
    },
  };
}

export function prepareLive(token, general = false) {
  const ws = new WebSocket('wss://whresponse-gemini-tts.onrender.com/v1/live' + (general ? '/general' : '') + '?prepare=1', {
    headers: { Authorization: 'Bearer ' + token },
    handshakeTimeout: 12000, maxPayload: 524288, perMessageDeflate: false,
  });
  ws.on('error', (e) => console.warn('[LIVE] prepare-error', e.code || e.name));
  if (general) {
    ws.on('message', (raw, binary) => { if (!binary) { try { if (JSON.parse(raw).event_type === 'ready') ws.preReady = true; } catch {} } });
    ws.once('open', () => ws.send(JSON.stringify({event_type:'activate'})));
  }
  return ws;
}

export function liveSession({
  prepared,
  general = false,
  signal,
  token,
  onSpeech,
  onTurn,
  emit,
  log = console.log,
  quota = budget(),
  start = spawn,
  dial = () =>
    new WebSocket('wss://whresponse-gemini-tts.onrender.com/v1/live' + (general ? '/general' : ''), {
      headers: { Authorization: 'Bearer ' + token },
      handshakeTimeout: 12000,
      maxPayload: 524288,
      perMessageDeflate: false,
    }),
}) {
  if (signal.aborted || !quota.update()) { prepared?.terminate(); return Promise.resolve(); }
  return new Promise((resolve) => {
    const ws = prepared && prepared.readyState < 2 ? prepared : dial();
    const began = Date.now();
    const activate = () => { if (ws === prepared && !general) ws.send(JSON.stringify({event_type:'activate'})); log('[LIVE] WebSocket connected', Date.now()-began); };
    if (ws.readyState === 1) activate(); else ws.once('open', activate);
    const controller = new AbortController();
    const mic = start('parec', [
      '--raw',
      '--rate=16000',
      '--channels=1',
      '--format=s16le',
      '--latency-msec=40',
      '--device=wa_out.monitor',
    ]);
    let pendingAudio, pendingReply;
    let player,
      ready = Boolean(ws.preReady),
      started = false,
      allowed = false,
      turn = 0,
      handled = 0,
      buffer = [],
      size = 0,
      deadline,
      idle,
      lastVoice,
      recoveryAttempted = false;
    const results = new Map();
    const arm = (ms, reason = 'response-timeout') => {
      clearTimeout(deadline);
      deadline = setTimeout(() => {
        if (reason === 'turn-timeout' && ready && !recoveryAttempted && ws.readyState === 1) {
          recoveryAttempted = true;
          log('[LIVE] requesting session recovery');
          ws.send(JSON.stringify({ event_type: 'recover' }));
          arm(10000, 'recovery-timeout');
          return;
        }
        stop(reason);
      }, ms);
    };
    function flush() {
      allowed = false;
      player?.kill();
      player = undefined;
    }
    function stop(reason = 'ended') {
      if (controller.signal.aborted) return;
      log('[LIVE] stop', typeof reason === 'string' ? reason : reason?.code || reason?.name || 'event', 'elapsed-ms', Date.now()-began);
      controller.abort();
      clearTimeout(deadline);
      clearTimeout(idle);
      signal.removeEventListener('abort', stop);
      mic.kill();
      flush();
      ws.terminate();
      resolve(
        signal.aborted
          ? undefined
          : { audio: turn > handled ? pendingAudio : undefined, reply: pendingReply, reason },
      );
    }
    function activity() {
      clearTimeout(idle);
      idle = setTimeout(() => stop('idle-timeout'), 45000);
    }
    signal.addEventListener('abort', stop, { once: true });
    if (ready) { activity(); log('[LIVE] Ready (preconnected)'); } else arm(16000, 'initial-ready-timeout');
    const feed = segment(
      () => {
        turn++;
        pendingAudio = pendingReply = undefined;
        if (ready) clearTimeout(deadline);
        flush();
        started = false;
        activity();
        log('[LIVE] speech-start', turn);
        onSpeech();
      },
      (body) => {
        if (turn > handled) pendingAudio = body;
        log('[LIVE] speech-end', turn, 'bytes', body.length);
        lastVoice = performance.now() - 520;
        if (ready && turn > handled) arm(12000, 'turn-timeout');
      },
      { speaking: () => Boolean(player) },
    );
    mic.on('error', stop).on('close', stop);
    mic.stdout.on('error', stop).on('data', (data) => {
      if (controller.signal.aborted) return;
      feed(data);
      if (!ready) {
        if ((size += data.length) > 640000) return stop();
        buffer.push(data);
      } else if (ws.readyState === 1 && ws.bufferedAmount < 64000) ws.send(data);
      else stop();
    });
    ws.on('error', stop);
    ws.on('close', (code) => {
      log('[LIVE] websocket-close', code);
      if (code === 1013)
        try {
          quota.cooldown();
        } catch {}
      stop('websocket-close-' + code);
    });
    const send = (obj) => {
      if (ws.readyState === 1) ws.send(JSON.stringify(obj));
    };
    ws.on('message', async (raw, binary) => {
      if (controller.signal.aborted) return;
      try {
        if (binary) {
          if (!allowed && !general) return;
          activity();
          if (!started) {
            started = true;
            pendingReply = undefined;
            clearTimeout(deadline);
            if (lastVoice)
              log('[LIVE] voice-end-to-player-ms', Math.round(performance.now() - lastVoice));
          }
          if (!player) {
            const child = (player = start('pacat', [
              '--playback',
              '--raw',
              '--rate=24000',
              '--channels=1',
              '--format=s16le',
              '--latency-msec=120',
              '--device=wa_mic',
            ]));
            const failed = () => {
              if (child === player) stop();
            };
            child.on('error', failed).on('close', failed);
            child.stdin.on('error', failed);
          }
          if (player.stdin.writableLength + raw.length > 768000) return stop();
          player.stdin.write(raw);
          return;
        }
        const e = JSON.parse(raw);
        switch (e.event_type) {
          case 'ready':
            clearTimeout(deadline);
            ready = true;
            activity();
            for (const chunk of buffer) ws.send(chunk);
            buffer = [];
            size = 0;
            if (turn > handled) arm(12000, 'turn-timeout');
            log('[LIVE] Ready');
            break;
          case 'resume_needed':
            ready = false;
            flush();
            arm(10000, 'resume-timeout');
            if (!quota.update()) return stop();
            send({ event_type: 'resume' });
            break;
          case 'usage_update': {
            const n = Number(e.usage?.total_tokens ?? e.usage?.total_token_count ?? e.total_tokens);
            if (n > 0 && !quota.update(n)) stop();
            break;
          }
          case 'output.interrupted':
            flush();
            started = false;
            break;
          case 'output.transcript.delta':
            if (e.source === 'user' && e.text) emit('partial', e.text);
            break;
          case 'function_call': {
            if (e.name !== 'clinic_turn' || !e.call_id) return stop();
            if (results.has(e.call_id)) {
              send(results.get(e.call_id));
              return;
            }
            const id = turn;
            const response = {
              event_type: 'function_result',
              call_id: e.call_id,
              name: e.name,
              result: { localPlayback: true },
            };
            results.set(e.call_id, response);
            if (results.size > 64) results.delete(results.keys().next().value);
            if (id <= handled) {
              send(response);
              return;
            }
            clearTimeout(deadline);
            const args = typeof e.arguments === 'string' ? JSON.parse(e.arguments) : e.arguments;
            if (!args?.text?.trim() || !['en-US', 'si-LK'].includes(args.language)) return stop();
            log('[LIVE] tool-start', id);
            handled = id;
            pendingAudio = undefined;
            const toolBegan = Date.now();
            const result = await onTurn(args, controller.signal);
            log('[LIVE] tool-result-ms', Date.now() - toolBegan);
            if (controller.signal.aborted) return;
            if (id === turn) {
              response.result = result;
              started = false;
              allowed = !result.localPlayback;
              if (allowed) {
                pendingReply = result.reply;
                arm(10000, 'audio-timeout');
              }
            }
            send(response);
            break;
          }
        }
      } catch (error) {
        stop('message-' + error.name);
      }
    });
  });
}
