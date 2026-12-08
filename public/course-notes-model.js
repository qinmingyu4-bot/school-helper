(function(root,factory){
  if(typeof module==='object' && module.exports) module.exports=factory();
  else root.StudyBridgeNoteModel=factory();
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function contrast(hex) {
    const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]>.179?'#182b3a':'#ffffff';
  }
  function wrap(text,width,font) {
    const lines=[];
    for(const paragraph of text.split('\n')) {
      let line='',used=0;
      for(const char of Array.from(paragraph)) {
        const advance=font*(char.charCodeAt(0)>255?1:.6);
        if(used+advance>width && line){lines.push(line);line='';used=0;}
        line+=char;used+=advance;
      }
      lines.push(line);
    }
    return lines;
  }
  function sticky(point) {return {type:'sticky',x:Math.min(.68,point[0]),y:Math.min(.76,point[1]),w:.32,h:.24,background:'#fff2a8',text:'',ink:[]};}
  function transformSticky(item, dx, dy, resize = false) {
    if (!resize) {
      return {...item, x:Math.max(0,Math.min(1-item.w,item.x+dx)), y:Math.max(0,Math.min(1-item.h,item.y+dy))};
    }
    const direction = resize === true ? 'se' : resize;
    const next = {...item};
    if (direction.includes('w') && dx) {
      const right = item.x + item.w;
      next.w = Math.min(right, Math.max(.08, item.w - dx));
      next.x = right - next.w;
    }
    if (direction.includes('e')) next.w = Math.min(1-item.x, Math.max(.08, item.w + dx));
    if (direction.includes('n') && dy) {
      const bottom = item.y + item.h;
      next.h = Math.min(bottom, Math.max(.05, item.h - dy));
      next.y = bottom - next.h;
    }
    if (direction.includes('s')) next.h = Math.min(1-item.y, Math.max(.05, item.h + dy));
    return next;
  }
  const isMedia = item => item?.type === 'image' || item?.type === 'mindmap';
  function mapNodes(outline) {
    const lines = typeof outline === 'string' ? outline.split('\n') : [];
    if (!lines.length || lines.length > 24) throw fail(400, 'A mind map needs 1–24 topics.');
    let previous = -1;
    return lines.map((line, index) => {
      const spaces = line.length - line.trimStart().length;
      const depth = spaces / 2, label = line.trim();
      if (!label || label.length > 64 || !Number.isInteger(depth) || depth > 3 ||
          depth > previous + 1 || (index > 0 && depth === 0)) throw fail(400, 'Invalid topic indentation or length.');
      previous = depth;
      return {depth, label};
    });
  }
  function mapMarkup(item, ratio) {
    const nodes = mapNodes(item.outline), parents = [];
    const levels = 1 + Math.max(...nodes.map(n => n.depth));
    let leaves = 0;
    nodes.forEach((node, i) => {
      node.children = [];
      if (node.depth) parents[node.depth - 1].children.push(node);
      parents[node.depth] = node;
      if (!(nodes[i + 1]?.depth > node.depth)) node.row = leaves++;
    });
    for (const node of [...nodes].reverse()) {
      if (node.children.length) node.row = (node.children[0].row + node.children.at(-1).row) / 2;
    }
    const w = item.w * 1000, h = item.h * 1000 * ratio;
    const column = w / levels, height = Math.min(42, h / leaves * .86), width = column * .82;
    for (const node of nodes) {
      node.x = (node.depth + .5) * column;
      node.y = (node.row + .5) * h / leaves;
    }
    const edges = nodes.flatMap(n => n.children.map(c => {
      const x = n.x + width / 2, end = c.x - width / 2, mid = (x + end) / 2;
      return `<path d="M${x} ${n.y} C${mid} ${n.y},${mid} ${c.y},${end} ${c.y}" fill="none" stroke="${item.color}" stroke-width="1.8"/>`;
    })).join('');
    return edges + nodes.map(n => {
      let font = Math.min(17,height * .55), lines = wrap(n.label,width * .9,font);
      while (lines.length * font * 1.12 > height * .88 && font > 1) {font *= .9; lines = wrap(n.label,width * .9,font);}
      const text = lines.map((line,j) => `<tspan x="${n.x}" y="${n.y+(j-(lines.length-1)/2)*font*1.12+font*.33}">${escape(line)}</tspan>`).join('');
      return `<rect x="${n.x-width/2}" y="${n.y-height/2}" width="${width}" height="${height}" rx="${height*.18}" fill="${n.depth?'#ffffff':item.color}" stroke="${item.color}"/><text text-anchor="middle" font-family="sans-serif" font-size="${font}" fill="${n.depth?'#24344a':contrast(item.color)}">${text}</text>`;
    }).join('');
  }
  // Use the same annotation and page limits for pasted content and cloud saves.
  const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
  function validate(body) {
    if (!body || !Number.isSafeInteger(body.version) || body.version < 0 || !Array.isArray(body.items) || body.items.length > 2000) throw fail(400, 'Invalid notes.');
    const unit = n => Number.isFinite(n) && n >= 0 && n <= 1;
    const items = body.items.map(item => {
      if (isMedia(item)) {
        if (!unit(item.x) || !unit(item.y) || !unit(item.w) || !unit(item.h) || item.w < .08 || item.h < .05 || item.x+item.w > 1.000001 || item.y+item.h > 1.000001) throw fail(400,'Invalid object bounds.');
        const box = {type:item.type,x:item.x,y:item.y,w:item.w,h:item.h};
        if (item.type === 'image') {
          if (typeof item.src !== 'string' || item.src.length > 120000 || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(item.src)) throw fail(400,'Invalid image.');
          return {...box,src:item.src};
        }
        mapNodes(item.outline);
        if (!/^#[0-9a-f]{6}$/i.test(item.color)) throw fail(400,'Invalid mind map color.');
        return {...box,color:item.color,outline:item.outline};
      }
      if (item?.type === 'sticky') {
        if (!unit(item.x) || !unit(item.y) || !Number.isFinite(item.w) || !Number.isFinite(item.h) || item.w < .08 || item.h < .05 || item.x+item.w > 1.000001 || item.y+item.h > 1.000001 || !/^#[0-9a-f]{6}$/i.test(item.background) || typeof item.text !== 'string' || item.text.length > 4000 || !Array.isArray(item.ink) || item.ink.length > 500 || item.ink.some(stroke=>!['pen','highlight'].includes(stroke?.type))) throw fail(400,'Invalid sticky note.');
        return {type:'sticky',x:item.x,y:item.y,w:item.w,h:item.h,background:item.background,text:item.text,ink:validate({version:0,items:item.ink})};
      }
      if (!item || !['pen', 'highlight', 'text'].includes(item.type) || !/^#[0-9a-f]{6}$/i.test(item.color) || !Number.isFinite(item.width) || item.width < .0005 || item.width > .1) throw fail(400, 'Invalid annotation.');
      if (item.type === 'text') {
        if (!unit(item.x) || !unit(item.y) || typeof item.text !== 'string' || item.text.length > 4000) throw fail(400, 'Invalid text.');
        return { type: item.type, color: item.color, width: item.width, x: item.x, y: item.y, text: item.text };
      }
      if (!Array.isArray(item.points) || !item.points.length || item.points.length > 12000 || item.points.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(unit))) throw fail(400, 'Invalid stroke.');
      return { type: item.type, color: item.color, width: item.width, points: item.points };
    });
    if (new TextEncoder().encode(JSON.stringify(items)).byteLength > 260000) throw fail(413, 'This page is full. Please remove some annotations.');
    return items;
  }
  function markup(items,ratio) {
    return items.map((item,i)=>{
      if (isMedia(item)) {
        const w=item.w*1000,h=item.h*1000*ratio;
        const body=item.type==='image' ? `<image width="${w}" height="${h}" href="${escape(item.src)}"/>` : mapMarkup(item,ratio);
        return `<g data-index="${i}" data-media="${item.type}" transform="translate(${item.x*1000} ${item.y*1000*ratio})"><rect width="${w}" height="${h}" fill="transparent"/>${body}</g>`;
      }
      if(item.type==='sticky') {
        const w=item.w*1000,h=item.h*1000*ratio;
        let font=18,lines=wrap(item.text,w-24,font);
        while(lines.length*font*1.3>h-30 && font>4){font-=.5;lines=wrap(item.text,w-24,font);}
        const text=lines.map((line,n)=>`<tspan x="12" y="${22+n*font*1.3}">${escape(line)}</tspan>`).join('');
        const ink=markup(item.ink,item.h*ratio/item.w).replace(/ data-index="\d+"/g,'');
        return `<g data-index="${i}" data-sticky="${i}" transform="translate(${item.x*1000} ${item.y*1000*ratio})"><rect width="${w}" height="${h}" rx="3" fill="${escape(item.background)}"/><svg width="${w}" height="${h}" overflow="hidden"><text fill="${contrast(item.background)}" font-size="${font}" font-family="Arial, sans-serif">${text}</text><svg width="${w}" height="${h}" viewBox="0 0 1000 ${1000*item.h*ratio/item.w}">${ink}</svg></svg></g>`;
      }
      if(item.type==='text') return `<text data-index="${i}" x="${item.x*1000}" y="${item.y*1000*ratio}" fill="${escape(item.color)}" font-size="${item.width*1000}" font-family="Arial, sans-serif">${item.text.split('\n').map((line,n)=>`<tspan x="${item.x*1000}" dy="${n?item.width*1250:0}">${escape(line)}</tspan>`).join('')}</text>`;
      const points=item.points.map(p=>`${p[0]*1000},${p[1]*1000*ratio}`).join(' ');
      return `<polyline data-index="${i}" points="${points}${item.points.length===1?' '+(item.points[0][0]*1000+.01)+','+item.points[0][1]*1000*ratio:''}" fill="none" stroke="${escape(item.color)}" stroke-width="${item.width*1000}" stroke-opacity="${item.type==='highlight'?.3:1}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }).join('');
  }
  const paperTypes=Object.freeze(['plain','ruled','grid','dotted','cornell']);
  function paperPattern(type, width, height) {
    if (!paperTypes.includes(type) || type==='plain') return '';
    const step=type==='ruled' || type==='cornell' ? 23 : 14;
    const path=[];
    let startY=step, left=0, right=width, bottom=height;
    if(type==='cornell') {
      left=Math.round(width*.26); right=Math.round(width*.96);
      startY=Math.round(height*.12); bottom=Math.round(height*.79);
      const margin=Math.round(width*.04);
      path.push(`M${margin} ${startY}H${right} M${left} ${startY}V${bottom} M${margin} ${bottom}H${right}`);
      startY+=step;
    }
    for(let y=startY;y<bottom;y+=step) {
      if(type==='dotted') {
        for(let x=step;x<right;x+=step) path.push(`M${x} ${y}h0.1`);
      } else path.push(`M${left} ${y}H${right}`);
    }
    if(type==='grid') for(let x=step;x<right;x+=step) path.push(`M${x} 0V${height}`);
    return path.join(' ');
  }
  const paperLineWidth=type=>type==='dotted' ? 1.7 : .55;
  function inkBounds(strokes) {
    if (!strokes.length) return null;
    const box = {left:1, right:0, top:1, bottom:0};
    for (const stroke of strokes) for (const [x,y] of stroke.points) {
      box.left=Math.min(box.left,x); box.right=Math.max(box.right,x);
      box.top=Math.min(box.top,y); box.bottom=Math.max(box.bottom,y);
    }
    return box;
  }
  function lassoInk(items, polygon) {
    if (polygon.length < 3) return [];
    const box=inkBounds([{points:polygon}]);
    function inside([x,y]) {
      if (x<box.left || x>box.right || y<box.top || y>box.bottom) return false;
      let odd=false, prev=polygon.at(-1);
      for (const point of polygon) {
        if ((point[1]>y)!==(prev[1]>y) &&
            x<(prev[0]-point[0])*(y-point[1])/(prev[1]-point[1])+point[0]) odd=!odd;
        prev=point;
      }
      return odd;
    }
    return items.filter(item => (item.type==='pen' || item.type==='highlight') && item.points.every(inside));
  }
  function inkDelta(box, dx, dy) {
    return [Math.max(-box.left,Math.min(1-box.right,dx)), Math.max(-box.top,Math.min(1-box.bottom,dy))];
  }
  function shiftInk(item, [dx,dy]) {
    const unit=n=>Math.max(0,Math.min(1,Math.round(n*100000)/100000));
    return {...item,points:item.points.map(([x,y])=>[unit(x+dx),unit(y+dy)])};
  }
  function cursor(mode,color) {
    if(mode==='sticky' || mode==='lasso')return 'crosshair';
    if(mode==='hand')return 'grab';
    if(mode==='text')return 'text';
    const shapes={
      pen:'<path d="m8 24 2-8L23 3l6 6-13 13-8 2Z"/><path d="m10 16 6 6M20 6l6 6"/>',
      highlight:'<path d="m8 24 1-6L21 6l7 7-12 12-7-1Z"/><path d="m9 18 6 6M18 9l7 7"/>',
      eraser:'<path d="m8 24-5-5L17 5l11 11-8 8H8Z"/><path d="m10 12 11 11"/>'
    };
    const fill=mode==='eraser'?'#ffffff':color;
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><g stroke="#ffffff" stroke-width="4" stroke-linejoin="round" fill="none">${shapes[mode]}</g><g stroke="#24344a" stroke-width="1.4" stroke-linejoin="round" fill="${fill}">${shapes[mode]}</g><circle cx="8" cy="24" r="1.5" fill="#24344a"/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 8 24, crosshair`;
  }
  function distance(p,a,b) {
    const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
    const t=length?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length)):0;
    return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
  }
  function segmentDistance(a,b,c,d) {
    const cross=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
    const abC=cross(a,b,c),abD=cross(a,b,d),cdA=cross(c,d,a),cdB=cross(c,d,b);
    if(abC*abD<0 && cdA*cdB<0)return 0;
    return Math.min(distance(a,c,d),distance(b,c,d),distance(c,a,b),distance(d,a,b));
  }
  // Work in screen pixels, so erasing stays usable at every page aspect/zoom.
  function hit(item,from,to,size,textBox) {
    const px=p=>[p[0]*size.width,p[1]*size.height],a=px(from),b=px(to),radius=8;
    if(item.type==='sticky'||isMedia(item))textBox={x:item.x*size.width,y:item.y*size.height,width:item.w*size.width,height:item.h*size.height};
    if(item.type==='text'||item.type==='sticky'||isMedia(item)) {
      if(!textBox)return false;
      const {x,y,width,height}=textBox;
      const inside=p=>p[0]>=x-radius&&p[0]<=x+width+radius&&p[1]>=y-radius&&p[1]<=y+height+radius;
      const corners=[[x,y],[x+width,y],[x+width,y+height],[x,y+height]];
      return inside(a)||inside(b)||corners.some((p,i)=>segmentDistance(a,b,p,corners[(i+1)%4])<=radius);
    }
    return item.points.some((p,i)=>segmentDistance(a,b,px(p),px(item.points[Math.max(0,i-1)]))<=radius+item.width*size.width/2);
  }
  // Invert PDF.js's display transform, including crop origin, rotation and UserUnit.
  function placement(viewport) {
    const [a,b,c,d,e,f]=viewport.transform,det=a*d-b*c;
    if(!Number.isFinite(det)||!det)throw Error('Invalid PDF page transform.');
    const inverse=(x,y)=>[(d*(x-e)-c*(y-f))/det,(-b*(x-e)+a*(y-f))/det];
    const p=inverse(0,viewport.height),x=inverse(viewport.width,viewport.height),y=inverse(0,0);
    return {x:p[0],y:p[1],width:Math.hypot(x[0]-p[0],x[1]-p[1]),height:Math.hypot(y[0]-p[0],y[1]-p[1]),angle:Math.atan2(x[1]-p[1],x[0]-p[0])*180/Math.PI};
  }
  return {paperTypes,paperPattern,paperLineWidth,inkBounds,lassoInk,inkDelta,shiftInk,isMedia,mapNodes,validate,markup,cursor,hit,placement,sticky,transformSticky,contrast};
});
