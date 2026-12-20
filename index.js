import {EventEmitter} from 'node:events';
export class WhatsAppVoice extends EventEmitter {
 constructor(options={}) {super();this.options=options;}
 async connect(){const {chromium}=await import('playwright');this.context=await chromium.launchPersistentContext(this.options.profile||'./profile',{headless:true,viewport:{width:1280,height:1000},channel:'chromium',args:['--use-fake-ui-for-media-stream','--disable-dev-shm-usage','--disable-gpu','--renderer-process-limit=2','--disable-extensions','--disable-background-networking']});console.log('[BOOT] Chromium launched');this.page=this.context.pages()[0]||await this.context.newPage();await this.context.grantPermissions(['microphone'],{origin:'https://web.whatsapp.com'});this.page.on('pageerror',e=>console.log('[PAGE ERROR]',e.message));this.page.on('requestfailed',r=>console.log('[NETWORK]',new URL(r.url()).hostname,r.failure()?.errorText));console.log('[BOOT] Opening WhatsApp Web');const response=await this.page.goto('https://web.whatsapp.com',{waitUntil:'domcontentloaded',timeout:90000});console.log('[BOOT] Page loaded',response?.status(),new URL(this.page.url()).hostname);}
 async inspect(){return this.page.evaluate(()=>({title:document.title,buttons:[...document.querySelectorAll('button,[role=button]')].map(e=>({text:e.innerText,aria:e.getAttribute('aria-label'),title:e.getAttribute('title')})),media:[...document.querySelectorAll('audio,video')].map(e=>({kind:e.tagName,playing:!e.paused,hasStream:!!e.srcObject}))}));}
 async close(){await this.context?.close();}
}
export default WhatsAppVoice;
