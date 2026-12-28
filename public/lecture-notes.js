// The real tools workspace owns the note controls, document model, and page navigation.
// Keep the view switch with the course picker. Slot native note elements into the audio panel.
(() => {
'use strict';
const template=document.createElement('template');
template.innerHTML=`
  <link rel="stylesheet" href="/lecture-panel.css?v=1.44.0">
  <div id="editor"><slot name="toolbar"></slot><slot name="navigation"></slot></div>
  <main>
    <section id="notes"><slot name="pages"></slot></section>
    <section id="record">
      <div id="tabs" class="bar"></div>
      <div id="stream"></div>
      <button id="follow" hidden></button>
    </section>
  </main>
  <footer>
    <div id="transport"></div>
    <div id="timeline">
      <div id="pins"></div>
      <div id="wave"></div>
      <input type="range" min="0" max="0" step="0.1" id="seek">
    </div>
    <div id="actions"></div>
  </footer>
  <audio preload="metadata"></audio>
  <div id="menu" hidden></div>
  <div id="toast" role="status" hidden></div>
  <dialog aria-labelledby="consent-title"></dialog>`;
let ctx;
const controls=document.createElement('div');
controls.className='lecture-controls';
const dock=document.createElement('div');
dock.className='lecture-dock';
dock.dataset.view='notes';
const panel=dock.attachShadow({mode:'open'});
panel.append(template.content.cloneNode(true));
const $=selector=>panel.querySelector(selector);
const audio=$('audio');
let enUI=window.StudyBridgeI18n.getLanguage()==='en';
const icons = {
  mic:'M8 6a4 4 0 0 1 8 0v5a4 4 0 0 1-8 0zM5 11a7 7 0 0 0 14 0M12 18v4M9 22h6',
  stop:'M6 6h12v12H6z',
  note:'M5 3h11l3 3v15H5z M8 10h8M8 14h6M8 6h3',
  split:'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1M12 4v16',
  sound:'M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4',
  down:'M6 9l6 6 6-6',left:'M14 6l-6 6 6 6',right:'M10 6l6 6-6 6',
  more:'M5 12h.1M12 12h.1M19 12h.1',check:'M5 12l5 5 9-10',
  play:'M7 4.8v14.4L19 12Z',pause:'M7 5h3v14H7zM14 5h3v14h-3z',
  star:'M12 2.8l2.95 6 6.6.96-4.78 4.65 1.14 6.57L12 17.9 6.09 21l1.13-6.59-4.78-4.65 6.6-.96Z',
  ask:'M21.4 12a9.4 9.4 0 1 1-18.8 0 9.4 9.4 0 1 1 18.8 0 M9.35 9a2.7 2.7 0 1 1 4.2 2.3Q12 12.2 12 14M12 17h.01',
  arrow:'M12 4v16M5 13l7 7 7-7',x:'M6 6l12 12M18 6L6 18',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  refine:'M10 3Q9 11 2 12q7 1 8 9 1-8 8-9-7-1-8-9ZM19 2v6m-3-3h6',
  moon:'M20.7 14A9 9 0 1 1 10 3.3 8.5 8.5 0 0 0 20.7 14Z',
  lang:'M2 5h12M8 2v3M4 8q2 5 7 7M12 5q-2 8-9 12M12 21l5-13 5 13m-8-4h6',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
  link:'M10 13a5 5 0 0 1 0-7l2-2a5 5 0 0 1 7 7l-1 1M14 11a5 5 0 0 1 0 7l-2 2a5 5 0 0 1-7-7l1-1'
};
function icon(name,size=18,fill=false) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="${name==='more'?3.4:1.65}" stroke-linecap="round" stroke-linejoin="round" fill="${fill?'currentColor':'none'}"><path d="${icons[name]}"/></svg>`;
}
function button(action,label,svg='',cls='',title=label,disabled=false) {
  return `<button class="${cls}" data-act="${action}" title="${title}" aria-label="${title}" ${disabled?'disabled':''}>${svg?icon(svg):''}${label?`<span>${label}</span>`:''}</button>`;
}
// Each recording is a separate local blob on one continuous notebook timeline.
let session, recording, timer;
const sessions=new Map();
const selectedNote=()=>document.querySelector('.course-notes [data-document]')?.value;
const duration=()=>session?.end||0;
const clips=()=>session?.clips||[];
const busy=()=>!!recording;
const capturing=()=>recording?.state==='live';
const livePosition=()=>capturing()?recording.start+(performance.now()-recording.started)/1000:pos;
const extent=()=>Math.max(duration(),pos,.001);
const clipAt=at=>clips().findLast(part=>part.start<=at);
const startingLabel=()=>duration()||session?.paused?t('继续录音','Resume recording'):t('开始录音','Record');

function localStore(mode,run){
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open('sb-lecture-audio',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('takes',{keyPath:'id'}).createIndex('note','note');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      const tx=db.transaction('takes',mode);
      tx.onabort=()=>reject(tx.error);
      tx.oncomplete=()=>resolve(request.result);
      const request=run(tx.objectStore('takes'));
      db.close();
    };
  });
}
function attachTake(target,take){
  const part={...take,start:target.end,url:URL.createObjectURL(take.blob)};
  target.clips.push(part);
  target.end+=take.seconds;
  return part;
}
// A notebook queue keeps delayed results attached to their originating take.
function encodePCM(samples){
  const bytes=new Uint8Array(samples.buffer,samples.byteOffset,samples.byteLength);
  let raw='';
  for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(raw);
}
async function infer(target,path,data){
  if(!ctx?.canUseLecture?.()||target.context.isCurrent?.()===false||target.context.userId!==ctx.userId)throw Error('Account changed');
  const answer=await target.context.api('/api/study/lecture-caption',{
    method:'POST',body:{...data,refine:path==='/refine',owner:target.context.userId},signal:AbortSignal.timeout(45000)
  });
  if(typeof answer.text!=='string'||typeof answer.translation!=='string'||
      (answer.text&&!answer.translation))throw Error('Incomplete caption');
  return answer;
}
function previousLine(target,start){
  const part=target.clips.findLast(item=>item.start<start&&item.transcript?.rows.length);
  return part?.transcript.rows.at(-1);
}
function withContext(row){
  return row?{previous:row.text,translated:row.refined||row.translation}:{};
}
function updateCaptions(target){
  if(target!==session||!dock.isConnected)return;
  if(tab==='captions'||tab==='marks'){
    const scroll=stream.scrollTop;
    renderStream();
    if(!autoFollow)stream.scrollTop=scroll;
  }
}
function persistTranscript(part){
  const {url,start,volatile,recovering,...take}=part;
  return localStore('readwrite',store=>store.put(take)).catch(()=>{part.volatile=true;});
}
function enqueue(target,run){
  target.queue=(target.queue||Promise.resolve()).then(run,run);
  return target.queue;
}

// Partition 40 ms frames once. Keep the old 2.4 s first dispatch and 6.4 s
// deadline, but move the split to a nearby word gap and retain its entire tail.
function segmentSpeech(emit,live=true){
  let frames=[],energy=[],total=0,quiet=0,voiced=0,sent=0;
  const threshold=115**2;
  function boundary(){
    // Weight the 80 ms around each candidate gap. Leave at least 200 ms
    // for a valid last packet if the user stops immediately afterwards.
    let cut=0,best=Infinity,heard=0;
    for(let i=1;i<=frames.length-5;i++){
      if(energy[i-1]>threshold)heard++;
      if(i<25||heard<7||voiced-heard===1)continue;
      let score=0;
      for(let j=0;j<640;j++){
        const a=frames[i-1][639-j],b=frames[i][j];
        score+=(a*a+b*b)*(640-j);
      }
      if(score<=best){best=score;cut=i;}
    }
    return cut;
  }
  function send(count,more=false){
    const start=total-frames.length;
    const chunk=frames.splice(0,count);
    const speech=energy.splice(0,count).filter(v=>v>threshold).length;
    if(sent?speech>=1&&count>=5:speech>=7&&count>=12){
      const pcm=new Int16Array(count*640);
      chunk.forEach((frame,i)=>pcm.set(frame,i*640));
      emit(pcm,start*.04);
    }
    voiced-=speech;
    quiet=Math.min(quiet,frames.length);
    sent=more?count:0;
  }
  return {
    push(frame){
      let power=0;
      for(const v of frame)power+=v*v;
      power/=frame.length;
      total++;
      frames.push(frame);
      energy.push(power);
      if(power>threshold){voiced++;quiet=0;}else quiet++;
      if(!sent&&!voiced&&frames.length>5){frames.shift();energy.shift();}
      const elapsed=sent+frames.length;
      if(elapsed>=160||(quiet>=11&&elapsed>=42))send(frames.length);
      else if(live&&elapsed===60&&voiced>=7){
        const cut=boundary();
        send(cut||frames.length,!!cut);
      }
    },
    flush(){send(frames.length);},
    get length(){return total;}
  };
}
// Only offsets are kept with the take. Never store a second copy of the PCM.
async function captionChunk(target,part,range,samples){
  const {rows,missing}=part.transcript;
  const at=range.first*.04;
  const previous=rows.findLast(row=>row.at<at)||previousLine(target,part.start);
  const row=await infer(target,'/caption',{pcm:encodePCM(samples),...withContext(previous)});
  if(row.text){
    const index=rows.findLastIndex(item=>item.at<at)+1;
    rows.splice(index,0,{at,...row});
  }
  missing.splice(missing.indexOf(range),1);
}
function startSpeech(task,source){
  const {target,transcript}=task;
  const segmenter=segmentSpeech((samples,at)=>{
    const range={first:Math.round(at/.04),count:samples.length/640};
    (transcript.missing??=[]).push(range);
    enqueue(target,async()=>{
      try{
        await captionChunk(target,task,range,samples);
        task.offline=false;
        if(task.part&&transcript.missing.length)await persistTranscript(task.part);
      }catch{task.offline=true;}
      updateCaptions(target);
    });
  });
  task.segmenter=segmenter;
  const ctx=task.context;
  const module=new Blob([`class SpeechInput extends AudioWorkletProcessor {
    constructor(){
      super();
      this.buffer=new Int16Array(640);
      this.index=0;
      this.phase=0;
      this.sum=0;
      this.count=0;
    }
    process(inputs){
      const samples=inputs[0]?.[0];
      if(!samples)return true;
      for(const x of samples){
        this.sum+=x;
        this.count++;
        this.phase+=16000;
        if(this.phase<sampleRate)continue;
        this.phase-=sampleRate;
        this.buffer[this.index++]=Math.round(32767*Math.max(-1,Math.min(1,this.sum/this.count)));
        this.count=this.sum=0;
        if(this.index===640){
          this.port.postMessage(this.buffer);
          this.index=0;
        }
      }
      return true;
    }
  }
  registerProcessor('speech-input',SpeechInput);`],{type:'text/javascript'});
  const url=URL.createObjectURL(module);
  ctx.audioWorklet.addModule(url).then(()=>{
    if(task.state!=='live')return;
    const node=new AudioWorkletNode(ctx,'speech-input',{numberOfOutputs:0,channelCount:1,channelCountMode:'explicit'});
    node.port.onmessage=e=>{if(task.state==='live')segmenter.push(e.data);};
    source.connect(node);
    task.node=node;
  }).catch(()=>{task.offline=true;updateCaptions(target);}).finally(()=>URL.revokeObjectURL(url));
}
function finishSpeech(task,part){
  const {target,transcript}=task;
  if(!task.ai)return;
  if(!task.segmenter?.length)return recoverSpeech(target,part);
  enqueue(target,async()=>{
    transcript.state=transcript.missing?.length?'failed':'done';
    await persistTranscript(part);
    updateCaptions(target);
  });
}
// Reuse the original frame boundaries even if the browser codec changes the
// waveform. Audio-only and pre-incremental takes have no range metadata.
function missingRanges(samples,rows){
  const missing=[];
  const segmenter=segmentSpeech((pcm,at)=>{
    if(!rows.some(row=>Math.abs(row.at-at)<.2))missing.push({first:Math.round(at/.04),count:pcm.length/640});
  },false);
  for(let i=0;i<samples.length;i+=640)segmenter.push(readPCM(samples,i,640));
  segmenter.flush();
  return missing;
}
function readPCM(samples,offset,length){
  const pcm=new Int16Array(length);
  for(let j=0;j<length&&offset+j<samples.length;j++)pcm[j]=Math.round(Math.max(-1,Math.min(1,samples[offset+j]))*32767);
  return pcm;
}
function recoverSpeech(target,part){
  if(!part||part.recovering||part.transcript?.state==='done'||!ctx?.canUseLecture?.())return;
  part.recovering=true;
  const transcript=part.transcript??={rows:[]};
  transcript.state='pending';
  updateCaptions(target);
  return enqueue(target,async()=>{
    try{
      const decoder=new OfflineAudioContext(1,1,16000);
      const decoded=await decoder.decodeAudioData(await part.blob.arrayBuffer());
      const samples=decoded.getChannelData(0);
      transcript.missing??=missingRanges(samples,transcript.rows);
      while(transcript.missing.length){
        const range=transcript.missing[0];
        const pcm=readPCM(samples,range.first*640,range.count*640);
        await captionChunk(target,part,range,pcm);
        updateCaptions(target);
      }
      transcript.state='done';
    }catch{transcript.state='failed';}
    delete part.recovering;
    await persistTranscript(part);
    updateCaptions(target);
  });
}
async function refineSpeech(target){
  if(target.refining)return;
  target.refining=true;
  const lines=target.clips.flatMap(part=>(part.transcript?.rows||[]).map(row=>({row,part})));
  try{
    for(let i=0;i<lines.length;i++){
      const {row,part}=lines[i];
      if(row.refined)continue;
      if(target!==session||!refined||busy())break;
      const previous=lines[i-1]?.row||previousLine(target,part.start);
      const result=await infer(target,'/refine',{text:row.text,...withContext(previous)});
      row.refined=result.translation;
      await persistTranscript(part);
      updateCaptions(target);
    }
  }catch{
    if(session===target)notify(t('精翻暂不可用，已保留实时译文','Refinement unavailable. Live translation kept.'));
  }finally{
    target.refining=false;
    updateCaptions(target);
  }
}

function selectNote(id){
  const key=JSON.stringify([ctx.userId,id]);
  if(!id||session?.key===key)return;
  leaveLecture();
  $('#toast').hidden=true;
  if(!sessions.has(key)){
    const target={id,key,context:{userId:ctx.userId,api:ctx.api,isCurrent:ctx.isCurrent},clips:[],end:0,loading:true,paused:false};
    sessions.set(key,target);
    localStore('readonly',store=>store.index('note').getAll(key)).then(takes=>{
      for(const take of takes.sort((a,b)=>a.created-b.created)){
        const part=attachTake(target,take);
        if(part.transcript?.state==='pending')part.transcript.state=part.transcript.missing?.length===0?'done':'failed';
      }
    }).catch(()=>{
      if(session===target)notify(t('无法读取本机录音，请检查浏览器存储权限。','Check browser storage access to load your recordings.'),6500);
    }).finally(()=>{
      target.loading=false;
      if(target===session&&dock.isConnected){
        if(target.clips.length)seek(target.clips.at(-1).start);
        updateLecture();
      }
    });
  }
  session=sessions.get(key);
  try{saved=JSON.parse(localStorage.getItem(storageKey())||'{}');}catch{saved={};}
  marks=Array.isArray(saved.marks)?saved.marks.filter(m=>Number.isFinite(m?.at)&&['star','ask'].includes(m.kind)):[];
  links=saved.links||{};
  language=['both','translation','original'].includes(saved.language)?saved.language:'both';
  tab='captions';
  refined=false;
  autoFollow=true;
  frontier=0;
  pos=clips().at(-1)?.start??frontier;
  cue=indexAt(pos);
  seek(pos);
  if(dock.isConnected)updateLecture();
}
function updateLecture(){
  renderTop();
  renderPlayer();
  renderStream();
  drawWave();
}
function microphoneControls(){
  if(!recording){
    return button('capture',startingLabel(),'mic','capture',startingLabel(),session?.loading);
  }
  if(recording.state==='waiting')return button('cancel',t('取消授权请求','Cancel request'),'x','');
  if(!capturing())return button('saving',t('正在保存','Saving'),'','',undefined,true);
  return button('pauseMic',t('暂停','Pause'),'pause','capture',t('暂停录音','Pause recording'))+
    button('stopMic',t('结束','End'),'stop','end-mic',t('结束录音','Finish recording'));
}
function microphoneError(err){
  if(err.name==='NotAllowedError'||err.name==='SecurityError'){
    return t('请在浏览器设置中允许麦克风访问。','Allow microphone access in browser settings.');
  }
  if(err.name==='NotFoundError')return t('未找到麦克风，请连接后重试。','Connect a microphone and try again.');
  return t('麦克风不可用，请检查输入设备或在 Chrome 中打开。','Check your microphone or open the preview in Chrome.');
}
const consent=$('dialog');
function ask(action){
  const capture=action==='capture';
  const title=capture?startingLabel():action==='phase'?t('课后精翻','Refine translation'):t('补转字幕','Transcribe recording');
  const notice=action==='phase'?t('精翻会把选中笔记的字幕和译文发送至 OpenAI。','Refinement sends this notebook’s captions and translations to OpenAI.'):
    t('双语字幕会将语音片段及上下文发送至 OpenAI 识别和翻译。请先取得录音许可。','Bilingual captions send speech segments and context to OpenAI for transcription and translation. Obtain permission to record first.');
  consent.innerHTML=`<h2 id="consent-title">${title}</h2><p>${notice}${t(' 录音和字幕仅保存在当前浏览器。',' Recordings and captions are saved only in this browser.')}</p>
    <div>${button('dismiss',t('取消','Cancel'))}${capture?button('local',t('仅录音','Audio only')):''}
    ${button('agree',capture?t('录音并开启字幕','Record with captions'):t('继续','Continue'),'','primary')}</div>`;
  consent.dataset.next=action;
  consent.showModal();
}
async function startCapture(ai){
  if(busy()||!session||session.loading)return;
  if(!ctx?.canUseLecture?.()||session.context.userId!==ctx.userId)return;
  if(!window.MediaRecorder||!navigator.mediaDevices?.getUserMedia){
    notify(microphoneError({}),6500);
    return;
  }
  audio.pause();
  const task={target:session,ai,start:duration(),state:'waiting',chunks:[],levels:[],transcript:{rows:[],state:ai?'pending':'local'}};
  recording=task;
  renderTop();
  renderPlayer();
  try {
    const input=await navigator.mediaDevices.getUserMedia({audio:true});
    task.input=input;
    if(recording!==task||!ctx?.canUseLecture?.()||!dock.isConnected||selectedNote()!==task.target.id){
      input.getTracks().forEach(track=>track.stop());
      if(recording===task)cancelRequest();
      return;
    }
    const recorder=new MediaRecorder(input);
    task.recorder=recorder;
    recorder.ondataavailable=e=>{if(e.data.size)task.chunks.push(e.data);};
    recorder.onstop=()=>finalizeTake(task);
    recorder.onerror=()=>{task.interrupted=true;stopCapture(false);};
    input.getAudioTracks()[0].onended=()=>{if(recording===task)stopCapture(false);};
    recorder.start(1000);
    task.state='live';
    task.started=performance.now();
    audio.pause();
    autoFollow=true;
    pos=task.start;
    tab='captions';
    refined=false;
    // The meter observes the microphone without routing it to the speakers.
    try {
      task.context=new AudioContext();
      task.context.resume().catch(()=>{task.offline=true;});
      task.analyser=task.context.createAnalyser();
      const source=task.context.createMediaStreamSource(input);
      source.connect(task.analyser);
      task.samples=new Uint8Array(task.analyser.fftSize);
      if(ai)startSpeech(task,source);
    } catch { task.offline=true; }
    timer=setInterval(()=>{
      if(task.analyser){
        task.analyser.getByteTimeDomainData(task.samples);
        let peak=0;
        for(const value of task.samples)peak=Math.max(peak,Math.abs(value-128));
        task.levels.push(Math.min(38,2+Math.round(peak*.65)));
      }
      pos=livePosition();
      tick();
      drawWave();
    },150);
    updateLecture();
    session.ai=ai;
    notify(ai?t('录音中 · 实时双语字幕','Recording · Bilingual captions'):t('仅录音 · 保存在此浏览器','Audio only · Saved in this browser'));
  } catch(err){
    task.input?.getTracks().forEach(track=>track.stop());
    if(task===recording){
      recording=null;
      updateLecture();
      notify(microphoneError(err),6500);
    }
  }
}
function cancelRequest(){
  if(recording?.state!=='waiting')return;
  recording=null;
  updateLecture();
}
function stopCapture(pause){
  if(!capturing())return;
  const task=recording;
  task.seconds=livePosition()-task.start;
  task.pause=pause;
  task.state='saving';
  task.segmenter?.flush();
  task.node?.port.close();
  clearInterval(timer);
  if(task.recorder.state!=='inactive')task.recorder.stop();
  task.input.getTracks().forEach(track=>track.stop());
  task.context?.close().catch(()=>{});
  renderTop();
}
async function finalizeTake(task){
  if(task.state==='live')stopCapture(false);
  const target=task.target;
  const blob=new Blob(task.chunks,{type:task.chunks[0]?.type||task.recorder.mimeType});
  let message=t('没有收到音频，请再试一次。','No audio captured. Try again.');
  if(blob.size&&task.seconds>.05){
    const take={id:crypto.randomUUID(),note:target.key,created:Date.now(),seconds:task.seconds,blob,levels:task.levels,transcript:task.transcript};
    const part=attachTake(target,take);
    task.part=part;
    target.paused=task.pause;
    try{
      await localStore('readwrite',store=>store.put(take));
      message=task.pause?t('已暂停 · 点击「继续录音」接着录','Paused · Resume to append'):
        t('已追加到课堂录音 · 仅保存在本机','Appended · Saved in this browser');
    }catch{
      part.volatile=true;
      message=t('本机保存失败，请在关闭前下载录音。','Could not save. Download this take before closing.');
    }
    finishSpeech(task,part);
    if(task.interrupted)message=t('录音中断，已保留收到的音频。','Recording interrupted. Available audio retained.');
  }
  if(recording===task)recording=null;
  if(session===target){
    seek(blob.size?task.start:duration());
    updateLecture();
    notify(message,4500);
  }else if(dock.isConnected){
    seek(pos);
    updateLecture();
  }
}
function leaveLecture(){
  audio.pause();
  if(consent.open)consent.close();
  cancelRequest();
  stopCapture(false);
}
window.addEventListener('pagehide',leaveLecture);
window.addEventListener('beforeunload',event=>{
  if(capturing()||recording?.state==='saving'){
    event.preventDefault();
    event.returnValue=true;
  }
});

const time=seconds=>[Math.floor(seconds/60),Math.floor(seconds%60)].map(n=>String(n).padStart(2,'0')).join(':');
const t = (zh,en) => enUI ? en : zh;
const storageKey=()=> 'studybridge.lecture.'+session.key;
let saved={},marks=[],links={},language='both',tab='captions',refined=false;
let pos=0,frontier=0,cue=-1,autoFollow=true;
function save(){
  if(!session)return;
  try { localStorage.setItem(storageKey(),JSON.stringify({language,marks,links})); }
  catch { notify(t('本机存储空间不足','Local storage is full')); }
}
let notice;
function notify(message,delay=2500){
  $('#toast').textContent=message;
  $('#toast').hidden=false;
  clearTimeout(notice);
  notice=setTimeout(()=>$('#toast').hidden=true,delay);
}
function renderTop(){
  const view=dock.dataset.view;
  const focus=controls.contains(document.activeElement);
  controls.toggleAttribute('data-recording',busy());
  const modes=[['notes',t('笔记','Notes'),'note'],['split',t('并排','Split'),'split'],['record',t('录音','Audio'),'sound']];
  controls.innerHTML=`
    <nav aria-label="${t('课堂视图','Class view')}">
      ${modes.map(([id,name,svg])=>button('view:'+id,name,svg)).join('')}
    </nav>
    <div class="lecture-links">
      ${capturing()?`<time>${time(pos)}</time>`:''}
      ${microphoneControls()}
      ${!busy()&&session?.paused?button('endPaused',t('结束','End'),'stop','end-mic',t('结束录音','Finish recording')):
        !busy()&&clips().some(p=>p.transcript?.rows.length)?button('phase',refined?t('返回课堂','Back to class'):t('课后精翻','Refined'),refined?'left':'refine','phase'):''}
    </div>`;
  for(const item of controls.querySelectorAll('nav button')){
    item.setAttribute('aria-pressed',String(item.dataset.act==='view:'+view));
  }
  if(focus)controls.querySelector('[aria-pressed=true]').focus({preventScroll:true});
}
function indexAt(at){
  if(capturing()&&at>=recording.start)return clips().length;
  return clips().indexOf(clipAt(at));
}
function langLabel(){
  return {both:t('双语','Bilingual'),original:t('原文','Original'),translation:t('译文','Translation')}[language];
}
function renderTabs(){
  $('#tabs').innerHTML=[
    ['captions',refined?t('课后精翻','Refined'):t('实时字幕','Live captions')],
    ['marks',t('标记','Marks')+' '+marks.length]
  ].map(([id,name])=>button('tab:'+id,name,'',tab===id?'selected':'')).join('')+
    button('language',langLabel(),'down','dropdown');
}
const stream=$('#stream');
function stamp(at,svg=''){
  return `<button class="stamp" data-act="jump:${at}" title="${t('回听','Replay')}">${time(at)}${svg}</button>`;
}
function escaped(text){
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}
function bilingual(row){
  const translation=refined&&row.refined||row.translation;
  return (language==='translation'?'':`<div class="original">${escaped(row.text)}</div>`)+
    (language==='original'?'':`<div class="translation">${escaped(translation)}</div>`);
}
function recordedRows(){
  const parts=capturing()?[...clips(),recording]:clips();
  return parts.map((part,i)=>{
    const live=part===recording;
    const {rows=[],state}=part.transcript||{};
    let status='',action='';
    if(!live){
      const format=part.blob.type.includes('mp4')?'m4a':part.blob.type.includes('ogg')?'ogg':'webm';
      action=`<a download="lecture-${i+1}.${format}" href="${part.url}">${t('下载','Download')}</a>`;
      if(!state||state==='failed'||state==='local'){
        status=state==='local'?t('仅录音','Audio only'):t('字幕未完成','Captions incomplete');
        action=button('recover:'+i,t('补转字幕','Transcribe'))+action;
      }else if(state==='pending')status=t('正在整理字幕…','Finalizing…');
      else if(!rows.length)status=t('未识别到清晰语音','No clear speech');
      else if(refined&&rows.some(row=>!row.refined))status=session.refining?t('精翻中…','Refining…'):t('实时译文','Live translation');
      if(part.volatile)status=t('未保存，请下载','Unsaved · Download now');
    }else if(!part.ai)status=t('仅录音','Audio only');
    else if(part.offline)status=t('字幕暂不可用，录音继续','Captions unavailable · Still recording');
    else if(!rows.length)status=t('聆听中…','Listening…');
    const head=`<div class="take">${stamp(part.start,live?'':icon('play',13))}
      <span>${live?t('正在录音','Recording'):t('本机录音','Local audio')+' '+(i+1)}</span>
      <small role="status">${status}</small>${action}</div>`;
    return head+rows.map(row=>{
      const at=part.start+row.at;
      return `<div class="cue local-line" data-at="${at}" data-act="jump:${at}">
        ${stamp(at)}<div>${bilingual(row)}</div></div>`;
    }).join('');
  }).join('')||`<p class="empty">${t('点「开始录音」记录课堂。可选择实时双语字幕，录音仅保存在此浏览器。','Start recording with optional bilingual captions. Audio is saved in this browser only.')}</p>`;
}
function renderStream(){
  renderTabs();
  if(tab==='captions'){
    stream.innerHTML=`<div class="transcript ${language}">${recordedRows()}</div>`;
  }else{
    stream.innerHTML=`<div class="marks ${language}">${marks.length?marks.map(({at,kind},idx)=>{
      const part=clipAt(at);
      const row=part?.transcript?.rows.findLast(line=>part.start+line.at<=at+.04);
      return `<section><div>${icon(kind,16)}<b>${kind==='star'?t('重点','Key point'):t('没听懂','Question')}</b>
        ${stamp(at,icon('play',13))}${button('delete:'+idx,'','x','',t('删除标记','Remove mark'))}</div>
        ${row?bilingual(row):t('本机录音','Local recording')}</section>`;
    }).join(''):t('录音或回听时点「重点」或「没听懂」添加标记。','Mark a moment during recording or playback.')}</div>`;
  }
  stream.style.paddingBottom='';
  stream.scrollTop=0;
  syncCue();
}
function syncCue(){
  if(tab!=='captions'){ $('#follow').hidden=true; return; }
  const lines=[...panel.querySelectorAll('.local-line')];
  const at=capturing()?recording.start:clipAt(pos)?.start;
  const current=lines.findLast(el=>Number(el.dataset.at)>=at&&Number(el.dataset.at)<=pos+.025);
  for(const el of lines)el.classList.toggle('current',el===current);
  if(autoFollow&&capturing()&&!current)stream.scrollTop=stream.scrollHeight;
  if(autoFollow&&!capturing()&&at!=null&&!current){
    const head=panel.querySelectorAll('.take')[clips().indexOf(clipAt(pos))];
    if(head)stream.scrollTop=head.offsetTop-10;
  }
  if(autoFollow && $('.current') && stream.clientHeight){
    const row=$('.current');
    const available=stream.clientHeight-row.offsetHeight;
    if(refined||cue<indexAt(frontier)){
      stream.style.paddingBottom='';
      stream.scrollTop=row.offsetTop-available*.45;
    }else{
      let first=row;
      while(first.previousElementSibling&&row.offsetTop-first.previousElementSibling.offsetTop<available-10){
        first=first.previousElementSibling;
      }
      const top=Math.max(0,first.offsetTop-8);
      const gap=stream.clientHeight-row.offsetHeight-row.offsetTop+top;
      stream.style.paddingBottom=Math.max(8,gap)+'px';
      stream.scrollTop=top;
    }
  }
  showFollow();
}
function showFollow(){
  stream.classList.toggle('scrolled',stream.scrollTop>4);
  const row=$('.current');
  $('#follow').hidden=tab!=='captions'||!row||
    (row.offsetTop>=stream.scrollTop-1 && row.offsetTop+row.offsetHeight<=stream.scrollTop+stream.clientHeight+1);
}
stream.addEventListener('scroll',showFollow);
for(const event of ['wheel','touchstart','pointerdown'])stream.addEventListener(event,()=>autoFollow=false,{passive:true});
function renderPlayer(){
  const live=capturing();
  const waiting=recording?.state==='waiting';
  $('#transport').innerHTML=`<button class="play" data-act="${live?'pauseMic':'play'}"></button>
    <div><b id="status"></b><div class="counter"><span id="now"></span> <span id="total"></span></div></div>
    ${live?'':button('speed',audio.playbackRate+'×','', 'speed', t('播放速度','Speed'))}`;
  $('#actions').innerHTML=button('mark:star',t('重点','Key point'),'star')+
    button('mark:ask',t('没听懂','Question'),'ask')+'<i></i>'+
    (live?button('stopMic',t('结束','Finish'),'stop','finish',t('结束录音','Finish recording')):
      waiting?button('cancel',t('取消','Cancel'),'','finish'):
      button('capture',startingLabel(),'mic','finish',startingLabel(),busy()||session?.loading));
  $('#seek').ariaLabel=t('播放位置','Playback position');
  $('#seek').disabled=busy()||!duration();
  $('#follow').innerHTML=icon('arrow',14)+t('跟随字幕','Follow captions');
  $('#pins').innerHTML=marks.map(({kind,at})=>`<button title="${time(at)}" data-act="jump:${at}" style="left:${at/extent()*100}%">${icon(kind,13,kind==='star')}</button>`).join('');
  playState();
  tick();
}
function playState(){
  if(!$('.play'))return;
  const live=capturing();
  const label=live?t('暂停录音','Pause recording'):audio.paused?t('回听','Play audio'):t('暂停回听','Pause playback');
  $('.play').innerHTML=icon(!live&&audio.paused?'play':'pause',21,true);
  $('.play').ariaLabel=$('.play').title=label;
  $('.play').disabled=!live&&(busy()||!duration());
  $('#status').textContent=live?t('录音中','Recording'):session?.paused&&audio.paused?t('录音已暂停','Paused'):
    clips().length?t('课堂回听','Playback'):t('尚未录音','No recording');
}
let currentLine;
function tick(){
  if(!$('#now'))return;
  $('#seek').max=extent();
  $('#seek').value=pos;
  $('#now').textContent=time(pos);
  $('#total').textContent=capturing()?'':'/ '+time(duration());
  if(capturing()){
    const timer=controls.querySelector('time');
    if(timer&&timer.textContent!==time(pos))timer.textContent=time(pos);
    panel.querySelectorAll('#pins button').forEach((pin,i)=>pin.style.left=marks[i].at/extent()*100+'%');
  }
  tint();
  const next=indexAt(pos);
  frontier=Math.max(frontier,pos);
  const part=clipAt(pos);
  const line=part?.transcript?.rows.findLast(row=>part.start+row.at<=pos+.025);
  if(cue!==next||line!==currentLine){cue=next;currentLine=line;syncCue();}
}
let activePart;
function play(){
  if(busy()||!duration())return;
  if(pos>=duration()-.005)seek(0);
  audio.play().catch(err=>{
    if(err.name!=='AbortError')notify(t('音频无法播放，请尝试下载。','Audio unavailable. Try downloading it.'));
  });
}
function seek(at){
  if(busy())return;
  pos=Math.max(0,Math.min(at,duration()));
  const part=clipAt(pos);
  if(activePart!==part){
    activePart=part;
    const rate=audio.playbackRate;
    if(part)audio.src=part.url;
    else {audio.removeAttribute('src');audio.load();}
    audio.playbackRate=rate;
  }
  if(duration())audio.currentTime=pos-(part?.start||0);
  autoFollow=true;
  tick();
  syncCue();
}
audio.addEventListener('timeupdate',()=>{
  if(busy()||!duration()||!audio.readyState)return;
  const start=activePart?.start||0;
  pos=Math.min(start+audio.currentTime,start+(activePart?.seconds||0));
  tick();
});
audio.addEventListener('play',playState);
audio.addEventListener('pause',playState);
audio.addEventListener('ended',()=>{
  if(busy())return;
  const next=clips()[activePart?clips().indexOf(activePart)+1:0];
  if(next){seek(next.start);play();return;}
  pos=duration();tick();
});
$('#seek').addEventListener('input',event=>{
  const playing=!audio.paused;
  seek(Number(event.target.value));
  if(playing&&audio.paused)play();
});
function drawWave(){
  const count=Math.min(600,Math.ceil($('#wave').clientWidth/3.5));
  if(!count)return;
  const bars=Array.from({length:count},(_,i)=>{
    const at=i*extent()/count;
    const part=capturing()&&at>=recording.start?recording:clipAt(at);
    const height=part?part.levels[Math.floor((at-part.start)/.15)]||2:2;
    return `M${i*4+1} ${22-height/2}v${height}`;
  }).join('');
  $('#wave').innerHTML=`<svg width="100%" height="44" viewBox="0 0 ${count*4} 44" preserveAspectRatio="none">
    <defs><linearGradient id="tone"><stop offset="0" stop-color="currentColor"/><stop offset="0" stop-color="currentColor" stop-opacity=".22"/></linearGradient></defs>
    <path d="${bars}" stroke="url(#tone)" stroke-width="2.1" stroke-linecap="round"/></svg>`;
  tint();
}
function tint(){
  panel.querySelectorAll('#tone stop').forEach(stop=>stop.setAttribute('offset',pos/extent()));
}
new ResizeObserver(()=>{drawWave();syncCue();}).observe(stream);
new ResizeObserver(drawWave).observe($('#wave'));
function phase(after){
  audio.pause();
  refined=after;
  tab='captions';
  autoFollow=true;
  if(dock.dataset.view==='notes')view('split');
  renderTop();
  renderPlayer();
  renderStream();
  if(after&&clips().length)enqueue(session,refineSpeech.bind(null,session));
  else notify(t('已返回实时字幕','Live captions'));
}
function view(name){
  dock.dataset.view=name;
  renderTop();
  syncCue();
}
function mark(kind){
  if(!duration()&&!capturing())return notify(t('请先开始录音','Start recording first'));
  if(capturing())pos=livePosition();
  const match=marks.find(m=>m.kind===kind&&Math.abs(m.at-pos)<.75);
  if(!match)marks.push({at:pos,kind});
  marks.sort((a,b)=>a.at-b.at);
  save();
  renderPlayer();
  renderStream();
  notify(time(pos)+'　'+(match?t('已标记','Already saved'):kind==='ask'?t('已记下疑问','Question saved'):t('已标为重点','Key point saved')));
}
const menu=$('#menu');
function popup(el,html){
  menu.innerHTML=html;
  menu.hidden=false;
  const box=el.getBoundingClientRect();
  const rect=dock.getBoundingClientRect();
  menu.style.left=Math.max(0,Math.min(rect.width-menu.offsetWidth,box.left-rect.left))+'px';
  menu.style.top=(box.bottom+menu.offsetHeight+8>rect.bottom?Math.max(0,box.top-rect.top-menu.offsetHeight-6):box.bottom-rect.top+6)+'px';
}
window.addEventListener('resize',()=>menu.hidden=true);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape')menu.hidden=true;

});
document.addEventListener('click',e=>{
  const el=e.composedPath()[0]?.closest?.('[data-act]');
  const toggle=!menu.hidden&&el?.dataset.act===menu.dataset.owner;
  menu.hidden=true;
  if(e.composedPath()[0]?.closest?.('a[download]'))return;
  if(!ctx?.canUseLecture?.()||!el||toggle||(!controls.contains(el)&&!dock.contains(el)&&el.getRootNode()!==panel))return;
  const [act,arg]=el.dataset.act.split(':');
  menu.dataset.owner=el.dataset.act;
  const n=Number(arg);
  if(busy()&&['jump','phase','play','rate'].includes(act))return notify(t('请先暂停录音再回听','Pause recording before playback'));
  switch(act){
    case 'recover':ask(el.dataset.act);break;
    case 'capture':
      if(session.paused)void startCapture(session.ai);
      else ask('capture');
      break;
    case 'dismiss':consent.close();break;
    case 'local':consent.close();void startCapture(false);break;
    case 'agree':{
      consent.close();
      const next=consent.dataset.next;
      if(next==='phase')phase(true);
      else if(next==='capture')void startCapture(true);
      else recoverSpeech(session,clips()[Number(next.split(':')[1])]);
      break;
    }
    case 'pauseMic':stopCapture(true);break;
    case 'stopMic':stopCapture(false);break;
    case 'endPaused':
      session.paused=false;
      renderTop();
      playState();
      notify(t('录音已结束，随时可以续录','Recording ended. Resume anytime.'));
      break;
    case 'cancel':cancelRequest();break;
    case 'view':if(arg==='notes')audio.pause();view(arg);break;
    case 'jump':
      if(tab==='marks'){tab='captions';renderStream();}
      if(dock.dataset.view==='notes')view('split');
      seek(n);play();break;
    case 'tab':
      tab=arg;autoFollow=true;renderStream();break;
    case 'language':
      popup(el,[['both',t('双语','Bilingual')],['original',t('仅原文','Original only')],['translation',t('仅译文','Translation only')]].map(([id,name])=>button('lang:'+id,name,language===id?'check':'')).join(''));break;
    case 'lang': language=arg;autoFollow=true;save();renderStream();break;
    case 'play':if(audio.paused)play();else audio.pause();break;
    case 'speed':popup(el,[.75,1,1.25,1.5,2].map(rate=>button('rate:'+rate,rate+'×',audio.playbackRate===rate?'check':'')).join(''));break;
    case 'rate':audio.playbackRate=n;renderPlayer();break;
    case 'phase':if(refined)phase(false);else ask('phase');break;
    case 'mark':mark(arg);break;
    case 'delete':marks.splice(n,1);save();renderPlayer();renderStream();break;
  }
});
$('#follow').onclick=()=>{autoFollow=true;syncCue();};

// Associate ink with a playback position without changing the editor's save format.
function linkKey(item){
  const page=dock.querySelector('[data-page]').value;
  const id=document.querySelector('.course-notes [data-document]').value;
  const geometry=item.getAttribute('points') || [item.getAttribute('x'),item.getAttribute('y'),item.textContent].join('/');
  return [id,page,geometry].join('|');
}
let inkStart;
function linkInk(){
  const ink=dock.querySelector('.note-ink');
  if(!ink)return;
  ink.toggleAttribute('data-replay',!!dock.querySelector('[data-mode=hand][aria-pressed=true]'));
  if(inkStart==null)return;
  let added=false;
  for(const node of ink.querySelectorAll(':scope > polyline[data-index], :scope > text[data-index]')){
    const id=linkKey(node);
    if(links[id]==null){links[id]=inkStart;added=true;}
  }
  if(added)save();
  inkStart=null;
}
function replay(at){
  if(busy())return notify(t('请先暂停录音再回听','Pause recording before playback'));
  if(!duration())return;
  if(dock.dataset.view==='notes')view('split');
  tab='captions';
  renderStream();
  seek(at);
  play();
}
let tap;
dock.addEventListener('pointerdown',event=>{
  const svg=event.target.closest('svg.note-ink');
  if(!svg)return;
  const item=event.target.closest('[data-index]');
  if(!svg.hasAttribute('data-replay')){
    inkStart=capturing()?livePosition():duration()?pos:null;
    return;
  }
  let at=item?links[linkKey(item)]:undefined;
  if(at!=null)tap={x:event.clientX,y:event.clientY,at};
},true);
dock.addEventListener('pointercancel',()=>{tap=null;inkStart=null;},true);
dock.addEventListener('pointerup',event=>{
  if(tap && Math.hypot(tap.x-event.clientX,tap.y-event.clientY)<7)replay(tap.at);
  tap=null;
  if(!dock.querySelector('[data-mode=text][aria-pressed=true]'))queueMicrotask(linkInk);
},true);
dock.addEventListener('click',event=>{
  if(event.target.closest('[data-mode]'))queueMicrotask(linkInk);
});
document.addEventListener('close',event=>{
  if(event.target.matches('[data-text-dialog]'))queueMicrotask(linkInk);
},true);

function mount(editor){
  const work=editor.querySelector('.note-work');
  dock.replaceChildren();
  for(const [name,selector] of [['toolbar','.note-toolbar'],['navigation','.note-navigation'],['pages','.note-pages-work']]){
    const part=work.querySelector(selector);
    part.slot=name;
    dock.append(part);
  }
  work.prepend(dock);
  editor.querySelector('.note-picker').append(controls);
  enUI=window.StudyBridgeI18n.getLanguage()==='en';
  renderTop();
  renderStream();
  renderPlayer();
  drawWave();
}
function unmount(){
  leaveLecture();
  menu.hidden=true;
  controls.remove();
  for(const part of [...dock.children]){
    part.removeAttribute('slot');
    dock.before(part);
  }
  dock.remove();
  dock.dataset.view='notes';
  lastPage='';
}
let lastPage='',currentEditor;
function refresh(){
  const editor=document.querySelector('#courseNotesSlot .course-notes');
  if(!editor||!ctx||ctx.isCurrent?.()===false){
    if(currentEditor){leaveLecture();menu.hidden=true;currentEditor=null;observer.disconnect();}
    return;
  }
  if(!ctx.canUseLecture?.()){
    if(dock.parentNode||currentEditor)unmount();
    currentEditor=null;
    observer.disconnect();
    return;
  }
  currentEditor=editor;
  if(editor.ariaBusy==='true')return;
  if(editor.querySelector('.note-work').hidden||!selectedNote()){leaveLecture();return;}
  selectNote(selectedNote());
  if(!editor.contains(dock)){mount(editor);lastPage='';}
  const page=editor.querySelector('[data-document]').value+'/'+editor.querySelector('[data-page]').value;
  if(page!==lastPage){
    lastPage=page;
    renderTop();
    inkStart=null;
    linkInk();
  }
}
let scheduled=false;
const observer=new MutationObserver(()=>{
  if(scheduled)return;
  scheduled=true;
  requestAnimationFrame(()=>{scheduled=false;refresh();});
});
window.StudyBridgeLecture={
  syncLevel(){if(ctx)this.connect(ctx);},
  connect(context){
    if(ctx?.userId!==context.userId){
      unmount();
      for(const target of sessions.values())for(const part of target.clips)URL.revokeObjectURL(part.url);
      sessions.clear();
      session=undefined;
      currentEditor=null;
    }
    ctx=context;
    observer.observe(document.getElementById('root'),{subtree:true,childList:true,attributes:true,attributeFilter:['aria-busy','hidden']});
    refresh();
  }
};
document.fonts.ready.then(syncCue);
})();
