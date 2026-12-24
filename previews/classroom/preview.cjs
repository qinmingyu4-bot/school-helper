// Local demo only. Run with node previews/classroom/preview.cjs in a clean checkout.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const port = Number(process.env.PORT || 4390);
const host = '127.0.0.1:' + port;
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-classroom-'));
if (fs.existsSync(path.join(root, '.env'))) {
  throw Error('Use a clean preview checkout without .env to keep the test service isolated.');
}
for (const key of Object.keys(process.env)) {
  if (!['PATH', 'HOME', 'LANG', 'TMPDIR', 'TZ'].includes(key)) delete process.env[key];
}
Object.assign(process.env, {
  PORT:String(port), NODE_ENV:'test', STUDYBRIDGE_DB:'local',
  LOCAL_DB_FILE:path.join(dataDir,'demo.json'), LOCAL_DB_BACKUP_DISABLED:'true',
  SESSION_SECRET:randomUUID(), REQUIRE_INVITE_CODE:'false', REQUIRE_EMAIL_VERIFICATION:'false'
});

async function seed() {
  let cookie = '';
  async function request(route,body,method='POST'){
    const response = await fetch('http://'+host+'/api/'+route, {
      method, headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)
    });
    if(!response.ok) throw Error('Cannot create demo '+route+' ('+response.status+')');
    if(!cookie) cookie=response.headers.get('set-cookie').split(';')[0];
    return response.json();
  }
  const password = 'Aa9!'+randomUUID();
  await request('auth/register',{name:'课堂体验',email:'lecture@example.test',password,passwordConfirm:password});
  await request('me/appearance',{theme:'monochrome',mode:'light',logo:'monochrome',showReplySources:true},'PUT');
  const {course} = await request('courses',{name:'微观经济学'});
  const notes = 'courses/'+course.id+'/notes';
  await request(notes,{title:'第二讲 · 消费者选择',paperTemplate:'ruled'});
  const {document} = await request(notes,{title:'第三讲 · 供给与需求',orientation:'landscape'});
  for(let page=1; page<=3; page++) {
    const route=notes+'/'+document.id+'?page=';
    if(page>1) await request(route+(page-1),{expectedPages:page-1});
    const jpeg=fs.readFileSync(path.join(__dirname,'slide-'+page+'.jpg'),'base64');
    await request(route+page,{version:0,items:[
      {type:'image',src:'data:image/jpeg;base64,'+jpeg,x:0,y:0,w:1,h:1}
    ]},'PUT');
  }
  return {cookie,notebook:document.id};
}

function asset(req,res,name){
  const file=path.join(__dirname,name);
  const size=fs.statSync(file).size;
  const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  const start=range?Number(range[1]):0;
  const end=range?.[2]?Math.min(size-1,Number(range[2])):size-1;
  if(start>end)return res.writeHead(416,{'Content-Range':'bytes */'+size}).end();
  if(range)res.setHeader('Content-Range',`bytes ${start}-${end}/${size}`);
  res.writeHead(range?206:200,{'Accept-Ranges':'bytes','Cache-Control':'no-store',
    'Content-Type':({'js':'text/javascript','css':'text/css','m4a':'audio/mp4'})[name.split('.')[1]],
    'Content-Length':end-start+1});
  if(req.method==='HEAD')return res.end();
  fs.createReadStream(file,{start,end}).pipe(res);
}

// Keep the optional MLX service on the adjacent loopback port. The preview
// can still record without it and retry from the browser's saved audio later.
function startCaptions(server){
  const cache=path.join(os.homedir(),'Library/Caches/StudyBridge/classroom');
  const python=path.join(cache,'venv/bin/python');
  if(![python,path.join(cache,'whisper/weights.npz'),path.join(cache,'qwen/model.safetensors')].every(file=>fs.existsSync(file))){
    console.warn('Run bash previews/classroom/setup-captions.sh for local captions on Apple silicon.');
    return;
  }
  const child=spawn(python,['-B','-u',path.join(__dirname,'captions.py'),'--app-port',String(port)],{
    stdio:['ignore','inherit','inherit'],env:{HOME:os.homedir(),PATH:process.env.PATH}
  });
  child.on('error',()=>console.warn('Local captions could not start.'));
  const stop=()=>{if(child.exitCode===null)child.kill();};
  server.once('close',stop);
  process.once('exit',stop);
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>process.exit(0));
}

// Mount the real application, including its tools tabs, note editor and local APIs.
// Keep the demo cookie separate from sessions on other localhost ports.
const create = http.createServer;
http.createServer = handler => {
  http.createServer = create;
  let ready;
  const server=create(async (req,res)=>{
    if(req.headers.host!==host) return res.writeHead(403).end();
    const route=req.url.split('?')[0];
    if(['/lecture.m4a','/classroom.js','/classroom.css'].includes(route))return asset(req,res,route.slice(1));
    if(route==='/' || route==='/app'){
      try {
        const demo=await (ready ||= seed());
        const html=read('../../public/index.html')
          .replace('<head>', '<head><script>localStorage.setItem("studybridge.tool","notes");if(!localStorage.getItem("studybridge.interface-language"))localStorage.setItem("studybridge.interface-language","zh-CN");</script>')
          .replace('</body>', read('index.html').replace('SAMPLE_NOTE',demo.notebook)+'</body>');
        res.setHeader('Set-Cookie',demo.cookie.replace(/^sb_session=/,'sb_lecture_'+port+'=')+'; HttpOnly; SameSite=Strict; Path=/');
        res.setHeader('Cache-Control','no-store');
        if(route==='/')return res.writeHead(302,{location:'/app?page=tools'}).end();
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
      } catch(error) {console.error(error.message);res.writeHead(500).end('Demo setup failed.');}
      return;
    }
    const demoCookie=req.headers.cookie?.split(/;\s*/).find(c=>c.startsWith('sb_lecture_'+port+'='));
    if(demoCookie) req.headers.cookie=demoCookie.replace('sb_lecture_'+port+'=','sb_session=');
    return handler(req,res);
  });
  server.once('listening',()=>startCaptions(server));
  const listen=server.listen;
  server.listen=(port,ignored,cb)=>listen.call(server,port,'127.0.0.1',cb);
  return server;
};
require(path.join(root,'server.js'));
