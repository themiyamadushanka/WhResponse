import {channelSession} from './channel.js';
import {languageSelector} from './language.js';
import {geminiText,geminiVoice,failover} from './gemini.js';
import {conversation,streamReply} from './assistant.js';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {keepListening} from './lifecycle.js';
import {transcribe} from './audio.js';

export function greetingOptions(language, env=process.env) {
  const sinhala = language === 'si-LK';
  return {
    voice: env.GREETING_VOICE || (sinhala ? 'si-LK-ThiliniNeural' : 'en-US-JennyNeural'),
    text: env.GREETING_TEXT || (sinhala
      ? 'සුබ උදෑසනක්! ඔබට සහාය වන්නේ කෙසේද?'
      : 'Hello! Your words will be transcribed. Please speak now.')
  };
}

// Use the regional REST endpoint for greetings and replies so the VPS
// can report an actionable HTTP status without printing credentials.
export async function synthesizeGreeting({key,region}, {voice,text,signal,rate=0}, request=fetch) {
  if (!/^[a-z0-9]+$/.test(region)) throw Error('Use a region code such as eastasia');
  const locale = voice.match(/^([a-z]{2,3}-[A-Z]{2})-[a-zA-Z0-9:-]+$/)?.[1];
  if (!locale) throw Error('Invalid GREETING_VOICE name');
  const escaped = text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  if (!Number.isInteger(rate) || Math.abs(rate)>30) throw Error('REPLY_RATE must be an integer from -30 to 30');
  const spoken=rate ? `<prosody rate="${rate>0?'+':''}${rate}%">${escaped}</prosody>` : escaped;
  const body = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${locale}"><voice name="${voice}">${spoken}</voice></speak>`;
  const hints = {
    400:'Check the greeting text and voice for this region',
    401:'Check that the Speech key and region belong to the same resource',
    403:'Check resource access, key authentication and network restrictions',
    429:'Speech rate limit or capacity reached. Retry later'
  };
  const timeout=AbortSignal.timeout(20000);
  let response;
  try {
    response = await request(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method:'POST', redirect:'error', signal:signal ? AbortSignal.any([signal,timeout]) : timeout, body,
      headers:{
        'Ocp-Apim-Subscription-Key':key.trim(),
        'Content-Type':'application/ssml+xml',
        'X-Microsoft-OutputFormat':'raw-16khz-16bit-mono-pcm',
        'User-Agent':'WhResponse'
      }
    });
  } catch (error) {
    if (error.name==='TimeoutError') throw Error('Azure greeting timed out');
    throw Error('Cannot reach Azure Speech. Check region, DNS and outbound HTTPS');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(`Azure greeting HTTP ${response.status} (${region}). ${hints[response.status] || 'Check Azure Speech service availability'}`);
  }
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length || audio.length%2 || !/^(audio[/]|application[/]octet-stream)/i.test(response.headers.get('content-type'))) {
    throw Error('Azure returned invalid greeting audio');
  }
  return audio;
}

export function playGreeting(audio,signal) {
  const {pcm,rate}=Buffer.isBuffer(audio)?{pcm:audio,rate:16000}:audio;
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const player = spawn('pacat', ['--playback','--device=wa_mic','--raw',
      '--format=s16le','--rate='+rate,'--channels=1','--latency-msec=80'],
      {signal,stdio:['pipe','ignore','inherit'],timeout:5000+Math.ceil(pcm.length*500/rate)});
    player.once('error',reject);
    player.stdin.on('error',reject);
    player.once('close',code=>code===0 ? resolve() : reject(Error('Greeting playback failed')));
    player.stdin.end(pcm);
  });
}

