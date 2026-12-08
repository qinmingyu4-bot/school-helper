const {test}=require('node:test');
const assert=require('node:assert/strict');
const model=require('../public/course-notes-model');
const size={width:1000,height:600};
const pen={type:'pen',width:.003,color:'#24344a',points:[[.2,.5],[.8,.5]]};
test('eraser sweeps hit crossed and near strokes, dots and text, including zoomed landscape pages',()=>{
 assert.equal(model.hit(pen,[.5,.1],[.5,.9],size),true);
 assert.equal(model.hit(pen,[.1,.1],[.9,.1],size),false);
 assert.equal(model.hit(pen,[.5,.51],[.5,.51],size),true);
 assert.equal(model.hit({...pen,points:[[.5,.5]]},[.4,.5],[.6,.5],size),true);
 assert.equal(model.hit(pen,[.5,.51],[.5,.51],{width:3000,height:1800}),false);
 const text={type:'text'},box={x:100,y:100,width:200,height:40};
 assert.equal(model.hit(text,[0,.2],[1,.2],size,box),true);
 assert.equal(model.hit(text,[0,.5],[1,.5],size,box),false);
});
test('annotation serialization preserves Chinese/multiline notes, highlight alpha and single-point ink safely',()=>{
 const svg=model.markup([{type:'text',x:.1,y:.2,width:.02,color:'#123456',text:'中文 <script>\n第二行'}, {...pen,type:'highlight'},{...pen,points:[[.5,.5]]}],1.5);
 assert.match(svg,/中文 &lt;script&gt;/);assert.match(svg,/第二行/);
 assert.match(svg,/dy="25"/);assert.match(svg,/stroke-opacity="0.3"/);
 assert.match(svg,/500,750 500.01,750/);
 assert.doesNotMatch(svg,/<script>/);
 assert.notEqual(model.cursor('eraser','#123456'),model.cursor('pen','#123456'));
 assert.equal(model.cursor('hand'),'grab');assert.equal(model.cursor('text'),'text');
});
test('export overlay placement inverts cropped/rotated PDF.js viewports without moving the marks',()=>{
 // Four orthogonal rotations plus scaled UserUnit and a nonzero crop origin.
 for(const transform of [[1,0,0,-1,-20,420],[0,1,1,0,-30,-20],[-1,0,0,1,620,-30],[0,-1,-1,0,430,620],[2,0,0,-2,-40,840]]) {
   const viewport={transform,width:600,height:400};
   const p=model.placement(viewport),angle=p.angle*Math.PI/180;
   const pdfCorners=[[p.x,p.y],[p.x+p.width*Math.cos(angle),p.y+p.width*Math.sin(angle)],[p.x-p.height*Math.sin(angle),p.y+p.height*Math.cos(angle)]];
   const [a,b,c,d,e,f]=transform,expected=[[0,400],[600,400],[0,0]];
   pdfCorners.forEach(([x,y],i)=>{assert.ok(Math.abs(a*x+c*y+e-expected[i][0])<1e-8);assert.ok(Math.abs(b*x+d*y+f-expected[i][1])<1e-8);});
 }
});

test('sticky notes move and resize within page bounds while retaining independent ink',()=>{
 const note={...model.sticky([.99,.99]),text:'中文 <script>\nSecond line',ink:[pen]};
 assert.equal(note.background,'#fff2a8');
 const moved=model.transformSticky(note,-5,5);
 assert.equal(moved.x,0);assert.equal(moved.y,1-note.h);assert.deepEqual(moved.ink,[pen]);
 const resized=model.transformSticky(note,5,-5,true);
 assert.ok(Math.abs(resized.w-(1-note.x))<1e-9);assert.equal(resized.h,.05);
 const clone=model.transformSticky(JSON.parse(JSON.stringify(note)),.025,.025);
 clone.ink[0].points[0][0]=.9;assert.equal(note.ink[0].points[0][0],.2);
 const svg=model.markup([note],1.3);
 assert.match(svg,/data-sticky="0"/);assert.match(svg,/fill="#fff2a8"/);assert.match(svg,/&lt;/);
 assert.equal((svg.match(/data-index=/g)||[]).length,1);
 assert.equal(model.contrast('#000000'),'#ffffff');assert.equal(model.contrast('#fff2a8'),'#182b3a');
});

test('sticky resize handles move only their edges and keep the opposite edges anchored', () => {
  const note = {...model.sticky([.3,.4]), text:'Notes', ink:[pen]};
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9);
  for (const direction of ['n','s','w','e','nw','ne','sw','se']) {
    for (const delta of [-2,-.03,0,.03,2]) {
      const result = model.transformSticky(note, delta, delta, direction);
      const right = note.x + note.w, bottom = note.y + note.h;
      near(result.x, direction.includes('w') ? Math.max(0, Math.min(right - .08, note.x + delta)) : note.x);
      near(result.y, direction.includes('n') ? Math.max(0, Math.min(bottom - .05, note.y + delta)) : note.y);
      near(result.x + result.w, direction.includes('e') ? Math.min(1, Math.max(note.x + .08, right + delta)) : right);
      near(result.y + result.h, direction.includes('s') ? Math.min(1, Math.max(note.y + .05, bottom + delta)) : bottom);
      assert.ok(result.w >= .08 && result.h >= .05);
      assert.deepEqual(result.ink, [pen]);
      assert.equal(result.text, 'Notes');
    }
  }
});

test('freehand lasso selects enclosed ink, clamps the whole group and keeps copies independent',()=>{
  const polygon=[[.1,.1],[.9,.1],[.9,.7],[.4,.7],[.4,.9],[.1,.9]];
  const dot={...pen,type:'highlight',points:[[.2,.8]]};
  const outside={...pen,points:[[.7,.8]]};
  assert.deepEqual(model.lassoInk([pen,model.sticky([.1,.1]),outside,dot],polygon),[pen,dot]);
  assert.deepEqual(model.lassoInk([pen],polygon.slice(0,2)),[]);
  const selected=[pen,dot], bounds=model.inkBounds(selected);
  const moved=selected.map(item=>model.shiftInk(item,model.inkDelta(bounds,1,1)));
  assert.deepEqual(moved[0].points,[[.4,.7],[1,.7]]);
  assert.deepEqual(moved[1].points,[[.4,1]]);
  assert.deepEqual(pen.points,[[.2,.5],[.8,.5]]);
  assert.deepEqual(model.validate({version:0,items:moved}),moved);
});
