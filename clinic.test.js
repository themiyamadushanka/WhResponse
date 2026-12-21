import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {schedule} from './clinic.js';
import {channelSession} from './channel.js';
import {clinicRequest} from './clinic-http.js';

const clock=()=>new Date('2026-12-31T19:00Z');
const date='2027-01-02';
const request={doctor:'maya',date,time:'09:00',name:'Nimal'};
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'clinic-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return {dir,store:schedule(dir,clock)};
}
const signal=new AbortController().signal;
test('Colombo rollover, sample, past, conflict and restart',t=>{
  const {store,dir}=fixture(t);
  assert.equal(store.dates()[0],'2027-01-01');
  assert.equal(store.reserve({...request,time:'10:00'}),null);
  assert.equal(store.reserve({...request,date:'2026-12-31'}),null);
  assert.equal(store.reserve({...request,doctor:'../test'}),null);
  assert.equal(store.reserve({...request,name:'<script>'}),null);
  assert.ok(store.reserve(request));
  const other=schedule(dir,clock);
  assert.equal(other.reserve(request),null);
  assert.equal(other.slot('maya',date,'09:00').booking.name,'Nimal');
  assert.ok(other.slot('kamal',date,'09:00').free);
  assert.equal(schedule(dir,()=>new Date('2027-01-02T06:00Z')).reserve({...request,time:'11:00'}),null);
});
test('caller asks date by date, selects time, hears readback and confirms once',async t=>{
  const {store}=fixture(t);
  const fields=[{doctor:'maya',date:'2027-01-01',time:'10:00'},{intent:'next'},{time:'09:00'},{name:'Nimal'}];
  const call=channelSession(store,{},()=>fields.shift());
  const ask=(text,lang='en-US')=>{call.received();return call.answer(text,lang,signal);};
  assert.match(await ask('Maya today at ten'),/unavailable/);
  assert.match(await ask('next day'),/January 2.*9 AM/);
  assert.match(await ask('9 AM'),/first name/);
  assert.match(await ask('Nimal'),/January 2.*9 AM.*Nimal.*Shall/);
  assert.match(await ask('Yes'),/Shall/);
  assert.ok(store.slot('maya',date,'09:00').free);
  call.played();
  assert.match(await ask('ඔව්.','si-LK'),/සාර්ථකව වෙන් කර ඇත/);
  assert.match(await ask('Yes'),/confirmed/);
  assert.equal(store.slot('maya',date,'09:00').booking.source,'Call');
});
test('refusal and simultaneous desk booking prevent phone confirmation',async t=>{
  const {store}=fixture(t);
  const call=channelSession(store,{},()=>request);
  const ask=text=>call.answer(text,'en-US',signal);
  await ask('Book Maya tomorrow 9 for Nimal');call.played();
  assert.match(await ask('No'),/nothing was booked/);
  assert.ok(store.slot('maya',date,'09:00').free);
  await ask('Book Maya tomorrow 9 for Nimal');call.played();
  store.reserve({...request,name:'Other'},'Desk');
  assert.match(await ask('Yes'),/no longer available/);
  assert.equal(store.slot('maya',date,'09:00').booking.name,'Other');
});
test('dashboard shows desk and phone reservations for chosen date',{skip:!process.env.TEST_CHROMIUM},async t=>{
  const {chromium}=await import('playwright');
  const {store}=fixture(t);
  const server=createServer((req,res)=>clinicRequest(req,res,store));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const browser=await chromium.launch({executablePath:process.env.TEST_CHROMIUM});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:790}});
  page.setDefaultTimeout(4000);
  await page.goto('http://127.0.0.1:'+server.address().port+'/hospital');
  await page.getByText('Tomorrow',{exact:true}).click();
  await page.getByText(/January 2|2 Jan ·/).first().waitFor();
  await page.locator('.slot').first().click();
  await page.locator('#patient').fill('Test');
  await page.getByText('Confirm booking').click();
  await page.getByText(/Test · Desk/).waitFor();
  assert.ok(store.reserve({...request,time:'11:00'}));
  await page.evaluate(()=>load());
  await page.getByText(/Nimal · Call/).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
});