export async function handleSpeech({speech,greeting,signal,report,
  ai,emit=()=>{},ask,hangup,synthesize=synthesizeGreeting,
  play=playGreeting,recognize=transcribe,settleMs=800,log=console.log}) {
  if (greeting) {
    report('Connected, playing greeting');
    await delay(settleMs,undefined,{signal});
    await play(greeting,signal);
  }
  if (signal.aborted) return;
  report('Connected, listening for speech');
  const selectLanguage=languageSelector(speech?.language);
  let hospitalLanguage;
  const route=failover(log);
  const azureAsk=ask||streamReply;
  let currentReply, playbackEnded=0, partialSince=0;
  const threshold=Number(process.env.STT_MIN_CONFIDENCE ?? 0.35);
  const minDuration=Number(process.env.STT_MIN_DURATION_MS ?? 150);
  const echoTail=Number(process.env.STT_ECHO_TAIL_MS ?? 100);
  function meaningful(text,meta={}) {
    const clean=text.trim().replace(/[^\p{L}\p{M}\p{N} ]/gu,'').trim();
    if(!clean)return false;
    if(Number.isFinite(meta.confidence)&&meta.confidence<threshold)return false;
    if(Number.isFinite(meta.durationMs)&&meta.durationMs>0&&meta.durationMs<minDuration)return false;
    const shortAnswer=/^(yes|no|ok|okay|yeah|yep|nine|ten|two|four|ඔව්|නෑ|නැහැ|හරි|දෙක|හතර|නවය|[0-9]+)$/iu.test(clean);
    if(!shortAnswer&&([...clean].length<3||/^(um+|uh+|hmm+|ah+|ඒ|අ|ආ|ම්)$/iu.test(clean)))return false;
    if(!shortAnswer&&currentReply&&clean.split(/\s+/).length===1&&Number.isFinite(meta.confidence)&&meta.confidence<0.50)return false;
    return true;
  }
  function interrupt(text) {
    if (currentReply && !clinic?.confirming() && text.trim() && process.env.BARGE_IN!=='0') currentReply.abort();
  }
  const clinic=ai?.clinic && channelSession(ai.clinic,ai);
  const submit=ai && conversation({
    config:ai,language:speech.language,signal,log,emit,
    ask:async (config,messages,signal,delta,language)=>{
      if (clinic) return clinic.answer(messages.at(-1).content,language,signal);
      const azure=()=>azureAsk(config,messages,signal,delta);
      if (!ai.geminiKey) return azure();
      return route('text',signal,3000,async attempt=>{
        const answer=await geminiText(ai.geminiKey,messages,attempt);
        attempt.throwIfAborted();
        const sinhala=language==='si-LK';
        if ((sinhala && !/[\u0d80-\u0dff]/.test(answer)) ||
            (!sinhala && !/[A-Za-z]/.test(answer))) throw Error('Language mismatch');
        delta(answer);
        return answer;
      },azure);
    },
    speak:async (text,language)=>{
      const configured=process.env.REPLY_VOICE || process.env.GREETING_VOICE;
      const voice=configured?.startsWith(language+'-') ? configured : greetingOptions(language,{}).voice;
      const rate=Number(process.env.REPLY_RATE ?? (language==='si-LK' ? 4 : 0));
      const turn=new AbortController();
      currentReply=turn;
      partialSince=0;
      const playback=AbortSignal.any([signal,turn.signal]);
      try {
        const azure=()=>synthesize(speech,{voice,text,signal:playback,rate});
        const pcm=ai.geminiKey ? await route('voice',playback,4000,
          attempt=>geminiVoice(ai.geminiKey,text,language,attempt),azure) : await azure();
        playback.throwIfAborted();
        clinic?.playing();
        await play(pcm,playback);
        clinic?.played();
        if(hangup && clinic?.shouldHangup(text) && process.env.AUTO_HANGUP!=='0'){
          await delay(500,undefined,{signal:playback});
          if(clinic.shouldHangup(text)) await hangup();
        }
        return false;
      } catch(error) {
        if (!turn.signal.aborted || signal.aborted) throw error;
        log('[AI] Paused for caller');
        return true;
      } finally {
        clinic?.stopped();
        currentReply=undefined;
        playbackEnded=Date.now();
      }
    }
  });
  await keepListening({
    signal,
    recognize:signal=>recognize({...speech,signal,
      onPartial:ai ? text=>{
        if(signal.aborted)return;
        emit('partial',text);
        if(!currentReply||!meaningful(text)){partialSince=0;return;}
        if(!partialSince)partialSince=Date.now();
        const words=text.trim().split(/\s+/);
        if(words.length>=2 && Date.now()-partialSince>=120)interrupt(text);
      } : undefined,
      onText:(text,detected,meta)=>{
        partialSince=0;
        if (signal.aborted || !meaningful(text,meta)) return;
        if (!currentReply && Date.now()-playbackEnded<echoTail && Number.isFinite(meta?.confidence) && meta.confidence<0.50) return;
        clinic?.received();
        interrupt(text);
        log('[USER]',text);
        emit('user',text);
        if (submit) {
          const language=ai?.clinic && speech.bilingual
            ? (hospitalLanguage ||= selectLanguage(text,detected))
            : speech.bilingual?selectLanguage(text,detected):speech.language;
          if (speech.bilingual) log('[Language]',detected||'unknown','→',language);
          void submit(text,language);
        }
      }
    }),
    onError:error=>console.error('[STT] Retrying',error.message)
  });
}
