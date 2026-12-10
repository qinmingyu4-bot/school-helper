const assert = require('node:assert/strict');
const path = require("node:path");
const { chromium } = require(process.env.OFFICE_PLAYWRIGHT_MODULE || "playwright");
const root = path.resolve(__dirname, "../..");
async function main() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: {width: 1360, height: 900}, reducedMotion: 'reduce' });
    await page.setContent('<main id="workspace"></main>');
    await page.addStyleTag({ path: path.join(root, 'public/creative-tools.css') });
    for (const file of ['i18n-en.js', 'i18n.js', 'cheatsheet-print.js', 'creative-tools.js']) await page.addScriptTag({ path: path.join(root, 'public', file) });
    await page.evaluate(() => {
      const course = {id:'stats',name:'Statistics'};
      window.mockCreativeJobs = [];
      const ctx = {tool:'cheatsheet',userId:'preview',courseId:course.id,courses:[course],esc:String,
        visible:()=>true,
        api:async (path) => path.endsWith('capabilities') ? {} : {jobs:window.mockCreativeJobs},
        render() { document.querySelector('#workspace').innerHTML = StudyBridgeCreativeTools.html(ctx); }
      };
      window.renderPreview = async () => { await StudyBridgeCreativeTools.load(ctx); ctx.render(); };
      ctx.render();
    });
    const paper = page.locator('.cheatsheet-preview-stage .cheatsheet-sheet');
    const sample = paper.locator('.cheatsheet-sheet-copy');
    const font = page.locator('#print-fontSize');
    const margin = page.locator('#print-marginMm');
    const columns = page.locator('#print-columns');
    const measure = () => sample.evaluate(el => {
      const style = getComputedStyle(el), paper = el.parentElement.getBoundingClientRect(), copy = el.getBoundingClientRect();
      const lines = [];
      for (const paragraph of el.children) {
        const range = document.createRange();
        range.selectNodeContents(paragraph);
        lines.push(...Array.from(range.getClientRects()).filter(rect=>rect.x < copy.right && rect.y >= copy.top-1 && rect.bottom <= copy.bottom+1));
      }
      return { opacity:Number(style.opacity), font:Number.parseFloat(style.fontSize), columns:Number(style.columnCount),
        inset:copy.left-paper.left, pageHeight:paper.height, pageWidth:paper.width, remaining:copy.bottom-Math.max(...lines.map(rect=>rect.bottom)),
        usesLastColumn:lines.some(r => r.left > copy.left + copy.width * (1 - 1 / Number(style.columnCount)) - 6)
      };
    });
    const initial = await measure();
    assert.equal(initial.opacity,0);
    assert.equal(await sample.evaluate(el => getComputedStyle(el).color), 'rgb(83, 96, 94)');
    assert.ok(Math.abs(initial.pageHeight / initial.pageWidth - 841.89/595.28)<0.02);
    await font.hover();
    assert.equal((await measure()).opacity,1);
    assert.ok((await measure()).usesLastColumn);
    assert.ok((await measure()).remaining<25);
    await font.click();
    await font.fill('12');
    assert.ok((await measure()).font>initial.font*1.3);
    await font.press('ArrowUp');
    assert.equal(await font.inputValue(),'12.5');
    assert.ok((await measure()).font>initial.font*1.35);
    await margin.hover();
    await margin.fill('5');
    assert.ok((await measure()).inset<initial.inset);
    await columns.hover();
    await columns.fill('3');
    assert.equal((await measure()).columns,3);
    assert.ok((await measure()).usesLastColumn);
    await page.mouse.move(1325,50);
    assert.equal((await measure()).opacity,0);
    await font.focus();
    await font.press('ArrowUp');
    assert.equal((await measure()).opacity,1);
    await font.press('Tab');
    assert.equal((await measure()).opacity,1);
    await page.locator('#creativePrompt').focus();
    assert.equal((await measure()).opacity,0);
    await page.selectOption('#print-orientation','landscape');
    const landscape=await measure();
    assert.ok(landscape.pageWidth>landscape.pageHeight);
    await page.evaluate(async ()=>{
      window.mockCreativeJobs = [{id:'saved',kind:'document',format:'pdf',courseId:'stats',cheatsheet:{},status:'ready',files:[{id:'pdf',extension:'pdf',name:'saved.pdf',size:1},{id:'png',extension:'png',name:'saved.png',size:1}]}];
      await window.renderPreview();
    });
    assert.equal(await page.locator('.cheatsheet-printed-pages img').count(),1);
    await page.locator('#print-fontSize').hover();
    assert.equal(await page.locator('.cheatsheet-printed-pages').evaluate(el=>getComputedStyle(el).opacity),'0');
    await page.mouse.move(1325,50);
    assert.equal(await page.locator('.cheatsheet-printed-pages').evaluate(el=>getComputedStyle(el).opacity),'1');
    const touch = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,reducedMotion:'reduce'});
    await touch.setContent(await page.locator('#workspace').innerHTML());
    await touch.addStyleTag({ path: path.join(root, 'public/creative-tools.css') });
    for (const file of ['i18n-en.js', 'i18n.js', 'cheatsheet-print.js', 'creative-tools.js']) await touch.addScriptTag({ path: path.join(root, 'public', file) });
    const mobile = touch.locator('.cheatsheet-mobile-preview');
    assert.equal(await mobile.isVisible(),false);
    await touch.locator('#print-fontSize').tap();
    assert.equal(await mobile.isVisible(),true);
    await touch.locator('#creativePrompt').focus();
    assert.equal(await mobile.isVisible(),false);
    console.log('Browser preview passed: hover, typing, spinner, margins, 3 columns, keyboard, real result and mobile. Initial:',initial);
  } finally {
    await browser.close();
  }
}
main().catch(e => {console.error(e);process.exitCode=1;});
