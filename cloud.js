import {schedule} from './clinic.js';
import {clinicRequest} from './clinic-http.js';
import {openAIConfig} from './assistant.js';
import {liveFeed,livePanel} from './live.js';
import {speechSettings,aiSettings,geminiSettings} from './speech-settings.js';
import {greetingOptions,synthesizeGreeting} from './greeting.js';
import {monitorCalls} from "./calls.js";
import http from 'node:http';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {existsSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
const exec=promisify(execFile);
import {timingSafeEqual} from 'node:crypto';
import WhatsAppVoice from './index.js';
const clinic=schedule();
const client=new WhatsAppVoice();let status='waiting for configuration',started=false,qrCache=null,qrAt=0,qrPending=null;
const password=process.env.QR_PASSWORD;
// Keep credentials out of the browser, display and audio child processes.
const ai=process.env.ENABLE_AI==='1'
  ? openAIConfig(process.env.LOAD_SAVED_AI==='1' ? await aiSettings().load() : process.env)
  : undefined;
if(ai && process.env.HOSPITAL==='1') ai.clinic=clinic;
delete process.env.AZURE_OPENAI_API_KEY;
if (ai && process.env.USE_GEMINI==='1') {
  ai.geminiKey=process.env.GEMINI_API_KEY?.trim() || (await geminiSettings().load()).key;
}
delete process.env.GEMINI_API_KEY;
const speechKey=process.env.AZURE_SPEECH_KEY?.trim();
delete process.env.AZURE_SPEECH_KEY;
delete process.env.QR_PASSWORD;
function auth(req){const a=Buffer.from(req.headers.authorization||'');const b=Buffer.from('Basic '+Buffer.from('admin:'+password).toString('base64'));return !!password&&a.length===b.length&&timingSafeEqual(a,b);}
const server=http.createServer(async(req,res)=>{
res.setHeader('Cache-Control','no-store');
if(req.url==='/healthz'){res.end('ok');return;}
if(!password){res.statusCode=503;res.end('Set QR_PASSWORD in Render environment first');return;}
if(!auth(req)){res.writeHead(401,{'WWW-Authenticate':'Basic realm="WhResponse"'});res.end();return;}
try{
if(['/hospital','/api/schedule'].includes(req.url.split('?')[0]))return await clinicRequest(req,res,clinic);
if(req.url==='/status'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({status}));return;}
if(req.url?.split('?')[0]==='/qr.png'){
if(!started||!client.page||client.page.isClosed()){res.statusCode=503;res.end('Browser starting');return;}
if(!qrPending&&Date.now()-qrAt>3000)qrPending=(async()=>{
const data=await client.page.evaluate(()=>{
const canvases=[...document.querySelectorAll('canvas')].filter(c=>{const r=c.getBoundingClientRect();return r.width>=120&&r.height>=120&&Math.abs(r.width-r.height)<10&&c.checkVisibility();});
const canvas=canvases.find(c=>c.closest('[data-ref]'))||canvases.find(c=>c.getAttribute('aria-label')?.toLowerCase().includes('qr'))||canvases[0];
return canvas?canvas.toDataURL('image/png'):null;
});
qrCache=data?Buffer.from(data.split(',')[1],'base64'):null;qrAt=Date.now();
})().finally(()=>{qrPending=null;});
if(qrPending)await qrPending;
if(!qrCache){res.statusCode=404;res.end('QR not visible');return;}
res.setHeader('Content-Type','image/png');res.end(qrCache);return;}
if(req.url==='/inspect'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await client.inspect()));return;}
res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><title>WhResponse</title><body style="font:16px system-ui;text-align:center;padding:24px"><nav style="margin:22px auto 32px"><b>QR &amp; calls</b> <a style="background:#006b59;color:white;border-radius:25px;padding:10px 16px;text-decoration:none;margin-left:10px" href="/hospital" target="_blank" rel="noopener">Doctor channeling ↗</a></nav><h1>WhResponse</h1><p id="status">Connecting…</p><img id="qr" hidden alt="WhatsApp QR" style="width:280px;max-width:100%;image-rendering:pixelated;padding:12px;background:white"><p id="hint">Waiting for QR code…</p><p>WhatsApp → Linked devices → Link a device</p><a href="/inspect">Inspect browser</a>${ai?livePanel:""}<script>
async function refresh(){let next=5000;try{const s=await fetch('/status',{cache:'no-store'});if(!s.ok)throw Error('Server reconnecting');document.getElementById('status').textContent=(await s.json()).status;const r=await fetch('/qr.png?t='+Date.now(),{cache:'no-store'});const img=document.getElementById('qr');if(r.ok){const old=img.src;img.src=URL.createObjectURL(await r.blob());img.hidden=false;if(old.startsWith('blob:'))URL.revokeObjectURL(old);document.getElementById('hint').textContent='Scan the QR code';}else{img.hidden=true;document.getElementById('hint').textContent='Waiting for QR or already linked…';}}catch(e){document.getElementById('qr').hidden=true;document.getElementById('hint').textContent='Reconnecting to server…';}finally{setTimeout(refresh,next);}}refresh();
</script></body></html>`);
}catch{res.statusCode=503;res.end('Browser not ready');}
}).listen(Number(process.env.PORT||10000),ai?.clinic?'127.0.0.1':'0.0.0.0',()=>{console.log('[HTTP] Listening on '+(process.env.PORT||10000));void startBrowser();});
const emit=ai ? liveFeed(server,auth) : undefined;
async function startBrowser(){
if(!password){console.log('[PROBE] Set QR_PASSWORD to enable browser');return;}
try{
status='Starting audio';console.log('[AUDIO] Starting');
const audio=await exec('bash',['setup-audio.sh','true'],{timeout:20000});console.log('[AUDIO]',audio.stdout,audio.stderr);
process.env.PULSE_SINK='wa_out';process.env.PULSE_SOURCE='wa_input';
status='Starting display';console.log('[DISPLAY] Starting Xvfb');
let displayNumber=100;
while(existsSync('/tmp/.X'+displayNumber+'-lock')||existsSync('/tmp/.X11-unix/X'+displayNumber))displayNumber++;
const displayName=':'+displayNumber;
const display=spawn('Xvfb',[displayName,'-screen','0','900x700x16','-nolisten','tcp','-ac'],{stdio:'inherit'});
let displayError;display.on('error',e=>{displayError=e;});display.on('exit',code=>{displayError=new Error('Xvfb exited '+code);console.error('[DISPLAY]',displayError.message);});
for(let i=0;i<100;i++){if(displayError)throw displayError;if(existsSync('/tmp/.X11-unix/X'+displayNumber)){await delay(300);break;}await delay(100);}
if(displayError)throw displayError;
if(!existsSync('/tmp/.X11-unix/X'+displayNumber))throw new Error('Xvfb startup timeout');
process.env.DISPLAY=displayName;
console.log('[DISPLAY] Ready '+displayName);
status='Starting browser';console.log('[PROBE] Launching Chromium');
await client.connect();status='Browser started';started=true;console.log('[PROBE] Browser started');
if(process.env.AUTO_ANSWER==='1'){
  const selectors=process.env.CALL_SELECTORS ? JSON.parse(process.env.CALL_SELECTORS) : undefined;
  const speech=process.env.TRANSCRIBE==='1' ? {
    ...(process.env.SPEECH_SETTINGS_MODE==='load'
      ? await speechSettings().load()
      : {key:speechKey,region:process.env.AZURE_SPEECH_REGION}),
    bilingual:!!ai && process.env.BILINGUAL==='1',
    language:process.env.SPEECH_LANGUAGE||'si-LK'
  } : undefined;
  if(speech&&(!speech.key||!speech.region))throw Error('Azure credentials required for TRANSCRIBE=1');
  const report=message=>{
    if(status===message)return;
    status=message;
    console.log('[CALL]',message);
  };
  let greeting;
  if (process.env.GREET==='1') {
    if (!speech) throw Error('Set TRANSCRIBE=1 with GREET=1');
    report('Preparing spoken greeting');
    if (ai?.clinic && speech.bilingual) {
      const english=await synthesizeGreeting(speech,{voice:'en-US-JennyNeural',text:'Welcome to our hospital appointment service. To continue in English, please speak in English.'});
      const sinhala=await synthesizeGreeting(speech,{voice:'si-LK-ThiliniNeural',text:'සිංහල භාෂාවෙන් සේවාව ලබා ගැනීමට කරුණාකර සිංහලෙන් කතා කරන්න.'});
      greeting=Buffer.concat([english,Buffer.alloc(6400),sinhala]);
    } else greeting=await synthesizeGreeting(speech,greetingOptions(speech.language));
    console.log('[TTS] Greeting ready');
    if (process.env.SPEECH_SETTINGS_MODE==='save') {
      await speechSettings().save(speech);
      console.log('[TTS] Speech key and region saved');
    }
  }
  if (ai) console.log('[AI] Enabled',ai.geminiKey?'Gemini with Azure fallback':'Azure',ai.model,speech?.bilingual?'si-LK + en-US':'');
  await monitorCalls(client.page,{selectors,speech,greeting,report,ai,emit});
}
}catch(e){status=started?'Call setup failed, check logs':'Browser startup failed, check logs';console.error('[STARTUP]',e);}
}
