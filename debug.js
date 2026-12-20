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
 if(req.method==='POST' && req.url==='/control'){
 if(req.headers.origin!=='https://'+req.headers.host || !req.headers['content-type']?.startsWith('application/json')){res.statusCode=403;res.end();return;}
 try{
 let body='';for await(const chunk of req){body+=chunk;if(body.length>4096)throw Error('Too large');}
 const a=JSON.parse(body);const page=client.page;
 if(a.type==='click'&&Number.isFinite(a.x)&&Number.isFinite(a.y)&&a.x>=0&&a.x<=960&&a.y>=0&&a.y<=720)await page.mouse.click(a.x,a.y);
 else if(a.type==='text'&&typeof a.text==='string')await page.keyboard.insertText(a.text.slice(0,100));
 else if(a.type==='key'&&['Backspace','Enter','Control+a','Escape'].includes(a.key))await page.keyboard.press(a.key);
 else throw Error('Invalid action');
 res.end('ok');
 }catch{res.statusCode=400;res.end('Action failed');}return;
 }
 if(req.method==='POST'&&req.url==='/renew-qr'){
 if(req.headers.origin!=='https://'+req.headers.host){res.statusCode=403;res.end();return;}
 try{
 const page=client.page;
 if(!page||page.isClosed())throw Error('Unavailable');
 const qr=page.locator('[data-ref] canvas, canvas[data-ref]').first();
 const expired=page.getByRole('button',{name:/reload qr|refresh qr|click to reload/i}).first();
 if(await expired.isVisible())await expired.click({timeout:5000});
 else if(await qr.isVisible()){res.end('Current QR is active; WhatsApp rotates it automatically');return;}
 else {res.statusCode=409;res.end('No expired QR control found; browser was not reloaded');return;}
 res.end('Requested QR renewal');
 }catch{res.statusCode=503;res.end('QR renewal unavailable');}return;
 }
 if(req.url?.split('?')[0]==='/qr.png'){
 try{
 const page=client.page;if(!page||page.isClosed())throw Error('Unavailable');
 const canvas=page.locator('[data-ref] canvas, canvas[data-ref]').first();
 if(!await canvas.isVisible())throw Error('QR unavailable');
 const png=await canvas.screenshot({timeout:5000});
 res.setHeader('Content-Type','image/png');res.end(png);
 }catch{res.statusCode=404;res.end('QR unavailable');}return;
 }
 if(req.url?.split('?')[0]==='/screen.png'){
 try{if(!client.page||client.page.isClosed())throw Error('Browser unavailable');
 if(!pending)pending=client.page.screenshot({timeout:5000}).finally(()=>{pending=null;});
 const png=await pending;res.setHeader('Content-Type','image/png');res.end(png);
 }catch{res.statusCode=503;res.end('Browser screenshot unavailable');}return;
 }
 res.setHeader('Content-Type','text/html; charset=utf-8');
 res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:16px system-ui;text-align:center;margin:24px auto;max-width:540px;padding:0 16px}img[hidden]{display:none}img{display:block;margin:20px auto;width:min(85vw,400px);height:auto;image-rendering:pixelated}button{padding:12px 20px;font:inherit}#screen{width:100%;image-rendering:auto}</style><h2>WhResponse</h2><p>Scan using WhatsApp Linked devices.</p><button onclick="refresh()">Refresh image</button> <button onclick="renew()">Renew expired QR</button><p id="status">Loading QR...</p><img id="qr" hidden alt="WhatsApp QR code"><details><summary>Full browser screenshot</summary><button onclick="document.getElementById('screen').src='/screen.png?'+Date.now()">Refresh browser</button><img id="screen" alt="Browser screenshot"></details><script>let busy=false;async function renew(){try{let r=await fetch('/renew-qr',{method:'POST'});alert(await r.text());await refresh()}catch{alert('Renewal unavailable')}}async function refresh(){if(busy)return;busy=true;let q=document.getElementById('qr'),s=document.getElementById('status');try{let r=await fetch('/qr.png?'+Date.now(),{cache:'no-store'});if(!r.ok)throw Error();let old=q.src;q.src=URL.createObjectURL(await r.blob());if(old.startsWith('blob:'))URL.revokeObjectURL(old);q.hidden=false;s.textContent='QR ready';}catch{q.hidden=true;s.textContent='QR unavailable — waiting for WhatsApp';}finally{busy=false}}refresh();setInterval(()=>{if(!document.hidden&&!document.getElementById('qr').hidden)refresh()},15000)</script>`);
 }).listen(Number(process.env.PORT||8080),'0.0.0.0',()=>console.log('[DEBUG] HTTP ready'));
}
