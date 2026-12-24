// The real tools workspace owns the note controls, document model, and page navigation.
// Keep the view switch with the course picker. Slot native note elements into the audio panel.
(() => {
'use strict';
const template=document.getElementById('lecture-template');
const {noteId:notebook}=template.dataset;
const controls=document.createElement('div');
controls.className='lecture-controls';
const dock=document.createElement('div');
dock.className='lecture-dock';
dock.dataset.view='split';
const panel=dock.attachShadow({mode:'open'});
panel.append(template.content.cloneNode(true));
const $=selector=>panel.querySelector(selector);
const audio=$('audio');
let enUI=window.StudyBridgeI18n.getLanguage()==='en';
let requested=2, opened=false;
const sample=()=>document.querySelector('.course-notes [data-document]')?.value===notebook;
const lesson = [
  {
    "start": 0.3,
    "end": 5.4,
    "text": "Take a look at the graph. We're going to use the market for coffee as our example."
  },
  {
    "start": 5.8,
    "end": 11.7,
    "text": "The demand curve slopes downward. At a higher price, people buy fewer cups of coffee."
  },
  {
    "start": 12.1,
    "end": 18.1,
    "text": "The supply curve slopes upward. A higher price gives cafés a reason to sell more."
  },
  {
    "start": 18.5,
    "end": 24.1,
    "text": "Now look at point E, where the two curves cross. That's our market equilibrium."
  },
  {
    "start": 24.5,
    "end": 31.4,
    "text": "At four dollars a cup, the quantity demanded is exactly equal to the quantity supplied."
  },
  {
    "start": 31.9,
    "end": 38.4,
    "text": "So, how many cups change hands? Follow the dotted line down to the horizontal axis."
  },
  {
    "start": 38.9,
    "end": 45.4,
    "text": "We get a hundred cups a day. That's the equilibrium quantity. Now, suppose the price rises to five dollars."
  },
  {
    "start": 45.9,
    "end": 52.2,
    "text": "Cafés want to sell more coffee than people want to buy. We call that gap a surplus."
  },
  {
    "start": 52.6,
    "end": 59.3,
    "text": "To sell those extra cups, cafés start cutting prices. And that brings us back toward equilibrium."
  }
];
// Peak-normalized loudness of the sample in 100 ms intervals.
const waveform = [3, 2, 2, 16, 19, 23, 22, 12, 15, 15, 11, 4, 3, 2, 2, 2, 2, 2, 13, 13, 23, 21, 13, 13, 15, 19, 17, 9, 11, 15, 23, 23, 15, 8, 16, 5, 7, 29, 12, 11, 10, 3, 2, 2, 15, 24, 17, 25, 15, 9, 11, 5, 6, 3, 2, 2, 2, 2, 11, 15, 16, 23, 25, 13, 11, 18, 13, 9, 9, 17, 22, 8, 6, 16, 14, 7, 5, 3, 3, 2, 2, 2, 2, 14, 20, 9, 24, 28, 22, 4, 26, 23, 8, 5, 2, 2, 3, 14, 12, 21, 13, 25, 19, 3, 4, 16, 18, 19, 5, 20, 7, 11, 5, 22, 13, 6, 5, 2, 2, 2, 2, 10, 10, 12, 4, 15, 25, 31, 16, 15, 19, 10, 9, 15, 21, 8, 7, 18, 7, 9, 5, 2, 2, 2, 5, 8, 13, 27, 22, 11, 10, 17, 11, 8, 3, 2, 13, 9, 5, 17, 18, 7, 21, 20, 13, 3, 3, 14, 11, 16, 13, 19, 10, 13, 9, 22, 18, 13, 11, 6, 3, 2, 2, 2, 2, 14, 21, 21, 24, 15, 13, 4, 19, 14, 3, 3, 13, 12, 5, 2, 2, 2, 14, 13, 11, 12, 18, 11, 14, 24, 13, 8, 7, 22, 14, 5, 7, 3, 2, 2, 2, 2, 14, 25, 8, 24, 21, 16, 27, 17, 16, 4, 12, 11, 12, 16, 19, 10, 11, 7, 4, 2, 2, 2, 2, 2, 18, 9, 3, 17, 23, 17, 28, 25, 17, 11, 6, 19, 18, 3, 2, 2, 2, 11, 5, 6, 20, 18, 11, 14, 17, 15, 15, 20, 17, 12, 11, 5, 2, 2, 12, 10, 14, 9, 16, 19, 7, 18, 6, 16, 7, 11, 13, 6, 2, 2, 14, 22, 16, 5, 15, 21, 9, 11, 16, 5, 9, 13, 7, 21, 17, 9, 4, 2, 2, 2, 2, 2, 2, 6, 15, 24, 15, 2, 2, 2, 2, 5, 23, 19, 19, 10, 10, 21, 8, 7, 13, 14, 10, 13, 16, 15, 12, 4, 2, 2, 2, 2, 2, 2, 2, 3, 21, 27, 25, 20, 16, 18, 32, 26, 16, 15, 19, 17, 14, 6, 20, 20, 17, 9, 15, 13, 15, 16, 12, 18, 10, 14, 16, 12, 5, 6, 4, 4, 2, 2, 2, 3, 2, 14, 15, 26, 21, 12, 21, 19, 15, 17, 19, 13, 10, 15, 8, 3, 2, 5, 25, 7, 13, 16, 10, 18, 17, 14, 14, 4, 14, 11, 7, 6, 4, 2, 2, 2, 6, 16, 22, 20, 3, 7, 13, 10, 27, 15, 16, 4, 24, 20, 7, 18, 25, 15, 11, 7, 12, 13, 23, 16, 15, 17, 10, 6, 4, 3, 2, 2, 2, 2, 2, 7, 17, 3, 21, 22, 13, 11, 19, 13, 9, 9, 19, 18, 16, 22, 22, 8, 22, 14, 11, 12, 3, 3, 8, 16, 5, 12, 11, 20, 16, 20, 15, 10, 9, 21, 13, 6, 3, 2, 2, 3, 2, 16, 9, 27, 19, 27, 16, 6, 18, 18, 10, 3, 8, 14, 10, 18, 12, 9, 8, 5, 4, 2, 2, 2, 3, 2, 8, 14, 9, 24, 28, 17, 21, 12, 4, 16, 8, 16, 7, 17, 19, 5, 4, 3, 2, 11, 17, 13, 20, 10, 9, 17, 26, 12, 5, 12, 19, 15, 8, 15, 17, 6, 5, 4, 3, 2, 2, 4, 14, 16, 22, 13, 11, 16, 11, 9, 4, 18, 20, 8, 4, 10, 16, 11, 9, 7, 11, 13, 15, 9, 7, 4, 3, 2, 2, 2, 2, 2, 2, 3];
const copy = [
  ['看一下图，我们用咖啡市场举例。','请看这张图。我们以咖啡市场为例，看看价格和交易量之间的关系。','试着把纵轴读成每杯咖啡的价格，横轴读成每天的杯数。','Read the vertical axis as price per cup and the horizontal axis as cups per day.'],
  ['需求曲线向下倾斜。价格越高，人们买的咖啡就越少。','需求曲线向右下方倾斜。咖啡的单价越高，消费者愿意购买的杯数就越少。','同样的预算，每杯多花一美元，你可能就不买第二杯了。','With a fixed budget, an extra dollar per cup might make you skip your second coffee.'],
  ['供给曲线向上倾斜。价格高了，咖啡店就愿意多卖。','供给曲线向右上方倾斜。售价越高，咖啡店越有动力增加供给量。','价格上升后，多卖一杯的收入可能足以支付额外的人工成本。','At a higher price, the revenue from extra cups may cover an additional shift.'],
  ['看两条曲线相交的 E 点，这就是市场均衡。','请看供给曲线与需求曲线的交点 E。这个点表示市场达到均衡。','交点同时落在两条曲线上，说明在同一价格下，买卖双方想交易的数量相同。','E lies on both curves. At this one price, buyers and sellers agree on the number of cups.'],
  ['每杯 4 美元时，需求量正好等于供给量。','当咖啡价格为每杯 4 美元时，消费者的需求量恰好等于咖啡店的供给量。','想买的有 100 杯，想卖的也是 100 杯。这里相等的是杯数，不是价格。','Buyers want 100 cups and cafés offer 100. The equality is between quantities, measured in cups.'],
  ['那么成交多少杯？沿虚线向下看横轴。','那么，实际成交的咖啡有多少杯？从均衡点 E 沿虚线向下，在横轴上读出数量。','沿横向虚线读价格，沿竖向虚线读数量。','Trace left for price and down for quantity.'],
  ['每天 100 杯，这是均衡数量。假设现在涨到 5 美元。','每天成交 100 杯，这就是均衡数量。现在假设每杯的价格上升到 5 美元。','在 5 美元处画水平线。左侧交点是需求量，右侧交点是供给量。','Draw a horizontal line at $5. Demand is on the left and supply is on the right.'],
  ['店家想卖的比大家想买的多，这个差额叫供给过剩。','在这一价格下，咖啡店的供给量超过消费者的需求量，两者之差就是过剩量。','例如愿卖 120 杯，顾客只想买 80 杯，那么就有 40 杯卖不出去。','If cafés offer 120 cups but customers want only 80, 40 cups remain unsold.'],
  ['咖啡店开始降价来卖掉多余的咖啡，市场又回到均衡附近。','为了售出多余的咖啡，商家会开始降价，推动市场逐渐回到均衡状态。','随着降价，愿买的杯数增加，愿卖的杯数减少，差距就缩小了。','As the price falls, buyers want more and sellers offer less, so the gap narrows.']
];
// English term, course translation, ordinary rendering, source page, cue, explanation.
const terms = [
  ['demand curve','需求曲线','需求曲线',1,1,'不同价格下消费者愿意且能够购买的数量。','Quantity buyers are willing and able to purchase at each price.'],
  ['supply curve','供给曲线','供应曲线',1,2,'不同价格下生产者愿意且能够出售的数量。','Quantity offered for sale at each price.'],
  ['market equilibrium','市场均衡','市场平衡',2,3,'供给量与需求量在同一价格下相等。','Supply and demand meet at the same price.'],
  ['quantity demanded','需求量','需求数量',2,4,'特定价格对应的购买量，指需求曲线上的一个点。','The amount buyers want at one particular price.'],
  ['quantity supplied','供给量','供应数量',2,4,'特定价格对应的出售量，指供给曲线上的一个点。','The amount sellers offer at one particular price.'],
  ['equilibrium quantity','均衡数量','平衡数量',2,6,'均衡点在横轴上对应的数量。','The horizontal coordinate of the equilibrium point.'],
  ['surplus','供给过剩','盈余',3,7,'供给量大于需求量。这里说的是未售出的商品，不是利润。','More units are offered than buyers want. Here surplus means unsold units, not profit.']
];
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
// The demo and the user's microphone takes stay separate. Positions in the UI
// are offsets on one continuous timeline, even after closing the microphone.
let session, recording, timer;
const sessions=new Map();
const selectedNote=()=>document.querySelector('.course-notes [data-document]')?.value;
const duration=()=>session?.end||0;
const clips=()=>session?.clips||[];
const isDemo=()=>session?.demo;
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
// Raw speech is only sent to the companion on this Mac. Each notebook owns a
// queue so a slow final answer stays with its take, even across rapid resumes.
const captionRoot='http://127.0.0.1:'+(Number(location.port)+1);
function encodePCM(samples){
  const bytes=new Uint8Array(samples.buffer,samples.byteOffset,samples.byteLength);
  let raw='';
  for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(raw);
}
async function infer(target,path,data){
  const termsText=target.demo&&context?terms.map(([en,zh])=>en+'='+zh).join(', '):'';
  const result=await fetch(captionRoot+path,{
    method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',
    body:JSON.stringify({...data,terms:termsText}),signal:AbortSignal.timeout(30000)
  });
  if(!result.ok)throw Error('Caption service unavailable');
  const answer=await result.json();
  if(typeof answer.text!=='string'||typeof answer.translation!=='string'||
      (answer.text&&!answer.translation))throw Error('Incomplete caption');
  return answer;
}
function previousLine(target,start){
  const part=target.clips.findLast(item=>item.start<start&&item.transcript?.rows.length);
  return part?.transcript.rows.at(-1)||(target.demo?{text:lesson.at(-1).text,translation:copy.at(-1)[0]}:null);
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

// 40 ms frames, split at natural pauses or after 6.4 s. Interim hypotheses
// replace each other in place. Only final text goes to persistent storage.
function segmentSpeech(emit,live){
  let frames=[],total=0,quiet=0,voiced=0;
  function send(final){
    if(voiced>=7&&frames.length>=12){
      const pcm=new Int16Array(frames.length*640);
      frames.forEach((frame,i)=>pcm.set(frame,i*640));
      emit(pcm,(total-frames.length)*.04,final);
    }
    if(final){frames=[];quiet=voiced=0;}
  }
  return {
    push(frame){
      let energy=0;
      for(const v of frame)energy+=v*v;
      total++;
      frames.push(frame);
      if(energy/frame.length>115**2){voiced++;quiet=0;}else quiet++;
      if(!voiced&&frames.length>5)frames.shift();
      if(frames.length>=160||(quiet>=11&&frames.length>=42))send(true);
      else if(live&&(frames.length===52||frames.length===104))send(false);
    },
    flush(){send(true);},
    get length(){return total;}
  };
}
function startSpeech(task,source){
  const {target,transcript}=task;
  let latest=0;
  const segmenter=segmentSpeech((samples,at,final)=>{
    const version=++latest;
    enqueue(target,async()=>{
      if(!final&&(version!==latest||task.state!=='live'))return;
      try{
        const previous=transcript.rows.at(-1)||previousLine(target,task.start);
        const row=await infer(target,'/caption',{pcm:encodePCM(samples),...withContext(previous)});
        if(!final&&version!==latest)return;
        task.offline=false;
        task.draft=null;
        if(row.text){
          if(final)transcript.rows.push({at,...row});
          else task.draft={at,...row};
        }
      }catch{
        if(final)transcript.state='failed';
        task.offline=true;
      }
      updateCaptions(target);
    });
  },true);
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
  if(!task.segmenter?.length)return recoverSpeech(target,part);
  enqueue(target,async()=>{
    if(transcript.state==='pending')transcript.state='done';
    await persistTranscript(part);
    updateCaptions(target);
  });
}
// A reload may interrupt the final in-flight request. Rebuild from the saved
// audio and swap in the new rows only when the entire take has succeeded.
function recoverSpeech(target,part){
  if(part.recovering)return;
  part.recovering=true;
  part.transcript??={rows:[]};
  part.transcript.state='pending';
  updateCaptions(target);
  return enqueue(target,async()=>{
    try{
      const ctx=new OfflineAudioContext(1,1,16000);
      const decoded=await ctx.decodeAudioData(await part.blob.arrayBuffer());
      const samples=decoded.getChannelData(0);
      const rows=[],chunks=[];
      const segmenter=segmentSpeech((pcm,at)=>chunks.push({pcm,at}),false);
      for(let i=0;i<samples.length;i+=640){
        const frame=new Int16Array(640);
        for(let j=0;j<640&&i+j<samples.length;j++)frame[j]=Math.round(Math.max(-1,Math.min(1,samples[i+j]))*32767);
        segmenter.push(frame);
      }
      segmenter.flush();
      for(const {pcm,at} of chunks){
        const previous=rows.at(-1)||previousLine(target,part.start);
        const row=await infer(target,'/caption',{pcm:encodePCM(pcm),...withContext(previous)});
        if(row.text)rows.push({at,...row});
      }
      part.transcript={rows,state:'done'};
    }catch{part.transcript.state='failed';}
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
  if(!id||session?.id===id)return;
  leaveLecture();
  $('#toast').hidden=true;
  const demo=id===notebook;
  // The preview server seeds a new sample ID on each restart.
  const key=demo?'sample':id;
  if(!sessions.has(key)){
    const target={id,key,demo,clips:[],end:demo?60:0,loading:true,paused:false};
    sessions.set(key,target);
    localStore('readonly',store=>store.index('note').getAll(key)).then(takes=>{
      for(const take of takes.sort((a,b)=>a.created-b.created)){
        const part=attachTake(target,take);
        if(take.transcript?.state==='pending')recoverSpeech(target,part);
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
  marks=demo?saved.marks||[{kind:'star',at:6},{kind:'ask',at:19}]:saved.notes?.[id]||[];
  tab='captions';
  refined=false;
  autoFollow=true;
  frontier=demo?28:0;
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
    return t('未获麦克风权限。请允许访问，或在 Chrome 中打开本机预览。','Allow microphone access or open the preview in Chrome.');
  }
  if(err.name==='NotFoundError')return t('未找到麦克风，请连接后重试。','Connect a microphone and try again.');
  return t('麦克风不可用，请检查输入设备或在 Chrome 中打开。','Check your microphone or open the preview in Chrome.');
}
async function startCapture(){
  if(busy()||!session||session.loading)return;
  if(!window.MediaRecorder||!navigator.mediaDevices?.getUserMedia){
    notify(microphoneError({}),6500);
    return;
  }
  audio.pause();
  const task={target:session,start:duration(),state:'waiting',chunks:[],levels:[],transcript:{rows:[],state:'pending'}};
  recording=task;
  renderTop();
  renderPlayer();
  try {
    const input=await navigator.mediaDevices.getUserMedia({audio:true});
    task.input=input;
    if(recording!==task||!dock.isConnected||selectedNote()!==task.target.id){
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
      startSpeech(task,source);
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
    notify(t('录音中 · 本机生成双语字幕','Recording · Local bilingual captions'));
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
const key = 'sb.classroom.preview.2';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(key) || '{}'); }
catch { /* The preview can also run without browser storage. */ }
let {context=true,language='both',marks=[{kind:'star',at:6},{kind:'ask',at:19}],
  links={}} = saved;
// Keep previously revealed captions visible when replaying an earlier phrase.
let tab='captions', refined=false, pos=28, frontier=pos, cue=indexAt(pos);
let selectedTerm=-1, autoFollow=true;
function save(){
  if(isDemo())saved.marks=marks;
  else if(session)(saved.notes??={})[session.id]=marks;
  try { localStorage.setItem(key,JSON.stringify({language,context,marks:saved.marks,notes:saved.notes,links})); }
  catch { notify(t('本机存储空间不足','Local storage is full')); }
}
let notice;
function notify(message,delay=2500){
  $('#toast').textContent=message;
  $('#toast').hidden=false;
  clearTimeout(notice);
  notice=setTimeout(()=>$('#toast').hidden=true,delay);
}
const pageTimes=[5.8,18.5,45.9];
const noteTimes=[12.1,24.5,52.6];
function renderTop(){
  const view=dock.dataset.view;
  const at=pageTimes[Number(dock.querySelector('[data-page]')?.value)-1];
  const pageAudio=dock.querySelector('.page-audio');
  if(pageAudio){
    pageAudio.hidden=!sample()||at==null;
    pageAudio.disabled=busy();
    pageAudio.dataset.act='jump:'+at;
    pageAudio.innerHTML=icon('sound',14)+(at==null?'':time(at));
  }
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
        !busy()&&(isDemo()||clips().length)?button('phase',refined?t('返回课堂','Back to class'):t('课后精翻','Refined'),refined?'left':'refine','phase'):''}
    </div>`;
  for(const item of controls.querySelectorAll('nav button')){
    item.setAttribute('aria-pressed',String(item.dataset.act==='view:'+view));
  }
  if(focus)controls.querySelector('[aria-pressed=true]').focus({preventScroll:true});
}
function showPage(n){
  const editor=dock.closest('.course-notes');
  if(!sample()){
    const select=editor.querySelector('[data-document]');
    if(![...select.options].some(o=>o.value===notebook)){
      notify(t('请先返回微观经济学','Return to Microeconomics first'));
      return;
    }
    requested=n;
    select.value=notebook;
    select.dispatchEvent(new Event('change',{bubbles:true}));
    return;
  }
  editor.querySelector('[data-page-number="'+n+'"]')?.click();
}
function indexAt(at){
  const offset=isDemo()?lesson.length:0;
  if(capturing()&&at>=recording.start)return offset+clips().length;
  const part=clipAt(at);
  if(part)return offset+clips().indexOf(part);
  if(!isDemo())return -1;
  return Math.max(0,lesson.findLastIndex(line=>line.start<=at+.025));
}
function langLabel(){
  return {both:t('双语','Bilingual'),original:t('原文','Original'),translation:t('译文','Translation')}[language];
}
function renderTabs(){
  $('#tabs').innerHTML=[
    ['captions',refined?t('课后精翻','Refined'):t('实时字幕','Live captions')],
    ['marks',t('标记','Marks')+' '+marks.length],...(isDemo()?[['terms',t('课件术语','Glossary')]]:[])
  ].map(([id,name])=>button('tab:'+id,name,'',tab===id?'selected':'')).join('')+
    (tab==='terms'?button('context',context?t('已参考','On'):t('未参考','Off'),context?'check':'','dropdown'):
    button('language',langLabel(),'down','dropdown'));
}
const stream=$('#stream');
function transcript(i){
  let original=lesson[i].text, translated=copy[i][Number(refined)];
  terms.forEach(([term,preferred,plain],id)=>{
    if(!context){
      translated=translated.replaceAll(preferred,plain);
      if(i===7 && refined)translated=translated.replace('过剩量','盈余');
      return;
    }
    const link=word=>`<button class="term" data-act="term:${id}">${word}</button>`;
    original=original.replace(new RegExp(term,'i'),link);
    // Keep punctuation next to a clickable term even on a narrow tablet panel.
    translated=translated.replace(new RegExp(preferred+'[。，]?'),link);
  });
  return `${language==='translation'?'':`<div class="original">${original}</div>`}
    ${language==='original'?'':`<div class="translation">${translated}</div>`}`;
}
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
    const lines=part.draft?[...rows,part.draft]:rows;
    let status='',action='';
    if(!live){
      const format=part.blob.type.includes('mp4')?'m4a':part.blob.type.includes('ogg')?'ogg':'webm';
      action=`<a download="lecture-${i+1}.${format}" href="${part.url}">${t('下载','Download')}</a>`;
      if(!state||state==='failed'){
        status=t('字幕未完成','Captions incomplete');
        action=button('recover:'+i,t('补转字幕','Transcribe'))+action;
      }else if(state==='pending')status=t('正在整理字幕…','Finalizing…');
      else if(!lines.length)status=t('未识别到清晰语音','No clear speech');
      else if(refined&&rows.some(row=>!row.refined))status=session.refining?t('精翻中…','Refining…'):t('实时译文','Live translation');
      if(part.volatile)status=t('未保存，请下载','Unsaved · Download now');
    }else if(part.offline)status=t('字幕暂不可用，录音继续','Captions unavailable · Still recording');
    else if(!lines.length)status=t('聆听中…','Listening…');
    const head=`<div class="take">${stamp(part.start,live?'':icon('play',13))}
      <span>${live?t('正在录音','Recording'):t('本机录音','Local audio')+' '+(i+1)}</span>
      <small role="status">${status}</small>${action}</div>`;
    return head+lines.map(row=>{
      const at=part.start+row.at;
      return `<div class="cue local-line${row===part.draft?' interim':''}" data-at="${at}" data-act="jump:${at}">
        ${stamp(at)}<div>${bilingual(row)}</div></div>`;
    }).join('');
  }).join('')||(!isDemo()?`<p class="empty">${t('点击「开始录音」，在本机生成双语字幕。','Start recording for bilingual captions on this Mac.')}</p>`:'');
}
function renderStream(){
  renderTabs();
  if(tab==='captions'){
    stream.innerHTML=`<div class="transcript ${language}">${(isDemo()?lesson:[]).map(({start},i)=>{
      const signs=marks.filter(m=>indexAt(m.at)===i).map(m=>m.kind);
      return `<div class="cue" data-line="${i}" data-act="jump:${start}" ${!refined&&i>indexAt(frontier)?'hidden':''}>
        ${stamp(start,[...new Set(signs)].map(k=>icon(k,14,k==='star')).join(''))}<div>${transcript(i)}</div></div>`;
    }).join('')}${recordedRows()}</div>`;
  }else if(tab==='marks'){
    stream.innerHTML=`<div class="marks ${language}">${marks.length?marks.map(({at,kind},idx)=>{
      const i=indexAt(at);
      if(!isDemo()||at>=60){
        const part=clipAt(at);
        const row=part?.transcript?.rows.findLast(line=>part.start+line.at<=at+.04);
        return `<section><div>${icon(kind,16)}<b>${kind==='star'?t('重点','Key point'):t('没听懂','Question')}</b>${stamp(at,icon('play',13))}${button('delete:'+idx,'','x','',t('删除标记','Remove mark'))}</div>${row?bilingual(row):t('本机录音','Local recording')}</section>`;
      }
      return `<section><div>${icon(kind,16,kind==='star')}<b>${kind==='star'?t('重点','Key point'):t('没听懂','Question')}</b>
        ${stamp(at,icon('play',13))}${button('delete:'+idx,'','x','',t('删除标记','Remove mark'))}</div>
        ${transcript(i)}
        <details ${kind==='ask'?'open':''}><summary>${t('AI 讲解示例','Sample AI explanation')}</summary>${copy[i][enUI?3:2]}</details>
        ${button('source:'+ (i<3?1:i<7?2:3),t('查看课件','Show slide'),'book')}</section>`;
    }).join(''):t('播放时点「重点」或「没听懂」，在这里回听。','Mark a moment during playback to revisit it here.')}</div>`;
  }else{
    stream.innerHTML=`<div class="glossary"><p>${icon('book',16)}${t('供给与需求.pdf · 课堂译法','Supply and Demand.pdf · Course terms')}</p>
      ${terms.map(([term,preferred,plain,n,i,zh,en],idx)=>`<section class="${selectedTerm===idx?'chosen':''}" id="def${idx}">
        <strong>${term}</strong><b>${preferred}</b>
        <p>${t(zh,en)}</p>
        ${preferred!==plain?`<small>${t('通用译法','General')}　${plain}　→　${preferred}</small>`:''}
        <div>${button('source:'+n,t('课件第 '+n+' 页','Slide '+n),'link')}${stamp(lesson[i].start,icon('play',13))}</div></section>`).join('')}</div>`;
  }
  stream.style.paddingBottom='';
  stream.scrollTop=0;
  syncCue();
  if(tab==='terms'&&selectedTerm>=0)$('#def'+selectedTerm).scrollIntoView({block:'nearest'});
}
function syncCue(){
  if(tab!=='captions'){ $('#follow').hidden=true; return; }
  panel.querySelectorAll('.cue[data-line]').forEach((el,i)=>{
    el.hidden=!refined&&i>indexAt(frontier);
    el.classList.toggle('current',cue===i);
  });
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
    clips().length?t('课堂回听','Playback'):isDemo()?t('录音演示','Demo audio'):t('尚未录音','No recording');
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
    audio.src=part?.url||'/lecture.m4a';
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
  pos=Math.min(start+audio.currentTime,start+(activePart?.seconds||60));
  tick();
});
audio.addEventListener('play',playState);
audio.addEventListener('pause',playState);
audio.addEventListener('ended',()=>{
  if(busy())return;
  const next=clips()[activePart?clips().indexOf(activePart)+1:0];
  if(next){seek(next.start);play();return;}
  pos=duration();tick();
  if(!refined&&!clips().length&&isDemo())phase(true);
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
    const height=part?part.levels[Math.floor((at-part.start)/.15)]||2:isDemo()?waveform[Math.floor(at*10)]||2:2;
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
  else notify(after?t('课后精翻 · 完整示例','Refined translation · Full sample'):t('已返回实时字幕','Live captions'));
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
  if(!el||toggle||(!controls.contains(el)&&!dock.contains(el)&&el.getRootNode()!==panel))return;
  const [act,arg]=el.dataset.act.split(':');
  menu.dataset.owner=el.dataset.act;
  const n=Number(arg);
  if(busy()&&['jump','phase','play','rate'].includes(act))return notify(t('请先暂停录音再回听','Pause recording before playback'));
  switch(act){
    case 'recover':if(clips()[n])recoverSpeech(session,clips()[n]);break;
    case 'capture':void startCapture();break;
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
    case 'source':
      if(dock.dataset.view==='record')view('split');
      showPage(n);break;
    case 'jump':
      if(tab==='terms'){tab='captions';renderStream();}
      if(dock.dataset.view==='notes')view('split');
      seek(n);play();break;
    case 'tab':
      tab=arg;selectedTerm=-1;autoFollow=true;renderStream();break;
    case 'term':
      tab='terms';selectedTerm=n;renderStream();break;
    case 'context':
      context=!context;save();renderStream();
      notify(context?t('字幕与精翻已参考课件','Using course terms'):t('已改用通用译法','Using general translations'));break;
    case 'language':
      popup(el,[['both',t('双语','Bilingual')],['original',t('仅原文','Original only')],['translation',t('仅译文','Translation only')]].map(([id,name])=>button('lang:'+id,name,language===id?'check':'')).join(''));break;
    case 'lang': language=arg;autoFollow=true;save();renderStream();break;
    case 'play':if(audio.paused)play();else audio.pause();break;
    case 'speed':popup(el,[.75,1,1.25,1.5,2].map(rate=>button('rate:'+rate,rate+'×',audio.playbackRate===rate?'check':'')).join(''));break;
    case 'rate':audio.playbackRate=n;renderPlayer();break;
    case 'phase':phase(!refined);break;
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
  dock.toggleAttribute('data-sample',sample()&&Number(dock.querySelector('[data-page]').value)<=3);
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
  const bounds=svg.getBoundingClientRect();
  const x=(event.clientX-bounds.left)/bounds.width,y=(event.clientY-bounds.top)/bounds.height;
  const page=Number(dock.querySelector('[data-page]').value)-1;
  if(!svg.hasAttribute('data-replay')){
    inkStart=capturing()?livePosition():duration()?pos:null;
    return;
  }
  let at=item?links[linkKey(item)]:undefined;
  if(sample()&&!item&&page<3){
    if(y>.87)at=noteTimes[page];
    else if(x>.36&&x<.93&&y>.43&&y<.7)at=pageTimes[page];
  }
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
  for(const [name,selector] of [['toolbar','.note-toolbar'],['navigation','.note-navigation'],['pages','.note-pages-work']]){
    const part=work.querySelector(selector);
    part.slot=name;
    dock.append(part);
  }
  work.prepend(dock);
  const pageAudio=document.createElement('button');
  pageAudio.className='page-audio';
  pageAudio.title=pageAudio.ariaLabel=t('从本页开始回听','Replay this page');
  dock.querySelector('.note-navigation [data-note=next]').after(pageAudio);
  editor.querySelector('.note-picker').append(controls);
  enUI=window.StudyBridgeI18n.getLanguage()==='en';
  renderTop();
  renderStream();
  renderPlayer();
  drawWave();
}
let lastPage='',currentEditor;
function refresh(){
  const editor=document.querySelector('#courseNotesSlot .course-notes');
  if(!editor){
    if(currentEditor){leaveLecture();menu.hidden=true;currentEditor=null;}
    return;
  }
  currentEditor=editor;
  const status=editor.querySelector('[role=status]');
  if(status?.textContent.match(/^(已保存到云端|Saved to cloud)$/)){
    status.textContent=t('已保存在本机示例中','Saved in the local demo');
    status.setAttribute('data-local','');
  }else if(!status?.textContent.match(/^(已保存在本机示例中|Saved in the local demo)$/)){
    status?.removeAttribute('data-local');
  }
  if(editor.ariaBusy==='true')return;
  if(!opened){
    const select=editor.querySelector('[data-document]');
    if(![...select.options].some(o=>o.value===notebook))return;
    opened=true;
    select.value=notebook;
    select.dispatchEvent(new Event('change',{bubbles:true}));
    return;
  }
  if(editor.querySelector('.note-work').hidden){leaveLecture();return;}
  selectNote(selectedNote());
  if(!editor.contains(dock)){mount(editor);lastPage='';}
  if(requested&&sample()&&dock.querySelector('[data-page-number="2"]')){
    const n=requested;
    requested=0;
    const pages=dock.querySelector('[data-note=pages]');
    if(pages.getAttribute('aria-expanded')==='true'&&dock.clientWidth<1100)pages.click();
    dock.querySelector('[data-mode=hand]').click();
    dock.querySelector('.note-ink').blur();
    showPage(n);
    return;
  }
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
observer.observe(document.getElementById('root'),{subtree:true,childList:true,attributes:true,attributeFilter:['aria-busy','hidden']});
refresh();
document.fonts.ready.then(syncCue);
})();
