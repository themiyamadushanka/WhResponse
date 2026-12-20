import http from 'node:http';
import {timingSafeEqual} from 'node:crypto';
export function startDebug(client){
 const password=process.env.DEBUG_PASSWORD;
 const expected=Buffer.from('Basic '+Buffer.from('admin:'+password).toString('base64'));
 let pending=null;
 http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 if(req.url==='/healthz'){res.end('ok');return;}
 if(!password){res.statusCode=503;res.end('Set DEBUG_PASSWORD in Railway Variables');return;}
 const got=Buffer.from(req.headers.authorization||'');
 if(got.length!==expected.length||!timingSafeEqual(got,expected)){res.writeHead(401,{'WWW-Authenticate':'Basic realm="WhResponse"'});res.end();return;}
 if(req.url?.split('?')[0]==='/screen.png'){
 try{if(!client.page||client.page.isClosed())throw Error('Browser unavailable');
 if(!pending)pending=client.page.screenshot({timeout:5000}).finally(()=>{pending=null;});
 const png=await pending;res.setHeader('Content-Type','image/png');res.end(png);
 }catch{res.statusCode=503;res.end('Browser screenshot unavailable');}return;
 }
 res.setHeader('Content-Type','text/html; charset=utf-8');
 res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><h2>WhResponse browser view</h2><p>Private screenshot. Refresh to see the latest screen.</p><button onclick="document.querySelector(\'img\').src=\'/screen.png?\'+Date.now()">Refresh</button><img style="display:block;width:100%;max-width:1280px" src="/screen.png">');
 }).listen(Number(process.env.PORT||8080),'0.0.0.0',()=>console.log('[DEBUG] HTTP ready'));
}
