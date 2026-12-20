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
 if(a.type==='click'&&Number.isFinite(a.x)&&Number.isFinite(a.y)&&a.x>=0&&a.x<=1280&&a.y>=0&&a.y<=1000)await page.mouse.click(a.x,a.y);
 else if(a.type==='text'&&typeof a.text==='string')await page.keyboard.insertText(a.text.slice(0,100));
 else if(a.type==='key'&&['Backspace','Enter','Control+a','Escape'].includes(a.key))await page.keyboard.press(a.key);
 else throw Error('Invalid action');
 res.end('ok');
 }catch{res.statusCode=400;res.end('Action failed');}return;
 }
 if(req.url?.split('?')[0]==='/screen.png'){
 try{if(!client.page||client.page.isClosed())throw Error('Browser unavailable');
 if(!pending)pending=client.page.screenshot({timeout:5000}).finally(()=>{pending=null;});
 const png=await pending;res.setHeader('Content-Type','image/png');res.end(png);
 }catch{res.statusCode=503;res.end('Browser screenshot unavailable');}return;
 }
 res.setHeader('Content-Type','text/html; charset=utf-8');
 res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><h2>WhResponse browser control</h2><p>Tap the screenshot to click the browser. Use the text field to type.</p><button onclick="refresh()">Refresh</button><input id="t" placeholder="Type into selected field"><button onclick="send({type:'text',text:document.getElementById('t').value})">Type</button><button onclick="send({type:'key',key:'Control+a'})">Select all</button><button onclick="send({type:'key',key:'Backspace'})">Delete</button><img id="s" style="display:block;width:100%;max-width:1280px" src="/screen.png" onclick="let r=this.getBoundingClientRect();send({type:'click',x:(event.clientX-r.left)*this.naturalWidth/r.width,y:(event.clientY-r.top)*this.naturalHeight/r.height})"><script>function refresh(){document.getElementById('s').src='/screen.png?'+Date.now()}async function send(a){let r=await fetch('/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(a)});if(!r.ok)alert('Action failed');setTimeout(refresh,700)}</script>`);
 }).listen(Number(process.env.PORT||8080),'0.0.0.0',()=>console.log('[DEBUG] HTTP ready'));
}
