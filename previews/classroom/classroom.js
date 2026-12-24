'use strict';
const $ = selector => document.querySelector(selector);
const audio = $('audio');
const root = document.documentElement;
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
  note:'M5 3h11l3 3v15H5z M8 10h8M8 14h6M8 6h3',
  split:'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1M12 4v16',
  sound:'M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4',
  down:'M6 9l6 6 6-6',left:'M14 6l-6 6 6 6',right:'M10 6l6 6-6 6',
  more:'M5 12h.1M12 12h.1M19 12h.1',check:'M5 12l5 5 9-10',
  play:'M7 4.8v14.4L19 12Z',pause:'M7 5h3v14H7zM14 5h3v14h-3z',
  star:'M12 2.8l2.95 6 6.6.96-4.78 4.65 1.14 6.57L12 17.9 6.09 21l1.13-6.59-4.78-4.65 6.6-.96Z',
  ask:'M21.4 12a9.4 9.4 0 1 1-18.8 0 9.4 9.4 0 1 1 18.8 0 M9.35 9a2.7 2.7 0 1 1 4.2 2.3Q12 12.2 12 14M12 17h.01',
  mouse:'M5 3l15 10-7 1-3 7Z',
  pen:'M4 20l1.5-5L17 3.5q1.5-1.5 3.5.5 1 1-.5 2.5L9 18zM14.5 6l3.5 3.5M6 14l3.5 3.5',
  highlight:'M10 17l-5-5L15 2l6 6-10 10zM6 13l-3 5 5-2M3 21h17',
  erase:'M3 15l11-12q1-1 2 0l5 5q1 1 0 2L11 21H8zM8 10l8 6M11 21h10',
  type:'M4 8V5h16v3M12 5v15M9 20h6',
  undo:'M9 6L3 12l6 6M3 12h11q6 0 6 6',redo:'M15 6l6 6-6 6M21 12H10q-6 0-6 6',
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
const escapeText = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const time = t => t>=60?'01:00':'00:'+String(Math.floor(t)).padStart(2,'0');
const t = (zh,en) => enUI ? en : zh;
const key = 'sb.classroom.preview.1';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(key) || '{}'); }
catch { /* The preview can also run without browser storage. */ }
let {enUI=false,dark=false,context=true,language='both',marks=[{kind:'star',at:6},{kind:'ask',at:19}],
  pages=[[],[],[]]} = saved;
