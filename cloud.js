import http from 'node:http';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {existsSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
const exec=promisify(execFile);
import {timingSafeEqual} from 'node:crypto';
import WhatsAppVoice from './index.js';
const client=new WhatsAppVoice();let status='waiting for configuration',started=false,qrCache=null,qrAt=0,qrPending=null;
const password=process.env.QR_PASSWORD;
function auth(req){const a=Buffer.from(req.headers.authorization||'');const b=Buffer.from('Basic '+Buffer.from('admin:'+password).toString('base64'));return !!password&&a.length===b.length&&timingSafeEqual(a,b);}
http.createServer(async(req,res)=>{
res.setHeader('Cache-Control','no-store');
if(req.url==='/healthz'){res.end('ok');return;}
if(!password){res.statusCode=503;res.end('Set QR_PASSWORD in Render environment first');return;}
if(!auth(req)){res.writeHead(401,{'WWW-Authenticate':'Basic realm="WhResponse"'});res.end();return;}
try{
if(req.url==='/qr.png'){const qr=client.page?.locator('canvas').first();if(!qr||!await qr.isVisible()){res.statusCode=404;res.end('QR unavailable');return;}if(!qrCache||Date.now()-qrAt>4000){if(!qrPending)qrPending=qr.screenshot({timeout:5000}).then(b=>{qrCache=b;qrAt=Date.now();}).finally(()=>{qrPending=null;});await qrPending;}res.setHeader('Content-Type','image/png');res.end(qrCache);return;}
if(req.url==='/inspect'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await client.inspect()));return;}
res.setHeader('Content-Type','text/html');res.end('<h1>WhResponse capability probe</h1><p>'+status+'</p><p>Scan QR if visible. After linking, make a test call and open <a href="/inspect">inspect</a>.</p><img src="/qr.png" alt="QR unavailable"><script>setInterval(()=>{document.querySelector("img").src="/qr.png"},10000)</script>');
}catch{res.statusCode=503;res.end('Browser not ready');}
}).listen(Number(process.env.PORT||10000),'0.0.0.0',()=>{console.log('[HTTP] Listening on '+(process.env.PORT||10000));void startBrowser();});
async function startBrowser(){
if(!password){console.log('[PROBE] Set QR_PASSWORD to enable browser');return;}
try{
status='Starting audio';console.log('[AUDIO] Starting');
const audio=await exec('bash',['setup-audio.sh','true'],{timeout:20000});console.log('[AUDIO]',audio.stdout,audio.stderr);
process.env.PULSE_SINK='wa_out';process.env.PULSE_SOURCE='wa_mic.monitor';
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
}catch(e){status='Browser startup failed; check logs';console.error('[STARTUP]',e);}
}
