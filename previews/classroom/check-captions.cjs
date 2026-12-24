// Run against the local preview. Feed the existing spoken example through the
// capture pipeline in an isolated browser context, without requesting a device.
'use strict';
const assert = require('node:assert/strict');
const {chromium} = require(process.env.NOTES_PLAYWRIGHT_MODULE || 'playwright');

async function verify() {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:629,height:852}});
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>{
      const inputs = [];
      navigator.mediaDevices.getUserMedia = async()=>{
        const context = new AudioContext();
        const source = new Audio('/lecture.m4a');
        source.currentTime = inputs.length ? 5.7 : 0;
        const output = context.createMediaStreamDestination();
        context.createMediaElementSource(source).connect(output);
        inputs.push({source,context});
        await source.play();
        return output.stream;
      };
    });
    const click = action=>page.locator('[data-act="'+action+'"]').first().click();
    const rows = page.locator('.local-line');
    const settled = ()=>page.locator('.take small').filter({hasText:'正在整理'}).waitFor({state:'hidden'});
    await page.goto('http://127.0.0.1:'+(process.env.PORT || 4390));
    await click('view:split');
    await click('capture');
    await page.locator('.local-line .translation').first().waitFor();
    assert(await page.locator('.lecture-controls [data-act=pauseMic]').isVisible());
    await click('pauseMic');
    await click('capture');
    await rows.locator('.original').filter({hasText:/demand/i}).first().waitFor();
    await click('stopMic');
    await page.locator('.take').nth(1).waitFor();
    await settled();
    const captions = await rows.allTextContents();
    assert(captions.length>=2);
    assert(captions.every(text=>/[\u3400-\u9fff]/.test(text)));
    const times = await rows.evaluateAll(lines=>lines.map(line=>Number(line.dataset.at)));
    assert(times[0]>=60);
    assert(times.every((time,i)=>!i||time>times[i-1]));
    await page.reload();
    await rows.first().waitFor();
    assert.deepEqual(await rows.allTextContents(),captions);
    await click('language');
    await click('lang:translation');
    assert.equal(await rows.locator('.original').count(),0);
    await click('language');
    await click('lang:both');
    const response = page.waitForResponse(res=>res.url().endsWith('/refine'));
    await click('phase');
    assert((await response).ok());
    assert.deepEqual(errors,[]);
    console.log('Verified live bilingual captions, resume, reload, language selection and refinement.');
  } finally {
    await browser.close();
  }
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
