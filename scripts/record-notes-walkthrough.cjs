const fs=require('node:fs/promises'), path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const pptxgen=require('pptxgenjs');
const {chromium}=require(process.env.PW_DIR);
const out='/tmp/notes-demo-delivery', work='/tmp/notes-demo-work';
const base='http://127.0.0.1:4819';
const w=1440, h=990, stageH=896;
async function run(){
 await fs.mkdir(out,{recursive:true});await fs.mkdir(work,{recursive:true});
 const server=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'4819',NODE_ENV:'test',STUDYBRIDGE_DB:'local',LOCAL_DB_FILE:path.join(work,'db.json'),LOCAL_DB_BACKUP_DISABLED:'true',SESSION_SECRET:'ephemeral-video-session',REQUIRE_INVITE_CODE:'false',REQUIRE_EMAIL_VERIFICATION:'false',OPENAI_API_KEY:'',SMTP_HOST:''},stdio:['ignore','ignore','inherit']});
 let browser,context,p;
 try{
  for(let i=0;i<80;i++){try{await fetch(base+'/api/health');break;}catch{await wait(250);}}
  const deck=new pptxgen();deck.layout='LAYOUT_WIDE';deck.author='StudyBridge Demo';const green='176B56',ink='213934';
  const text=(s,v,x,y,width,height,sz=21,other={})=>s.addText(v,{x,y,w:width,h:height,fontFace:'Noto Sans CJK SC',fontSize:sz,color:ink,margin:0,breakLine:false,verticalAnchor:'middle',...other});
  function slide(title,en,pageno){
   const s=deck.addSlide();s.background={color:'FAFBF7'};
   text(s,'MEMS  /  课堂讲义',.68,.38,5,.32,13,{color:green,bold:true});
   text(s,String(pageno).padStart(2,'0')+'   /   03',11.25,.38,1.36,.32,12,{align:'right',color:'688179'});
   text(s,title,.68,1,12,.8,35,{bold:true});
   text(s,en,.70,1.99,12,.46,16,{color:'536E65'});
   s.addShape(deck.ShapeType.line,{x:.7,y:2.67,w:11.9,h:0,line:{color:'D4DDD4',width:1}});
   return s;
  }
  const s=slide('平行板电容传感器','极板之间的距离，怎样变成可测量的电信号？',1);
  text(s,'C = ε A / d',.75,3.04,6,.99,38,{fontFace:'Liberation Sans',bold:true,color:green});
  text(s,'A   极板有效面积',.76,4.65,6,.55,20);text(s,'d   极板间距',.76,5.5,6,.55,20);
  for(const y of [3.8,5.7])s.addShape(deck.ShapeType.rect,{x:8.05,y,w:3.55,h:.19,line:{color:green},fill:{color:green}});
  text(s,'d',9.62,4.57,.52,.45,22,{italic:true,align:'center'});text(s,'两块平行极板',7.75,6.3,4.1,.49,15,{align:'center',color:'536E65'});
  slide('实验记录','把采样曲线插在这一页，和课堂推导放在一起。',2);
  slide('整理知识结构','用思维导图整理结构参数和输出信号。',3);
  const ppt=path.join(work,'MEMS301_电容传感器.pptx');await deck.writeFile({fileName:ppt});
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
  context=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:w,height:h},recordVideo:{dir:work,size:{width:w,height:h}}});
  async function post(url,data){const res=await context.request.post(base+url,{data});if(!res.ok())throw Error(url+' '+res.status()+' '+await res.text());return res.json();}
  await post('/api/auth/register',{name:'林同学',email:'classroom-film@example.test',password:'NotesFilm2026!',passwordConfirm:'NotesFilm2026!'});
  const {course}=await post('/api/courses',{name:'MEMS301 传感器原理',term:'秋季学期'});
  const frameHTML='<!DOCTYPE html><meta charset=utf-8><style>*{box-sizing:border-box}body{margin:0;background:#f8faf8;color:#142f28;font-family:"Noto Sans CJK SC",sans-serif}iframe{border:0;width:100%;height:'+stageH+'px;display:block}footer{height:94px;border-top:2px solid #38735e;display:flex;align-items:center;gap:26px;padding:0 42px;background:#f2f6f2}b{font-size:18px;font-weight:600;color:#286047;white-space:nowrap}span{font-size:24px;letter-spacing:.25px}#pointer{z-index:999;position:fixed;pointer-events:none;width:25px;height:32px;filter:drop-shadow(0 1px 2px #17352966);display:none}#ring{position:fixed;pointer-events:none;z-index:998;width:34px;height:34px;margin:-17px;border:2px solid #22936e;border-radius:50%;opacity:0}</style><iframe src="/app"></iframe><footer><b id="chapter">课堂笔记</b><span id="caption"></span></footer><svg id="pointer" viewBox="0 0 26 34"><path d="M2 2 3 26 9 20 14 31 19 29 14 18 23 17Z" fill="#183e34" stroke="white" stroke-width="2"/></svg><i id="ring"></i>';
  await context.route(base+'/walkthrough',r=>r.fulfill({contentType:'text/html',body:frameHTML}));p=await context.newPage();
  p.on('pageerror',e=>console.log('page:',e.message));p.setDefaultTimeout(12000);
  await p.goto(base+'/walkthrough');const f=p.frameLocator('iframe');const L=sel=>f.locator(sel).first();
  const getFrame=()=>p.frames().find(x=>x!==p.mainFrame());
  await L('.side-nav [data-page=tools]').click();await L('[data-tool=notes]').click();await L('[data-picker-toggle=course]').waitFor();
  if(!await L('[data-note=new-blank]').isEnabled()){await L('[data-picker-toggle=course]').click();await L('[data-picker-option=course][data-value="'+course.id+'"]').click();}
  await L('[data-note=new-blank]').click();await L('.note-ink').waitFor();await L('[data-note=save]:enabled').waitFor();await getFrame().evaluate(()=>document.fonts.ready);await wait(350);
  let t0=Date.now(), last={x:1160,y:420};const chapters=[];
  async function cap(label,msg){chapters.push([Math.round((Date.now()-t0)/1000),label,msg]);console.log('Scene',label,msg);await p.evaluate(([a,b])=>{document.querySelector('#chapter').textContent=a;document.querySelector('#caption').textContent=b},[label,msg]);}
  await p.evaluate(()=>{window.showPointer=(x,y)=>{const e=document.getElementById('pointer');e.style.display='block';e.style.left=x+'px';e.style.top=y+'px';};});
  async function move(x,y,steps=14){const a=last;for(let i=1;i<=steps;i++){let u=i/steps;u=u*u*(3-2*u);const xx=a.x+(x-a.x)*u,yy=a.y+(y-a.y)*u;await p.mouse.move(xx,yy);await p.evaluate(([x,y])=>showPointer(x,y),[xx,yy]);await wait(15);}last={x,y};}
  async function aim(el){await el.scrollIntoViewIfNeeded();const b=await el.boundingBox();if(!b)throw Error('Hidden control');await move(b.x+b.width/2,b.y+b.height/2);await wait(220);}
  async function flash(){await p.evaluate(([x,y])=>{const r=document.querySelector('#ring');r.style.left=x+'px';r.style.top=y+'px';r.animate([{opacity:.95,transform:'scale(.55)'},{opacity:0,transform:'scale(1.45)'}],{duration:550});},[last.x,last.y]);}
  async function click(sel){const e=L(sel);await aim(e);await flash();await e.click();await wait(350);}
  async function file(sel,target){await aim(L(sel).locator('..'));const choosing=p.waitForEvent('filechooser');await flash();await L(sel).click();await (await choosing).setFiles(target);}
  async function point(nx,ny){const b=await L('.note-ink').boundingBox();return [b.x+b.width*nx,b.y+b.height*ny];}
  await cap('界面布局','左侧是主导航。课堂笔记上方选课程和文件，中间是工具栏和纸面。');
  await aim(L('[data-picker-toggle=course]'));await wait(600);await aim(L('[data-mode=pen]'));await wait(700);await aim(L('[data-note=pages]'));await wait(950);
  await cap('导入课件','点击「导入文件」选择 PPTX，转换完成后就能直接在原课件上书写。');
  await file('[data-upload]',ppt);
  await Promise.race([L('[data-filing-dialog][open]').waitFor(),L('[data-page-list] button[data-page-number="3"]').waitFor()]);
  if(await L('[data-filing-dialog][open]').isVisible()){await L('[data-filing-dialog] select').selectOption(course.id);await click('[data-filing-dialog] button[value=save]');}
  await L('[data-page-list] button[data-page-number="3"]').waitFor();await L('[data-mode=pen]:enabled').waitFor();await wait(1700);
  await cap('逐页批注','用画笔在公式下方划线。左边的缩略图对应 PPT 的每一页。');
  await click('[data-mode=pen]');let pt=await point(.06,.553);await move(...pt);await p.mouse.down();for(const xy of [[.11,.558],[.20,.552],[.28,.555],[.34,.55]])await move(...await point(...xy),7);await p.mouse.up();await wait(1300);
  await click('[data-note=goto-page][data-page-number="2"]');await wait(1000);
  const png=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=850;c.height=370;const g=c.getContext('2d');g.fillStyle='#f1f5ef';g.fillRect(0,0,850,370);g.fillStyle='#1c4639';g.font='bold 28px "Noto Sans CJK SC"';g.fillText('实验记录   /   电容随间距变化',36,56);g.strokeStyle='#b4c6b8';g.lineWidth=2;g.beginPath();g.moveTo(76,100);g.lineTo(76,298);g.lineTo(795,298);g.stroke();g.fillStyle='#537369';g.font='19px "Noto Sans CJK SC"';g.fillText('电容 C',29,94);g.fillText('极板间距 d',659,337);const a=[[102,118],[199,169],[320,213],[455,240],[580,253],[745,269]];g.beginPath();a.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.strokeStyle='#287761';g.lineWidth=5;g.stroke();g.fillStyle='#2d866e';a.forEach(([x,y])=>{g.beginPath();g.arc(x,y,6,0,7);g.fill();});return c.toDataURL('image/png').split(',')[1]});
  await cap('插入图片','「插入图片」把实验曲线放到当前页；切到浏览模式后，可以拖动位置。');
  await file('[data-insert-image]',{name:'实验曲线.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  const img=L('[data-media=image]');await img.waitFor();await wait(1000);const ib=await img.boundingBox();await move(ib.x+ib.width*.46,ib.y+ib.height*.45);await p.mouse.down();await move(last.x-105,last.y+30,30);await p.mouse.up();await wait(1600);
  await click('[data-note=goto-page][data-page-number="3"]');await wait(700);
  await cap('思维导图','点击「思维导图」。每行写一个主题，用两个空格缩进一级。');
  await click('[data-note=map-new]');const input=L('[data-map-dialog] textarea');await input.fill('电容传感器');await wait(650);let outline='电容传感器';
  for(const line of ['  结构参数','    极板面积 A','    极板间距 d','  输出信号','    电容 C']) {outline+='\n'+line;await input.fill(outline);await wait(310);}await wait(1450);
  await cap('思维导图','点击「完成」生成分支图。选中后可以移动、缩放，也可以重新编辑。');
  await click('[data-map-dialog] [value=save]');const map=L('[data-media=mindmap]');await map.waitFor();const mb=await map.boundingBox();await move(mb.x+mb.width*.32,mb.y+mb.height*.4);await p.mouse.down();await move(last.x,last.y+66,28);await p.mouse.up();await wait(1800);
  await cap('保存与导出','点击「保存」同步批注；「导出完整 PDF」会把课件、图片和导图一起导出。');
  await click('[data-note=save]');await aim(L('[data-note=pdf]'));const down=p.waitForEvent('download',{timeout:35000});await click('[data-note=pdf]');const d=await down;await d.saveAs(path.join(work,'export.pdf'));const {PDFDocument}=require('pdf-lib');if((await PDFDocument.load(await fs.readFile(path.join(work,'export.pdf')))).getPageCount()!==3)throw Error('Expected three exported pages.');
  await wait(2100);console.log('CHAPTERS',JSON.stringify(chapters));const duration=(Date.now()-t0)/1000;const v=p.video();await context.close();context=null;const vp=await v.path();
  const seconds=parseFloat(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','default=nk=1:nw=1',vp],{encoding:'utf8'}));const start=Math.max(0,seconds-duration-.08);
  const output=path.join(out,'StudyBridge_Class_Notes_Demo.mp4');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-ss',String(start),'-i',vp,'-an','-c:v','libx264','-preset','medium','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart',output]);
  console.log('OUTPUT',JSON.stringify({duration,bytes:(await fs.stat(output)).size}));await fs.writeFile(path.join(out,'chapters.json'),JSON.stringify(chapters));
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',output,'-vf','fps=1/5,scale=400:-1,tile=3x4','-frames:v','1',path.join(out,'review.jpg')]);
 }catch(e){if(p){console.error((await p.frames().at(-1).locator('body').innerText().catch(()=>'' )).slice(-2200));await p.screenshot({path:path.join(out,'error.png')}).catch(()=>{});}throw e;}finally{if(context)await context.close().catch(()=>{});if(browser)await browser.close();server.kill();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
