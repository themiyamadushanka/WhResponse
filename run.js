import WhatsAppVoice from './index.js';
import qr from 'qrcode-terminal';
import {setTimeout as delay} from 'node:timers/promises';
import {readFile} from 'node:fs/promises';
const selectors=JSON.parse(await readFile('selectors.json','utf8').catch(()=> '{}'));
const client=new WhatsAppVoice();
import {startDebug} from './debug.js';
startDebug(client);
let last='',active=false,misses=0,checks=0;
console.log('[BOOT] Launching browser');
await client.connect();
const phone=(process.env.WHATSAPP_PHONE||'').replace(/\D/g,'');
const pairing=!!phone;
let pairingStage=0,lastCode='',lastAttempt=0;
console.log(pairing?'[LOGIN] Phone pairing enabled':'[LOGIN] Set WHATSAPP_PHONE to enable phone pairing; QR fallback enabled');
async function pair(){
 const page=client.page;
 const link=page.getByText(/link with phone number/i).first();
 if(await link.isVisible() && Date.now()-lastAttempt>10000){lastAttempt=Date.now();await link.evaluate(el=>{const target=el.closest('button,[role=button],a')||el;target.click();});pairingStage=1;console.log('[PAIR] Phone form requested');}
 if(pairingStage===1){
 const input=page.locator('input[type=tel],input[autocomplete=tel],input[aria-label*="phone" i]').first();
 if(await input.isVisible()){
 if(phone.startsWith('94')){
 const sri=page.getByText('Sri Lanka',{exact:true}).first();
 if(!await sri.isVisible()){
 const country=page.getByRole('combobox').first();
 const trigger=await country.isVisible()?country:page.getByText(/^(Iran|United States|India)$/).first();
 if(await trigger.isVisible())await trigger.click({timeout:5000});
 }
 const option=page.getByText('Sri Lanka',{exact:true}).first();
 if(!await option.isVisible()){console.log('[PAIR] Waiting for Sri Lanka country option');return;}
 await option.click({timeout:5000}).catch(()=>{});
 await input.fill(phone.slice(2));
 }else{await input.fill('+'+phone);}

 const next=page.getByRole('button',{name:/^next$/i}).first();
 if(await next.isVisible()){await next.evaluate(el=>el.click());pairingStage=2;console.log('[PAIR] Code requested');}
 }}
 if(pairingStage===2){
 if(await page.getByText(/a valid phone number is required/i).first().isVisible()){pairingStage=1;return;}
 const code=await page.evaluate(()=>{const e=document.querySelector('[data-link-code]');if(e)return e.getAttribute('data-link-code');const t=document.body?.innerText||'';return t.match(/\b[A-Z0-9]{4}[- ]?[A-Z0-9]{4}\b/g)?.find(s=>/\d/.test(s)&&/[A-Z]/.test(s))||null;});
 if(code&&code!==lastCode){lastCode=code;console.log('[PAIR] Code:',code);}
 }
}
const answer=selectors.answer||'button[aria-label="Accept voice call"],button[aria-label="Answer voice call"],button[aria-label="Accept call"],button[aria-label="Answer call"]';
const hangup=selectors.hangup||'button[aria-label="End call"],button[aria-label="Hang up"]';
const visible=async s=>client.page.locator(s).first().isVisible();
try{while(true){
try{
if(client.page.isClosed())throw new Error('Browser closed');
if(pairing && process.env.MANUAL_LOGIN!=='1')await pair();
const token=await client.page.evaluate(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>c.closest('[data-ref]'));return c?.closest('[data-ref]')?.getAttribute('data-ref')||null;});
if(token&&token!==last&&(!pairing||pairingStage===0&&checks>20)){last=token;console.log('[LOGIN] Scan QR using Linked Devices');qr.generate(token,{small:true});}
if(!token){last='';if(++checks%10===0)console.log('[LOGIN] Waiting',await client.page.evaluate(()=>({title:document.title,host:location.hostname,state:document.readyState,canvas:document.querySelectorAll('canvas').length,bodyLength:document.body?.innerText.length||0,scripts:document.scripts.length})));}
if(active){misses=await visible(hangup)?0:misses+1;if(misses>=3){active=false;console.log('[CALL] Ended');}}
else if(await visible(answer)&&(!selectors.incoming||await visible(selectors.incoming))){console.log('[CALL] Incoming');await client.page.locator(answer).first().click({timeout:5000});await client.page.locator(hangup).first().waitFor({state:'visible',timeout:15000});active=true;misses=0;console.log('[CALL] Answered');}
}catch(e){console.error('[PROBE]',e.message);if(client.page.isClosed()||/Target crashed|Target page, context or browser has been closed/.test(e.message))throw e;}
await delay(1500);
}}finally{await client.close();}
