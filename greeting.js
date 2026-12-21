import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {keepListening} from './lifecycle.js';
import {transcribe} from './audio.js';

export function greetingOptions(language, env=process.env) {
  const sinhala = language === 'si-LK';
  return {
    voice: env.GREETING_VOICE || (sinhala ? 'si-LK-ThiliniNeural' : 'en-US-JennyNeural'),
    text: env.GREETING_TEXT || (sinhala
      ? 'ආයුබෝවන්! ඔබ කියන දේ මෙහි පෙළ ලෙස සටහන් වෙනවා. කරුණාකර දැන් කතා කරන්න.'
      : 'Hello! Your words will be transcribed. Please speak now.')
  };
}

// Synthesize once before accepting calls. Keep raw PCM only in memory.
export async function synthesizeGreeting({key,region}, {voice,text}) {
  const sdk = await import('microsoft-cognitiveservices-speech-sdk');
  const config = sdk.SpeechConfig.fromSubscription(key,region);
  config.speechSynthesisVoiceName = voice;
  config.speechSynthesisOutputFormat = sdk.SpeechSynthesisOutputFormat.Raw16Khz16BitMonoPcm;
  const synth = new sdk.SpeechSynthesizer(config,null);
  let timeout;
  try {
    return await new Promise((resolve,reject)=>{
      timeout = setTimeout(()=>reject(Error('Azure greeting timed out')),20000);
      synth.speakTextAsync(text,result=>{
        if (result.reason !== sdk.ResultReason.SynthesizingAudioCompleted || !result.audioData?.byteLength) {
          reject(Error('Azure greeting failed. Check Speech key, region and voice.'));
          return;
        }
        resolve(Buffer.from(result.audioData));
      },()=>reject(Error('Azure greeting request failed')));
    });
  } finally {
    clearTimeout(timeout);
    synth.close();
  }
}

export function playGreeting(pcm,signal) {
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const player = spawn('pacat', ['--playback','--device=wa_mic','--raw',
      '--format=s16le','--rate=16000','--channels=1','--latency-msec=80'],
      {signal,stdio:['pipe','ignore','inherit'],timeout:5000+Math.ceil(pcm.length/32)});
    player.once('error',reject);
    player.stdin.on('error',reject);
    player.once('close',code=>code===0 ? resolve() : reject(Error('Greeting playback failed')));
    player.stdin.end(pcm);
  });
}

export async function handleSpeech({speech,greeting,signal,report,
  play=playGreeting,recognize=transcribe,settleMs=800,log=console.log}) {
  if (greeting) {
    report('Connected, playing greeting');
    await delay(settleMs,undefined,{signal});
    await play(greeting,signal);
  }
  if (signal.aborted) return;
  report('Connected, listening for speech');
  await keepListening({
    signal,
    recognize:signal=>recognize({...speech,signal,onText:text=>{
      if (!signal.aborted) log('[USER]',text);
    }}),
    onError:error=>console.error('[STT] Retrying',error.message)
  });
}
