import http from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import WhatsAppVoice from './index.js';
const client=new WhatsAppVoice();let status='waiting for configuration',started=false;
const password=process.env.QR_PASSWORD;
function auth(req){const a=Buffer.from(req.headers.authorization||'');const b=Buffer.from('Basic '+Buffer.from('admin:'+password).toString('base64'));return !!password&&a.length===b.length&&timingSafeEqual(a,b);}
http.createServer(async(req,res)=>{
res.setHeader('Cache-Control','no-store');
if(req.url==='/healthz'){res.end('ok');return;}
if(!password){res.statusCode=503;res.end('Set QR_PASSWORD in Render environment first');return;}
if(!auth(req)){res.writeHead(401,{'WWW-Authenticate':'Basic realm="WhResponse"'});res.end();return;}
try{
if(req.url==='/qr.png'){const qr=client.page?.locator('canvas').first();if(!qr||!await qr.isVisible()){res.statusCode=404;res.end('QR unavailable');return;}res.setHeader('Content-Type','image/png');res.end(await qr.screenshot());return;}
if(req.url==='/inspect'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await client.inspect()));return;}
res.setHeader('Content-Type','text/html');res.end('<h1>WhResponse capability probe</h1><p>'+status+'</p><p>Scan QR if visible. After linking, make a test call and open <a href="/inspect">inspect</a>.</p><img src="/qr.png" alt="QR unavailable"><script>setInterval(()=>{document.querySelector("img").src="/qr.png"},5000)</script>');
}catch{res.statusCode=503;res.end('Browser not ready');}
}).listen(Number(process.env.PORT||10000),'0.0.0.0');
if(password){try{await client.connect();status='Browser started';started=true;console.log('[PROBE] Browser started');}catch(e){status='Browser startup failed';console.error(e.message);}}
