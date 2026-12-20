import WhatsAppVoice from './index.js';
import qr from 'qrcode-terminal';
import {setTimeout as delay} from 'node:timers/promises';
import {readFile} from 'node:fs/promises';
const selectors=JSON.parse(await readFile('selectors.json','utf8').catch(()=> '{}'));
const client=new WhatsAppVoice();
let last='',active=false,misses=0,checks=0;
console.log('[BOOT] Launching browser');
await client.connect();
console.log('[LOGIN] Waiting for QR');
const answer=selectors.answer||'button[aria-label="Accept voice call"],button[aria-label="Answer voice call"],button[aria-label="Accept call"],button[aria-label="Answer call"]';
const hangup=selectors.hangup||'button[aria-label="End call"],button[aria-label="Hang up"]';
const visible=async s=>client.page.locator(s).first().isVisible();
try{while(true){
try{
const token=await client.page.evaluate(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>c.closest('[data-ref]'));return c?.closest('[data-ref]')?.getAttribute('data-ref')||null;});
if(token&&token!==last){last=token;console.log('[LOGIN] Scan QR using Linked Devices');qr.generate(token,{small:true});}
if(!token){last='';if(++checks%10===0)console.log('[LOGIN] Waiting',await client.page.evaluate(()=>({title:document.title,host:location.hostname,state:document.readyState,canvas:document.querySelectorAll('canvas').length,bodyLength:document.body?.innerText.length||0,scripts:document.scripts.length})));}
if(active){misses=await visible(hangup)?0:misses+1;if(misses>=3){active=false;console.log('[CALL] Ended');}}
else if(await visible(answer)&&(!selectors.incoming||await visible(selectors.incoming))){console.log('[CALL] Incoming');await client.page.locator(answer).first().click({timeout:5000});await client.page.locator(hangup).first().waitFor({state:'visible',timeout:15000});active=true;misses=0;console.log('[CALL] Answered');}
}catch(e){console.error('[PROBE]',e.message);}
await delay(1500);
}}finally{await client.close();}