test('phone audio handler reads back a simulated Azure extraction and commits on spoken yes',{timeout:4000},async t=>{
  const {handleSpeech}=await import('./greeting.js');
  const {store}=fixture(t);
  const c=new AbortController();
  const replies=[];
  let say;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const requestBody=JSON.parse(opts.body);
    assert.match(requestBody.messages[0].content,/Colombo/);
    const event={choices:[{finish_reason:'stop',delta:{content:JSON.stringify({...request,name:'නිමල්'})}}]};
    return new Response('data: '+JSON.stringify(event)+'\n\ndata: [DONE]\n');
  });
  await handleSpeech({ai:{clinic:store,model:'demo'},speech:{language:'si-LK',bilingual:true},
    signal:c.signal,log:()=>{},report:()=>{},
    recognize:async({onText})=>{
      say=onText;
      const done=once(c.signal,'abort');
      say('හෙට උදේ නවයට ඩොක්ටර් මායා නිමල් නමට චැනල් කරන්න','si-LK');
      await done;
    },
    synthesize:async(_,{text})=>text,
    play:async text=>{
      replies.push(text);
      if(replies.length===1)setImmediate(()=>say('ඔව්','si-LK'));
      else c.abort();
    }
  });
  assert.match(replies[0],/මායා.*ජනවාරි.*උදේ නවය.*නිමල්.*තහවුරු කරනවාද/);
  assert.match(replies[1],/සාර්ථකව වෙන් කර ඇත/);
  assert.equal(store.slot('maya',date,'09:00').booking.name,'නිමල්');
});

test('Yeah, book it during the spoken question saves the corrected name without another extraction',{timeout:3000},async t=>{
  const {handleSpeech}=await import('./greeting.js');
  const {dir}=fixture(t);
  const store=schedule(dir,()=>new Date('2026-12-21T05:00Z'));
  const turns=[
    ['Doctor Kamal tomorrow',{doctor:'kamal',date:'2026-12-22'}],
    ['I just want 25th December.',{date:'2026-12-25'}],
    ['Can I reserve 3:00 PM?',{time:'15:00'}],
    ['Umm, my name is David.',{name:'David'}],
    ['Damian.',{name:'Damian'}]
  ];
  const c=new AbortController(),replies=[];
  let handlers;
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    const [text,fields]=turns.shift();
    assert.equal(JSON.parse(opts.body).messages.at(-1).content,text);
    const event={choices:[{finish_reason:'stop',delta:{content:JSON.stringify(fields)}}]};
    return new Response('data: '+JSON.stringify(event)+'\n\ndata: [DONE]\n');
  });
  await handleSpeech({ai:{clinic:store,model:'demo'},speech:{language:'en-US'},signal:c.signal,
    report:()=>{},log:()=>{},
    recognize:async input=>{
      handlers=input;
      const done=once(c.signal,'abort');
      input.onText(turns[0][0]);
      await done;
    },
    synthesize:async(_,{text})=>text,
    play:async(text,signal)=>{
      replies.push(text);
      if(turns.length) setImmediate(()=>handlers.onText(turns[0][0]));
      else if(replies.length===5){
        handlers.onPartial('Yeah');
        handlers.onText('Yeah, book it.');
        assert.equal(signal.aborted,false);
        assert.equal(store.slot('kamal','2026-12-25','15:00').free,true);
      } else c.abort();
    }
  });
  assert.match(replies[3],/David.*Shall/);
  assert.match(replies[4],/Damian.*Shall/);
  assert.match(replies[5],/confirmed.*Kamal.*December 25.*3 PM.*Damian/);
  assert.equal(store.slot('kamal','2026-12-25','15:00').booking.name,'Damian');
  assert.equal(fetch.mock.calls.length,5);
});

test('interrupted or failed readback cannot authorize a reservation',async t=>{
  const {store}=fixture(t);
  const call=channelSession(store,{},()=>request);
  await call.answer('Book Maya for Nimal','en-US',signal);
  call.playing();call.received();call.stopped();
  assert.match(await call.answer('Yeah, book it.','en-US',signal),/Shall/);
  assert.ok(store.slot('maya',date,'09:00').free);
});