// Keep previously revealed captions visible when replaying an earlier phrase.
let page=2, tool='mouse', tab='captions', refined=false, pos=28, frontier=pos, cue=indexAt(pos);
let history=[], future=[], draft=null, selectedTerm=-1, autoFollow=true;
function save(){
  try { localStorage.setItem(key,JSON.stringify({enUI,dark,language,context,marks,pages})); }
  catch { notify(t('本机存储空间不足','Local storage is full')); }
}
let notice;
function notify(message){
  $('#toast').textContent=message;
  $('#toast').hidden=false;
  clearTimeout(notice);
  notice=setTimeout(()=>$('#toast').hidden=true,2200);
}
function renderTop(){
  root.lang=enUI?'en':'zh-CN';
  root.dataset.sbMode=dark?'dark':'light';
  document.title=t('课堂录音','Lecture recording')+' · StudyBridge';
  const view=document.body.dataset.view;
  $('#top').innerHTML=`<div class="brand"><img src="/brand/book-bridge-monochrome.svg" alt=""><b>StudyBridge</b><i></i>${button('library',t('微观经济学','Microeconomics'),'down','course')}</div>
    <nav>${[['notes',t('笔记','Notes'),'note'],['split',t('并排','Split'),'split'],['record',t('录音','Audio'),'sound']].map(([id,name,svg])=>button('view:'+id,name,svg,id===view?'on':'')).join('')}</nav>
    <div class="options">${button('phase',refined?t('返回课堂','Back to class'):t('课后精翻','Refined translation'),refined?'left':'refine','phase')}
    ${button('settings','','more','',t('显示设置与演示说明','Display and demo details'))}</div>`;
}
function renderTools(){
  $('#tools').innerHTML=[
    ['mouse','选择与回听','Select and replay'],['pen','书写','Pen'],['highlight','荧光笔','Highlighter'],
    ['erase','橡皮擦','Eraser'],['type','添加文字','Add text'],['undo','撤销','Undo'],['redo','重做','Redo']
  ].map(([id,zh,en])=>(id==='undo'?'<i></i>':'')+button('tool:'+id,'',id,id===tool?'on':'',t(zh,en),
    id==='undo'?!history.length:id==='redo'?!future.length:false)).join('');
  $('#paper').dataset.tool=tool;
}
function renderNoteBar(){
  $('#notebar').innerHTML=`${icon('note',17)}<b>${t('第三讲 · 供给与需求','Lecture 03 · Supply and Demand')}</b>
    ${button('pageList','','down','',t('课件目录','Slide index'))}
    ${button('jump:'+pageTimes[page-1],time(pageTimes[page-1]),'sound','slide-replay',t('从本页开始回听','Play from this slide'))}
    <div class="pages">
    ${button('prev','','left','',t('上一页','Previous page'),page===1)}
    <button data-act="pageList">${page} <em>/</em> 3</button>
    ${button('next','','right','',t('下一页','Next page'),page===3)}</div>`;
}
const titles=['Supply and Demand','Market Equilibrium','Market Surplus'];
const pageTimes=[5.8,18.5,45.9];
const noteTimes=[12.1,24.5,52.6];
const equations=['P ↑   Qs ↑', 'Qd = Qs', 'Qs > Qd'];
function renderPaper(){
  renderNoteBar();
  const p=page-1;
  const annotation=[t('价格上升，供给量增加','Higher price, more sold'),t('需求量 = 供给量','100 cups per day'),t('供给过剩 → 降价','Surplus → lower prices')][p];
  const chinese=['供给与需求','市场均衡','供给过剩'][p];
  $('#paper').innerHTML=`
    <svg id="chart" viewBox="0 0 720 590" xmlns="http://www.w3.org/2000/svg">
      <g class="smallcaps"><text x="53" y="48">ECON 101　 /　 LECTURE 03</text><text x="667" y="48" text-anchor="end">0${page}</text></g>
      <text x="51" y="116" class="headline">${titles[p]}</text>
      <text x="54" y="152" class="subhead">${chinese}</text>
      <path d="M54 178H666" class="hairline"/>
      <g class="graph" fill="none" stroke="currentColor" stroke-linejoin="round">
        <path d="M123 218v259h468m-474-251 6-9 6 9m454 245 9 6-9 6" stroke-width="1.5"/>
        <path d="M123 350H338V477" stroke-dasharray="5 5" opacity=".55"/>
        <path d="M163 252L513 448" stroke-width="3.4"/>
        <path d="M163 448L513 252" stroke-width="3.4" opacity=".51"/>
        <circle cx="338" cy="350" r="5.5" fill="currentColor"/>
        ${page===3?'<path d="M123 294H438" stroke-dasharray="5 4"/><path d="M238 294H438" stroke-width="4"/>':''}
      </g>
      <g class="ticks">
        <text x="107" y="356" text-anchor="end">$4</text><text x="338" y="502" text-anchor="middle">100</text>
        <text x="109" y="499">0</text>
        <text x="109" y="211" text-anchor="end">Price</text><text x="597" y="501" text-anchor="end">Quantity</text>
        ${page===3?'<text x="107" y="300" text-anchor="end">$5</text>':''}
      </g>
      <g class="axis"><text x="331" y="320">E</text><text x="528" y="454">D</text><text x="528" y="257">S</text></g>
      <g class="hand jump" role="button" tabindex="0" data-act="jump:${pageTimes[p]}" aria-label="${t('回听课件','Replay slide')} ${time(pageTimes[p])}">
        <title>${t('回听','Replay')} · ${time(pageTimes[p])}</title>
        <g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
          ${page===2?'<path d="M363 331c-15-11-58 0-56 20s47 25 60 3c11-20-16-27-32-25"/><path d="M466 358q-52 29-92 5l14-1m-14 1 9 11"/>':
            page===1?'<path d="M520 275Q480 303 427 316m9-10-9 10 15 1"/>':'<path d="M232 291q89-26 212-2M469 346q21-33-27-48l7 11m-7-11 13-1"/>'}
        </g>
        <circle cx="338" cy="350" r="33" fill="transparent"/>
        <rect x="463" y="305" width="205" height="76" fill="transparent"/>
        <text x="475" y="354" transform="rotate(-6 475 354)">${['Supply','Equilibrium','Surplus'][p]}</text>
      </g>
      <g class="jump" role="button" tabindex="0" data-act="jump:${noteTimes[p]}" aria-label="${t('回听笔记','Replay note')} ${time(noteTimes[p])}">
        <rect x="85" y="523" width="530" height="62" fill="transparent"/>
        <path d="M108 566q65-7 134-5" fill="none" stroke="currentColor" stroke-width="9" opacity=".11"/>
        <text x="112" y="563" class="hand" transform="rotate(-3 112 563)">${equations[p]}</text>
        <text x="263" y="559" class="annotation">${annotation}</text>
        <g transform="translate(551 536)" class="badge"><rect width="79" height="30" rx="15"/><path d="M13 10l8 5-8 5z"/><text x="28" y="20">${time(noteTimes[p])}</text></g>
      </g>
      <g id="ink"></g>
    </svg>
    <div class="writing"><div>${icon('pen',15)}${t('随堂笔记','Class notes')}</div><div id="entries"></div>
      <form id="entry"><input maxlength="300" aria-label="${t('随堂笔记','Class notes')}" placeholder="${t('写下想法，回车关联当前录音…','Write a note and press Enter to link the audio…')}"><button aria-label="${t('保存笔记','Save note')}">${icon('check',16)}</button></form>
    </div>`;
  renderTools();
  renderEdits();
  $('.writing').hidden=!unsent[p]&&!pages[p].some(item=>item.text);
}
function renderEdits(){
  const list=pages[page-1];
  $('#ink').innerHTML=list.map((item,i)=>item.path?`<g data-stroke="${i}" data-act="jump:${item.at}">
    <title>${t('回听','Replay')} ${time(item.at)}</title><path stroke="transparent" stroke-width="16" d="${item.path}"/>
    <path stroke="currentColor" opacity="${item.marker ? .18 : 1}" stroke-width="${item.marker?18:2.5}" d="${item.path}"/></g>`:'').join('');
  $('#entries').innerHTML=list.map((item,i)=>item.text?`<div><button data-act="jump:${item.at}">${icon('play',13)}${time(item.at)}　${escapeText(item.text)}</button>
  ${button('remove:'+i,'','x','',t('删除','Delete'))}</div>`:'').join('');
}
function applyEdit(next){
  history.push({page,items:pages[page-1]});
  future=[];
  pages[page-1]=next;
  renderEdits();
  renderTools();
  save();
}
function undo(from,to){
  const state=from.pop();
  if(!state)return;
  to.push({page:state.page,items:pages[state.page-1]});
  pages[state.page-1]=state.items;
  showPage(state.page);
  save();
}
const desk=$('#desk');
const unsent=['','',''];
function showPage(n){
  page=n;
  renderPaper();
  $('#entry input').value=unsent[n-1];
  desk.scrollTop=0;
}
desk.addEventListener('input',e=>unsent[page-1]=e.target.value);
desk.addEventListener('submit',e=>{
  e.preventDefault();
  const field=$('#entry input');
  if(!field.value.trim())return;
  applyEdit([...pages[page-1],{at:pos,text:field.value.trim()}]);
  unsent[page-1]=field.value='';
  desk.scrollTop=desk.scrollHeight;
});
function point(e){
  const pt=new DOMPoint(e.clientX,e.clientY).matrixTransform($('#chart').getScreenCTM().inverse());
  return Math.round(pt.x)+' '+Math.round(pt.y);
}
desk.addEventListener('pointerdown',e=>{
  if(draft || !e.target.closest('#chart') || e.button!==0)return;
  if(tool==='erase'){
    const stroke=e.target.closest('[data-stroke]');
    if(stroke)applyEdit(pages[page-1].filter((_,i)=>i!==Number(stroke.dataset.stroke)));
    return;
  }
  if(!['pen','highlight'].includes(tool))return;
  desk.setPointerCapture(e.pointerId);
  const line=document.createElementNS('http://www.w3.org/2000/svg','path');
  draft={line,id:e.pointerId,at:pos,path:'M'+point(e)+'l.1 .1',marker:tool==='highlight'};
  line.setAttribute('stroke','currentColor');
  line.setAttribute('stroke-width',draft.marker?18:2.5);
  line.setAttribute('opacity',draft.marker ? .18 : 1);
  $('#ink').append(line);
});
desk.addEventListener('pointermove',e=>{
  if(e.pointerId!==draft?.id)return;
  draft.path+='L'+point(e);
  draft.line.setAttribute('d',draft.path);
});
desk.addEventListener('lostpointercapture',e=>{
  if(e.pointerId!==draft?.id)return;
  const {at,path,marker}=draft;
  draft=null;
  applyEdit([...pages[page-1],{at,path,marker}]);
});
function indexAt(at){
  return Math.max(0,lesson.findLastIndex(line=>line.start<=at+.025));
}
function langLabel(){
  return {both:t('双语','Bilingual'),original:t('原文','Original'),translation:t('译文','Translation')}[language];
}
function renderTabs(){
  $('#tabs').innerHTML=[
    ['captions',refined?t('课后精翻','Refined'):t('实时字幕','Live captions')],
    ['marks',t('标记','Marks')+' '+marks.length],['terms',t('课件术语','Glossary')]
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
    translated=translated.replace(preferred,link);
  });
  return `${language==='translation'?'':`<div class="original">${original}</div>`}
    ${language==='original'?'':`<div class="translation">${translated}</div>`}`;
}
function stamp(at,svg=''){
  return `<button class="stamp" data-act="jump:${at}" title="${t('回听','Replay')}">${time(at)}${svg}</button>`;
}
function renderStream(){
  renderTabs();
  if(tab==='captions'){
    stream.innerHTML=`<div class="transcript ${language}">${lesson.map(({start},i)=>{
      const signs=marks.filter(m=>indexAt(m.at)===i).map(m=>m.kind);
      return `<div class="cue" data-line="${i}" data-act="jump:${start}" ${!refined&&i>indexAt(frontier)?'hidden':''}>
        ${stamp(start,[...new Set(signs)].map(k=>icon(k,14,k==='star')).join(''))}<div>${transcript(i)}</div></div>`;
    }).join('')}</div>`;
  }else if(tab==='marks'){
    stream.innerHTML=`<div class="marks ${language}">${marks.length?marks.map(({at,kind},idx)=>{
      const i=indexAt(at);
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
  stream.scrollTop=0;
  syncCue();
  if(tab==='terms'&&selectedTerm>=0)$('#def'+selectedTerm).scrollIntoView({block:'nearest'});
}
function syncCue(){
  if(tab!=='captions'){ $('#follow').hidden=true; return; }
  document.querySelectorAll('.cue').forEach((el,i)=>{
    el.hidden=!refined&&i>indexAt(frontier);
    el.classList.toggle('current',cue===i);
  });
  if(autoFollow){
    const row=$('.current');
    const available=stream.clientHeight-row.offsetHeight;
    if(refined||cue<indexAt(frontier)){
      stream.scrollTop=row.offsetTop-available*.45;
    }else{
      let first=row;
      while(first.previousElementSibling&&row.offsetTop-first.previousElementSibling.offsetTop<available-10){
        first=first.previousElementSibling;
      }
      stream.scrollTop=Math.max(0,first.offsetTop-12);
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
  $('#transport').innerHTML=`<button class="play" data-act="play"></button>
    <div><b id="status"></b><div class="counter"><span id="now"></span> / 01:00</div></div>
    ${button('speed',audio.playbackRate+'×','', 'speed', t('播放速度','Speed'))}`;
  $('#actions').innerHTML=button('mark:star',t('重点','Key point'),'star')+
    button('mark:ask',t('没听懂','Question'),'ask')+
    (refined?'':`<i></i>${button('finish',t('结束','Finish'),'','finish')}`);
  $('#seek').ariaLabel=t('播放位置','Playback position');
  $('#follow').innerHTML=icon('arrow',14)+t('跟随字幕','Follow captions');
  $('#pins').innerHTML=marks.map(({kind,at})=>`<button title="${time(at)}" data-act="jump:${at}" style="left:${at/60*100}%">${icon(kind,13,kind==='star')}</button>`).join('');
  playState();
  tick();
}
function playState(){
  const label=audio.paused?t('播放示例','Play sample'):t('暂停','Pause');
  $('.play').innerHTML=icon(audio.paused?'play':'pause',21,true);
  $('.play').ariaLabel=$('.play').title=label;
  $('#status').textContent=refined?t('课后回听','Review'):t('录音演示','Demo audio');
}
function tick(){
  $('#seek').value=pos;
  $('#now').textContent=time(pos);
  tint();
  const next=indexAt(pos);
  frontier=Math.max(frontier,pos);
  if(cue!==next){cue=next;syncCue();}
}
function play(){
  if(pos>=59.98)seek(0);
  audio.play().catch(()=>notify(t('示例音频暂时无法播放','Sample unavailable')));
}
function seek(at){
  pos=audio.currentTime=at;
  autoFollow=true;
  tick();
  syncCue();
}
audio.addEventListener('loadedmetadata',()=>audio.currentTime=pos);
audio.addEventListener('timeupdate',()=>{pos=Math.min(audio.currentTime,60);tick();});
audio.addEventListener('play',playState);
audio.addEventListener('pause',playState);
audio.addEventListener('ended',()=>{if(!refined)phase(true);});
$('#seek').addEventListener('input',e=>seek(Number(e.target.value)));
function drawWave(){
  const count=Math.min(600,Math.ceil($('#wave').clientWidth/3.5));
  if(!count)return;
  const bars=Array.from({length:count},(_,i)=>{
    const height=waveform[Math.floor(i*600/count)];
    return `M${i*4+1} ${22-height/2}v${height}`;
  }).join('');
  $('#wave').innerHTML=`<svg width="100%" height="44" viewBox="0 0 ${count*4} 44" preserveAspectRatio="none">
    <defs><linearGradient id="tone"><stop offset="0" stop-color="currentColor"/><stop offset="0" stop-color="currentColor" stop-opacity=".22"/></linearGradient></defs>
    <path d="${bars}" stroke="url(#tone)" stroke-width="2.1" stroke-linecap="round"/></svg>`;
  tint();
}
function tint(){
  document.querySelectorAll('#tone stop').forEach(stop=>stop.setAttribute('offset',pos/60));
}
new ResizeObserver(()=>{drawWave();syncCue();}).observe(stream);
new ResizeObserver(drawWave).observe($('#wave'));
function phase(after){
  audio.pause();
  refined=after;
  tab='captions';
  autoFollow=true;
  if(document.body.dataset.view==='notes')view('split');
  renderTop();
  renderPlayer();
  renderStream();
  notify(after?t('课后精翻 · 完整示例','Refined translation · Full sample'):t('已返回实时字幕','Live captions'));
}
function view(name){
  document.body.dataset.view=name;
  renderTop();
  syncCue();
}
function mark(kind){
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
  menu.style.left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,box.left))+'px';
  menu.style.top=(box.bottom+menu.offsetHeight+8>innerHeight?Math.max(8,box.top-menu.offsetHeight-6):box.bottom+6)+'px';
}
window.addEventListener('resize',()=>menu.hidden=true);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape')menu.hidden=true;
  if(e.key==='Enter'&&e.target.matches('g[role=button]'))e.target.dispatchEvent(new MouseEvent('click',{bubbles:true}));
});
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act]');
  const toggle=!menu.hidden&&el?.dataset.act===menu.dataset.owner;
  menu.hidden=true;
  if(!el||toggle)return;
  const [act,arg]=el.dataset.act.split(':');
  menu.dataset.owner=el.dataset.act;
  const n=Number(arg);
  switch(act){
    case 'settings':
      popup(el,button('theme',dark?t('浅色模式','Light mode'):t('深色模式','Dark mode'),'moon')+
        button('locale',t('English','简体中文'),'lang')+
        `<p>${t('本机演示使用预录样音和示例译文，不启用麦克风。笔记与标记保存在本机浏览器。','This local preview uses sample speech and translations. No microphone access. Edits stay in this browser.')}</p>`);
      break;
    case 'theme': dark=!dark;save();renderTop();break;
    case 'locale': $('#toast').hidden=true;enUI=!enUI;save();renderAll();break;
    case 'library':
      popup(el,`<p>${t('第三讲 · 供给与需求','Lecture 03 · Supply and Demand')}</p>`+
        button('view:notes',t('课堂笔记','Class notes'),'note')+
        button('view:record',t('课堂录音','Lecture audio'),'sound')+
        button('view:split',t('并排查看','Open together'),'split'));break;
    case 'view':if(arg==='notes')audio.pause();view(arg);break;
    case 'pageList':popup(el,titles.map((name,i)=>button('page:'+(i+1),'0'+(i+1)+'　'+name,page===i+1?'check':'')).join(''));break;
    case 'prev':case 'next':case 'page':case 'source':
      if(act==='source'&&document.body.dataset.view==='record')view('split');
      showPage(n||page+(act==='prev'?-1:1));break;
    case 'tool':
      if(arg==='undo')undo(history,future);
      else if(arg==='redo')undo(future,history);
      else if(arg==='type'){ $('.writing').hidden=false;$('#entry input').focus();desk.scrollTop=desk.scrollHeight; }
      else {tool=arg;renderTools();}
      break;
    case 'remove':applyEdit(pages[page-1].filter((_,i)=>i!==n));break;
    case 'jump':
      if(el.closest('#chart') && tool!=='mouse')break;
      if(tab==='terms'){tab='captions';renderStream();}
      if(document.body.dataset.view==='notes')view('split');
      if(el.closest('#desk')&&tab!=='captions'){tab='captions';renderStream();}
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
    case 'finish':phase(true);break;
    case 'mark':mark(arg);break;
    case 'delete':marks.splice(n,1);save();renderPlayer();renderStream();break;
  }
});
$('#follow').onclick=()=>{autoFollow=true;syncCue();};
function renderAll(){
  renderTop();
  showPage(page);
  renderStream();
  renderPlayer();
  drawWave();
}
renderAll();
if(audio.readyState>=1)audio.currentTime=pos;
document.fonts.ready.then(syncCue);
