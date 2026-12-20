import {EventEmitter} from 'node:events';
export class WhatsAppVoice extends EventEmitter {
 constructor(options={}) {super();this.options=options;}
 async connect(){const {chromium}=await import('playwright');this.context=await chromium.launchPersistentContext(this.options.profile||'./profile',{headless:false,args:['--use-fake-ui-for-media-stream']});this.page=this.context.pages()[0]||await this.context.newPage();await this.context.grantPermissions(['microphone'],{origin:'https://web.whatsapp.com'});await this.page.goto('https://web.whatsapp.com');}
 async inspect(){return this.page.evaluate(()=>({title:document.title,buttons:[...document.querySelectorAll('button,[role=button]')].map(e=>({text:e.innerText,aria:e.getAttribute('aria-label'),title:e.getAttribute('title')})),media:[...document.querySelectorAll('audio,video')].map(e=>({kind:e.tagName,playing:!e.paused,hasStream:!!e.srcObject}))}));}
 async close(){await this.context?.close();}
}
export default WhatsAppVoice;
