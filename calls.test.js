import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {monitorCalls} from './calls.js';

test('cloud monitor skips unrelated buttons and video, answers consecutive voice calls',
  {skip:!process.env.TEST_CHROMIUM}, async t=>{
    const browser=await chromium.launch({executablePath:process.env.TEST_CHROMIUM});
    t.after(()=>browser.close());
    const page=await browser.newPage();
    const events=[];
    const task=monitorCalls(page,{interval:25,report:message=>events.push(message)});
    const prompt=type=>page.setContent(`<div><span>Incoming ${type} call</span>
      <button onclick="document.body.innerHTML='<button>End call</button>'">Accept</button>
      <button>Decline</button></div>`);
    await page.setContent('<button onclick="this.remove()">Accept</button>');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('button').count(),1);
    await prompt('video');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('button').count(),2);
    for(let i=1;i<=2;i++){
      await prompt('voice');
      await page.getByText('End call').waitFor({timeout:3000});
      await page.waitForTimeout(150);
      await page.setContent('<main>Chats</main>');
      for(let j=0;j<50 && events.filter(e=>e==='Call ended').length<i;j++)await page.waitForTimeout(50);
      assert.equal(events.filter(e=>e==='Call ended').length,i);
    }
    await page.close();
    await task;
  });
