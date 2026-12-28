(function () {
  'use strict';
  const t = (zh,en) => window.StudyBridgeI18n.getLanguage() === 'en' ? en : zh;
  let host, ctx, owner, pdf, course = '', doc = '', page = 1, version = 0, items = [], undo = [], redo = [];
  const inkPalettes = {
    pen: [
      ['#202124','黑色','Black'], ['#b51f34','红色','Red'], ['#145bd4','蓝色','Blue'],
      ['#087944','绿色','Green'], ['#7534ad','紫色','Purple']
    ],
    highlight: [
      ['#ffd447','黄色','Yellow'], ['#eb2682','粉色','Pink'],
      ['#007fee','蓝色','Blue'], ['#20b653','绿色','Green']
    ]
  };
  const inkColors = {pen:inkPalettes.pen[0][0], highlight:inkPalettes.highlight[0][0]};
  const paletteMode = () => mode === 'highlight' ? 'highlight' : 'pen';
  const activeInkColor = () => inkColors[paletteMode()];
  let mode = 'pen', width = .003, zoom = 1, dirty = false, timer, busy = false, stroke, penOnly = false, renderTask, language = '', epoch = 0;
  const model = window.StudyBridgeNoteModel;
  let finishGesture = () => {}, exportJob, erasePreview, selectedSticky=-1;
  let selectedInk = [], lassoPath = [], inkOffset = [0, 0];
  const $ = s => host.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const documentPlaceholder = () => t('选择笔记或课件','Choose a note or material');
  const route = kind => `/api/courses/${encodeURIComponent(course)}/${kind}/${encodeURIComponent(doc)}?page=${page}`;
  const draftKey = () => `studybridge.notes.${owner}.${course}.${doc}.${page}`;
  function status(s) { if (host) { $('[role=status]').textContent = s; syncPickers(); } }
  function backup() {
    try { localStorage.setItem(draftKey(),JSON.stringify({version,items})); }
    catch { status(t('本机空间不足，请及时保存到云端。','Local storage full. Save to cloud now.')); }
  }
  function changed() {
    dirty = true; backup(); paint(); status(t('未同步 · 正在保存…','Unsynced · Saving…'));
    clearTimeout(timer); timer = setTimeout(() => void save().catch(() => {}),800);
  }
  function remember() { undo.push(JSON.stringify(items)); if (undo.length > 60) undo.shift(); redo = []; }
  // Each page owns its write queue so starting a new sheet never waits for another page.
  const pageWrites=new Map();
  function flushPage(job) {
    if (job.promise) return job.promise;
    const active=()=>epoch===job.epoch && draftKey()===job.key;
    job.promise=(async()=>{
      if (job.creation) await confirmBlank(job.creation);
      if (active() && dirty) job.items=JSON.stringify(items);
      while (job.items && epoch===job.epoch) {
        const sent=job.items;
        const result=await job.api(job.url,{method:'PUT',body:{version:job.version,items:JSON.parse(sent)}});
        job.version=result.version;
        if(active()) {
          version=result.version;
          const latest=JSON.stringify(items);
          dirty=latest!==sent;
          job.items=dirty ? latest : null;
          if(dirty) backup();
        } else if(job.items===sent) job.items=null;
        // A concurrent tab can own a newer draft for the same notebook.
        try {
          const local=JSON.parse(localStorage.getItem(job.key));
          if(local && JSON.stringify(local.items)===sent && !job.items) localStorage.removeItem(job.key);
          else if(local && job.items===JSON.stringify(local.items)) {
            local.version=result.version;
            localStorage.setItem(job.key,JSON.stringify(local));
          }
        } catch {}
      }
      if(pageWrites.get(job.key)===job)pageWrites.delete(job.key);
      if(active()) status(t('已保存到云端','Saved to cloud'));
    })().catch(error=>{
      if(active()) status(t('未同步，草稿已保留：','Unsynced; draft preserved: ')+error.message);
      throw error;
    }).finally(()=>{job.promise=null;});
    return job.promise;
  }
  function save() {
    clearTimeout(timer);
    const key=draftKey();
    let job=pageWrites.get(key);
    if (!dirty && !creatingBlank && !job) return Promise.resolve();
    if (!job) {
      job={key,epoch,version,url:route('notes'),api:ctx.api,creation:creatingBlank,items:null};
      pageWrites.set(key,job);
    }
    if (dirty) job.items=JSON.stringify(items);
    return flushPage(job);
  }
  function stickyResizeTargets(x, y, w, h, unitsPerPixel) {
    const target = (direction, left, top, width, height) =>
      `<rect data-resize="${direction}" x="${left}" y="${top}" width="${width}" height="${height}" fill="transparent" style="cursor:${direction}-resize"/>`;
    const right = x + w, bottom = y + h;
    const grip = Math.min(w, h, 44 * unitsPerPixel);
    if (mode !== 'sticky' && mode !== 'hand') {
      return target('se', right - grip, bottom - grip, grip, grip);
    }
    // Keep the hit areas usable at different zoom levels and leave the middle free to move.
    const edge = Math.min(6 * unitsPerPixel, w / 6, h / 6);
    const corner = Math.min(12 * unitsPerPixel, w / 3, h / 3);
    const se = Math.min(Math.max(grip, Math.min(24, w, h)), w / 2, h / 2);
    return [
      target('w', x - edge, y, 2 * edge, h),
      target('e', right - edge, y, 2 * edge, h),
      target('n', x, y - edge, w, 2 * edge),
      target('s', x, bottom - edge, w, 2 * edge),
      target('nw', x - edge, y - edge, corner + edge, corner + edge),
      target('ne', right - corner, y - edge, corner + edge, corner + edge),
      target('sw', x - edge, bottom - corner, corner + edge, corner + edge),
      target('se', right - se, bottom - se, se + edge, se + edge)
    ].join('');
  }
  function syncInkPalette() {
    const kind = paletteMode(), color = activeInkColor(), palette = $('[data-ink-palette]');
    const key = kind + color;
    if (palette.dataset.paletteKey === key) return;
    palette.dataset.paletteKey = key;
    palette.querySelectorAll('[data-ink-options]').forEach(group => { group.hidden = group.dataset.inkOptions !== kind; });
    palette.querySelectorAll('[data-ink-color]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.inkColor === color && button.parentElement.dataset.inkOptions === kind));
    });
    const custom = $('[data-color]');
    custom.value = color;
    const selected = !inkPalettes[kind].some(([preset]) => preset === color);
    custom.parentElement.toggleAttribute('data-selected', selected);
    custom.parentElement.style.setProperty('--swatch', color);
  }
  // A fixed SVG viewBox keeps annotations aligned across viewport sizes and zoom.
  function paint() {
    const svg = $('svg.note-ink'); if (!svg) return;
    const ratio = Number(svg.dataset.ratio || 1);
    syncInkPalette(); for (const option of $('[data-width]').options) option.selected=Number(option.value)===width; $('[data-pen-only]').checked=penOnly;
    svg.innerHTML = model.markup([...(erasePreview || items),...(stroke ? [stroke] : [])],ratio);
    selectedInk = mode === 'lasso' ? selectedInk.filter(item => items.includes(item)) : [];
    const box = model.inkBounds(selectedInk);
    if (box) {
      const pad = 5, x = box.left * 1000, y = box.top * 1000 * ratio;
      svg.insertAdjacentHTML('beforeend', `<rect data-ink-selection data-lasso-overlay x="${x-pad}" y="${y-pad}" width="${(box.right-box.left)*1000+2*pad}" height="${(box.bottom-box.top)*1000*ratio+2*pad}"/>`);
    }
    $('[data-note=ink-copy]').hidden = !box;
    $('[data-note=ink-delete]').hidden = !box;
    const selected=(erasePreview || items)[selectedSticky];
    const stickySelected=selected?.type==='sticky';
    $('[data-sticky-tools]').hidden=!stickySelected;
    $('[data-sticky-tools]').inert=!stickySelected;
    const mediaSelected = model.isMedia(selected);
    $('[data-media-tools]').hidden = !mediaSelected;
    $('[data-note=map-edit]').hidden = selected?.type !== 'mindmap';
    if(stickySelected || mediaSelected) {
      if (stickySelected) $('[data-sticky-color]').value=selected.background;
      const x=selected.x*1000,y=selected.y*1000*ratio,w=selected.w*1000,h=selected.h*1000*ratio;
      const targets = stickyResizeTargets(x, y, w, h, 1000 / Math.max(1, svg.getBoundingClientRect().width));
      svg.insertAdjacentHTML('beforeend',`<g data-sticky-control="true" data-index="${selectedSticky}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${model.contrast(selected.background || '#ffffff')}" stroke-width="1" stroke-dasharray="4 3" pointer-events="none"/>${targets}<rect pointer-events="none" x="${x+w-24}" y="${y+h-24}" width="24" height="24" rx="4" fill="${model.contrast(selected.background || '#ffffff')}" fill-opacity=".15" style="cursor:nwse-resize"/><path d="M${x+w-17} ${y+h-5}l12-12m-5 12 5-5" stroke="${model.contrast(selected.background || '#ffffff')}" stroke-width="1.5" pointer-events="none"/></g>`);
    }
    $('[data-note=undo]').disabled = !undo.length;
    $('[data-note=redo]').disabled = !redo.length;
    svg.style.touchAction = mode === 'hand' || (penOnly && ['pen','highlight','eraser','lasso'].includes(mode)) ? 'pan-x pan-y' : 'none';
    svg.style.cursor = busy ? 'progress' : model.cursor(mode,activeInkColor());
    $('[data-tool-status]').textContent=({lasso:t('套索 · 圈住笔迹，拖动选区可移动','Lasso · Circle ink, then drag the selection to move'),sticky:t('便签 · 点击添加，拖动中间移动，拖动边或角调整大小','Sticky note · Click to add, drag the center to move, drag an edge or corner to resize'),hand:t('浏览 · 拖动移动课件','Browse · Drag to pan'),pen:t('画笔','Pen'),highlight:t('高亮','Highlight'),text:t('文字 · 点击添加或编辑','Text · Click to add or edit'),eraser:t('橡皮 · 拖动擦除整条标注','Eraser · Drag to erase annotations')})[mode];
    syncControls();
    host.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed',b.dataset.mode === mode));
  }
  let thumbnailObserver, thumbnailSource;
  function updatePageList() {
    const rail=$('[data-page-list]'), toggle=$('[data-note=pages]');
    if (thumbnailSource !== pdf || !rail.childElementCount) {
      thumbnailObserver?.disconnect(); thumbnailSource=pdf;
      rail.hidden=pdf.numPages===1 || window.innerWidth<1000;
      rail.replaceChildren();
      const source=pdf;
      const renderThumb = async canvas => {
        try {
          const p = await source.getPage(Number(canvas.parentNode.dataset.pageNumber));
          if (!canvas.isConnected || source!==pdf) return;
          const natural=p.getViewport({scale:1}), view=p.getViewport({scale:100/Math.max(natural.width,natural.height)});
          canvas.width=view.width; canvas.height=view.height;
          await p.render({canvasContext:canvas.getContext('2d'),viewport:view}).promise;
        } catch { /* Numbered navigation remains usable without a preview. */ }
      };
      thumbnailObserver = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
          thumbnailObserver.unobserve(entry.target); void renderThumb(entry.target);
        }
      },{root:rail});
      for (let n=1;n<=pdf.numPages;n++) {
        const b=document.createElement('button'), canvas=document.createElement('canvas');
        b.type='button'; b.dataset.note='goto-page'; b.dataset.pageNumber=n;
        b.setAttribute('aria-label',t('第 '+n+' 页','Page '+n));
        b.append(canvas,document.createTextNode(String(n))); rail.append(b);thumbnailObserver.observe(canvas);
      }
    }
    toggle.setAttribute('aria-expanded',String(!rail.hidden));
    rail.querySelector('[aria-current]')?.removeAttribute('aria-current');
    const current=rail.children[page-1]; current?.setAttribute('aria-current','page');
    if (!rail.hidden && current) rail.scrollTop=current.offsetTop - rail.clientHeight/2 + current.offsetHeight/2;
    $('[data-note=add-page]').hidden=!Array.from($('[data-document]').options).some(option=>option.value===doc && option.hasAttribute('data-blank'));
  }
  async function drawPage() {
    if (!pdf) return;
    if (renderTask) { renderTask.cancel(); try { await renderTask.promise; } catch {} }
    const token = epoch, currentHost = host;
    const source = await pdf.getPage(page); if (token !== epoch || currentHost !== host) return;
    const natural = source.getViewport({scale:1});
    const pixels = Math.min(1800,Math.max(800,$('.note-scroll').clientWidth * Math.min(devicePixelRatio || 1,2)));
    const viewport = source.getViewport({scale:pixels/natural.width});
    const canvas = $('.note-sheet canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
    const sheet = $('.note-sheet'); sheet.style.width = `${zoom*100}%`; sheet.style.aspectRatio = `${natural.width}/${natural.height}`;
    const blankLandscape = natural.width > natural.height && Array.from($('[data-document]').options)
      .some(option => option.value === doc && option.hasAttribute('data-blank'));
    sheet.toggleAttribute('data-landscape-blank', blankLandscape);
    if (blankLandscape) sheet.style.setProperty('--note-fit-width', (zoom * 100 * natural.width / natural.height) + 'cqh');
    const svg = $('svg.note-ink'); svg.setAttribute('viewBox',`0 0 1000 ${1000*natural.height/natural.width}`); svg.dataset.ratio = natural.height/natural.width;
    renderTask = source.render({canvasContext:canvas.getContext('2d'),viewport});
    await renderTask.promise; renderTask = null;
    $('[data-page]').value = page; $('[data-page]').max = pdf.numPages;
    $('[data-total]').textContent = `/ ${pdf.numPages}`;
    updatePageList();
    paint();
  }
  async function loadPage(next,loaded) {
    const token = epoch; await save(); if (token !== epoch) return; stroke = null;
    try {
      const targetKey=`studybridge.notes.${owner}.${course}.${doc}.${next}`;
      const outstanding=pageWrites.get(targetKey);
      if (outstanding?.promise) await outstanding.promise.catch(()=>{});
      if(token!==epoch)return;
      const result = loaded || await ctx.api(`/api/courses/${course}/notes/${doc}?page=${next}`);
      if (token !== epoch) return;
      selectedSticky=-1; page = next; version = result.version; items = result.items; undo = []; redo = []; dirty = false;
      let local; try { local = localStorage.getItem(draftKey()); } catch { /* Cloud notes remain available without browser storage. */ }
      if (local) { const draft = JSON.parse(local); items = draft.items; version = draft.version; dirty = true; }
      await drawPage();
      status(local ? t('已恢复本机草稿，请保存；若有冲突可导出草稿后读取云端。','Local draft restored. Save, or export the draft before reloading cloud notes.') : t('已保存到云端','Saved to cloud'));
    } finally { syncControls(); }
  }
  // Blank notebooks only need their A4 geometry for ink and thumbnails.
  // Materialize the real PDF on demand for the existing export pipeline.
  function blankPaper(count, orientation, url, template='plain') {
    const [w,h] = orientation === 'landscape' ? [841.89,595.28] : [595.28,841.89];
    const pattern=model.paperPattern(template,w,h);
    const path=pattern ? new Path2D(pattern) : null;
    const sheet = {
      getViewport({scale}) {
        return {width:w*scale,height:h*scale,transform:[scale,0,0,-scale,0,h*scale]};
      },
      render({canvasContext,viewport}) {
        canvasContext.fillStyle='#fff';
        canvasContext.fillRect(0,0,Math.ceil(viewport.width),Math.ceil(viewport.height));
        if(path) {
          canvasContext.save();
          canvasContext.scale(viewport.width/w,viewport.height/h);
          canvasContext.strokeStyle='#c2c9d1';
          canvasContext.lineWidth=model.paperLineWidth(template);
          canvasContext.lineCap=template==='dotted'?'round':'butt';
          canvasContext.stroke(path);
          canvasContext.restore();
        }
        return {promise:Promise.resolve(),cancel() {}};
      }
    };
    return {paperTemplate:template,numPages:count, getPage:()=>sheet, destroy() {},
      async getData() {
        const response=await fetch(url,{signal:AbortSignal.timeout(20000)});
        if(!response.ok)throw Error(t('无法读取笔记页面','Could not load notebook pages'));
        return new Uint8Array(await response.arrayBuffer());
      }
    };
  }
  async function openDocument(id, initialNotes) {
    const token = epoch; await save(); if (token !== epoch) return;
    try {
      const outstanding=pageWrites.get(`studybridge.notes.${owner}.${course}.${id}.1`);
      if(outstanding?.promise) await outstanding.promise.catch(()=>{});
      if(token!==epoch)return;
      const pending=localBlankRecords().get(id);
      if(pending && !initialNotes) {
        await showPendingBlank(pending,true);
        return;
      }
      const url = `/api/courses/${course}/note-source/${id}`;
      const option = Array.from($('[data-document]').options).find(o=>o.value===id);
      const count = Number(option?.dataset.pages);
      let next;
      if (option?.hasAttribute('data-blank') && Number.isInteger(count) && count>0) {
        next=blankPaper(count,option.dataset.blank,url,option.dataset.paper);
      } else {
        const lib = await import('/vendor/pdfjs/pdf.min.mjs');
        if (token !== epoch) return;
        lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
        next=await lib.getDocument({url,cMapUrl:'/vendor/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/vendor/pdfjs/standard_fonts/',wasmUrl:'/vendor/pdfjs/wasm/'}).promise;
      }
      if (token !== epoch) { await next.destroy(); return; }
      let first;
      try {first=initialNotes || await ctx.api(`/api/courses/${course}/notes/${id}?page=1`,{signal:AbortSignal.timeout(15000)});} catch(error) {await next.destroy();throw error;}
      if(token!==epoch){await next.destroy();return;}
      if (pdf) await pdf.destroy();
      if (token !== epoch) { await next.destroy(); return; }
      pdf = next; doc = id; dirty = false; page = 1; zoom = 1;items=[];undo=[];redo=[];
      $('.note-work').hidden = false;
      await loadPage(1,first);
      if (token === epoch) { $('.note-scroll').scrollTop=0; $('.note-scroll').scrollLeft=0; }
    } finally { syncControls(); }
  }
  const courseDocuments = new Map();
  const loadingDocuments = () => t('正在读取课程笔记与课件…','Loading notes and course materials…');
  const emptyDocuments = () => t('新建空白笔记或导入课件开始。','Start with a blank note or import a file.');
  let documentRequest;
  function showDocuments(documents) {
    const pending=[...localBlankRecords().values()].filter(record=>!documents.some(d=>d.id===record.id));
    documents=[...pending,...documents];
    $('[data-document]').innerHTML = `<option value="">${documentPlaceholder()}</option>` + documents.map(d => `<option value="${esc(d.id)}"${d.blankNote ? ` data-blank="${d.blankOrientation==='landscape'?'landscape':'portrait'}" data-pages="${Number(d.sourcePageCount)||0}" data-paper="${model.paperTypes.includes(d.paperTemplate)?d.paperTemplate:'plain'}"` : ''}${d.originalFileName ? ' data-original' : ''}>${esc(d.title)}</option>`).join('');
    $('[data-document]').value=doc;
    syncPickers($('#note-document-menu').hidden ? undefined : 'document');
  }
  function rememberNotebook(notebook,courseId=course) {
    const documents=courseDocuments.get(courseId) || [];
    courseDocuments.set(courseId,[notebook,...documents.filter(d=>d.id!==notebook.id)]);
    if(course===courseId)documentRequest?.edits.set(notebook.id,notebook);
  }
  async function listDocuments({quiet = false} = {}) {
    const request={edits:new Map()};
    documentRequest=request;
    try {
      const data = await ctx.api(`/api/courses/${encodeURIComponent(course)}/documents?summary=1`,{signal:AbortSignal.timeout(15000)});
      if (request!==documentRequest) return;
      const documents=[...request.edits.values(),...data.documents.filter(d=>(d.blankNote || d.hasSourcePdf) && !request.edits.has(d.id))];
      courseDocuments.set(course,documents);
      showDocuments(documents);
      const notice=$('[role=status]').textContent;
      if (!doc && (notice===loadingDocuments() || (!quiet && (!notice || notice===emptyDocuments())))) {
        status(documents.length ? '' : emptyDocuments());
      }
    } catch (error) {
      if (request===documentRequest) throw error;
    } finally {
      if (request===documentRequest) documentRequest=null;
    }
  }
  // The id matches the server's owner/course/request-scoped idempotent create.
  // Ink uses its final draft key even if the POST or its acknowledgement is lost.
  let creatingBlank=null;
  const blankRecords=new Map();
  const blankPrefix=()=>`studybridge.pending-blank.${owner}.${course}.`;
  function localBlankRecords() {
    const prefix=blankPrefix();
    if(!blankRecords.has(prefix)) {
      const records=new Map();
      try {
        for(let i=0;i<localStorage.length;i++) {
          const key=localStorage.key(i);
          if(!key?.startsWith(prefix))continue;
          const record=JSON.parse(localStorage.getItem(key));
          if(record?.requestId && key===prefix+record.id)records.set(record.id,record);
        }
      } catch {}
      blankRecords.set(prefix,records);
    }
    return blankRecords.get(prefix);
  }
  window.addEventListener('storage',event=>{
    if(!event.key || event.key.startsWith('studybridge.pending-blank.'))blankRecords.clear();
  });
  function postBlank(record, courseId=course) {
    return ctx.api(`/api/courses/${encodeURIComponent(courseId)}/notes`,{method:'POST',signal:AbortSignal.timeout(15000),
      body:{title:record.title,requestId:record.requestId,orientation:record.blankOrientation,paperTemplate:record.paperTemplate}});
  }
  function confirmBlank(job) {
    if(job.removed) return Promise.reject(Error(job.removed));
    if(job.promise) return job.promise;
    const {records,key}=job;
    job.promise=postBlank(job.record,job.courseId).then(async result=>{
      if(result.document.id!==job.record.id) throw Error('Unexpected notebook ID');
      // A recovered request can identify a notebook another device has already edited.
      if(job.restore && result.reused && creatingBlank===job && !dirty) {
        const cloud=await ctx.api(route('notes'));
        if(creatingBlank===job && !dirty) {items=cloud.items;version=cloud.version;paint();}
      }
      records.delete(job.record.id);
      try {localStorage.removeItem(key);} catch {}
      if(job.epoch!==epoch)return;
      rememberNotebook(result.document,job.courseId);
      if(creatingBlank!==job) return;
      creatingBlank=null;
      if(result.reused) showDocuments(courseDocuments.get(course));
      if(!dirty) status(t('已保存到云端','Saved to cloud'));
      syncControls();
    }).catch(error=>{
      job.promise=null;
      if(error.status===410) job.removed=t('原笔记已删除。点「保存」可将当前页另存为新笔记。','Notebook deleted. Click Save to keep this page as a new notebook.');
      const message=job.removed || t('云端尚未确认，可继续书写。点「保存」重试。','Cloud creation not confirmed. Keep writing or click Save to retry.');
      if(creatingBlank===job){status(message);syncControls();}
      throw Error(message);
    });
    return job.promise;
  }
  let titleEdit;
  function syncTitle() {
    if(titleEdit && (titleEdit.host!==host || titleEdit.doc!==doc || titleEdit.course!==course)) titleEdit=null;
    $('[data-note=rename]').hidden=!pdf?.paperTemplate || Boolean(titleEdit);
    $('[data-picker-toggle=document]').hidden=Boolean(titleEdit);
    $('[data-title-form]').hidden=!titleEdit;
    $('[data-title-message]').hidden=!titleEdit?.failed;
  }
  function editTitle(isNew=false) {
    const option=$('[data-document]').selectedOptions[0];
    if(!option?.hasAttribute('data-blank') || option.value!==doc) return;
    closePickers();
    titleEdit={host,course,doc,epoch,expected:option.textContent};
    const input=$('[data-title-input]');
    input.value=isNew?'':titleEdit.expected;
    const cancel=$('[data-title-cancel]');
    cancel.title=isNew?t('跳过命名','Skip naming'):t('取消重命名','Cancel renaming');
    cancel.setAttribute('aria-label',cancel.title);
    setTitleSaving(false);
    syncTitle();
    // Leave the whole sheet available for a stylus without opening a virtual keyboard.
    if(!isNew || !matchMedia('(pointer: coarse)').matches) {
      input.focus({preventScroll:true});
      input.select();
    }
  }
  function closeTitle() {
    const restore=$('[data-title-form]').contains(document.activeElement);
    titleEdit=null;
    syncTitle();
    if(restore) $('[data-note=rename]').focus({preventScroll:true});
  }
  function setTitleSaving(saving) {
    $('[data-title-input]').readOnly=saving;
    $('[data-title-cancel]').disabled=saving;
    const button=$('[data-title-submit]');
    button.disabled=saving;
    button.title=saving?t('保存中…','Saving…'):t('保存名称','Save name');
    button.setAttribute('aria-label',button.title);
  }
  function commitTitle() {
    const edit=titleEdit;
    if(!edit || edit.saving) return;
    const title=$('[data-title-input]').value.trim();
    if(!title || title===edit.expected) return closeTitle();
    edit.failed=false;
    edit.saving=writeTitle(edit,title);
    syncTitle();
    setTitleSaving(true);
  }
  async function writeTitle(edit,title) {
    try {
      // A new sheet is writable before its idempotent creation has been acknowledged.
      if(creatingBlank) await confirmBlank(creatingBlank);
      if(edit.epoch!==epoch) return;
      const result=await ctx.api(`/api/courses/${encodeURIComponent(edit.course)}/note-title/${encodeURIComponent(edit.doc)}`,
        {method:'PUT',body:{title,expected:edit.expected},signal:AbortSignal.timeout(15000)});
      if(edit.epoch!==epoch) return;
      const record=courseDocuments.get(edit.course)?.find(d=>d.id===edit.doc);
      if(record) rememberNotebook({...record,title:result.title},edit.course);
      if(edit.course===course) {
        const option=Array.from($('[data-document]').options).find(o=>o.value===edit.doc);
        if(option) option.textContent=result.title;
        syncPickers($('#note-document-menu').hidden ? undefined : 'document');
      }
      if(titleEdit===edit) closeTitle();
    } catch(error) {
      if(titleEdit!==edit || edit.course!==course || edit.doc!==doc) return;
      if(error.status===409) {
        await listDocuments({quiet:true}).catch(()=>{});
        if(titleEdit!==edit) return;
        closeTitle();
        status(t('笔记名称已在其他设备上更改，请核对后再改名。','The notebook changed on another device. Check its name before renaming.'));
        return;
      }
      edit.saving=null;
      edit.failed=true;
      setTitleSaving(false);
      syncTitle();
    }
  }
  function bindTitle() {
    const form=$('[data-title-form]');
    form.addEventListener('submit',event=>{event.preventDefault();commitTitle();});
    // Some browsers blur the field before a click without focusing the button.
    form.addEventListener('pointerdown',event=>{if(event.target.closest('button')) event.preventDefault();});
    $('[data-title-cancel]').addEventListener('click',closeTitle);
    form.addEventListener('focusout',event=>{
      if(!form.contains(event.relatedTarget) && !titleEdit?.failed) commitTitle();
    });
    form.addEventListener('keydown',event=>{
      event.stopPropagation();
      if(event.key==='Escape' && !event.isComposing && !titleEdit?.saving) {
        event.preventDefault();
        closeTitle();
      }
    });
    host.addEventListener('pointerdown',event=>{
      if(titleEdit && !titleEdit.failed && !form.contains(event.target) && !form.contains(document.activeElement)) commitTitle();
    });
  }
  const paperNames={
    plain:['白纸','Plain'],ruled:['横线','Ruled'],grid:['方格','Grid'],
    dotted:['点阵','Dot grid'],cornell:['康奈尔','Cornell']
  };
  function preferredPaper() {
    try {
      const saved=localStorage.getItem('studybridge.note-paper.'+owner);
      if(model.paperTypes.includes(saved))return saved;
    } catch {}
    return 'plain';
  }
  function showPaperDialog(forNotebook) {
    const dialog=$('[data-paper-dialog]');
    dialog.dataset.scope=forNotebook?'notebook':'new';
    dialog.querySelector('h3').textContent=forNotebook?t('更换整本纸张','Change paper for all pages'):t('选择纸张并新建笔记','Choose paper for a new notebook');
    const current=forNotebook?pdf.paperTemplate:preferredPaper();
    for(const option of dialog.querySelectorAll('[data-paper-choice]')){
      option.setAttribute('aria-pressed',String(option.dataset.paperChoice===current));
    }
    dialog.showModal();
    dialog.querySelector('[aria-pressed="true"]')?.focus();
  }
  async function selectPaper(template) {
    const dialog=$('[data-paper-dialog]');
    const forNotebook=dialog.dataset.scope==='notebook';
    dialog.close();
    if(!forNotebook){
      try {localStorage.setItem('studybridge.note-paper.'+owner,template);} catch {}
      $('[data-new-paper-name]').textContent=t(...paperNames[preferredPaper()]);
      return createBlankNote(template);
    }
    if(!pdf?.paperTemplate || pdf.paperTemplate===template)return;
    const token=epoch;
    await save();
    if(token!==epoch)return;
    const expected=pdf.paperTemplate;
    try {
      await ctx.api(`/api/courses/${encodeURIComponent(course)}/note-paper/${encodeURIComponent(doc)}`,
        {method:'PUT',body:{paperTemplate:template,expected}});
    } catch(error) {
      if(token===epoch)void listDocuments({quiet:true}).catch(()=>{});
      throw error;
    }
    if(token!==epoch)return;
    const option=$('[data-document]').selectedOptions[0];
    option.dataset.paper=template;
    const record=courseDocuments.get(course)?.find(item=>item.id===doc);
    if(record)rememberNotebook({...record,paperTemplate:template});
    pdf=blankPaper(pdf.numPages,option.dataset.blank,`/api/courses/${course}/note-source/${doc}`,template);
    await drawPage();
  }
  async function createBlankNote(template=preferredPaper()) {
    if(creatingBlank && !dirty && !creatingBlank.removed) { await save(); return; }
    const token=epoch;
    // Resume a request left by the previous editor version before issuing a new one.
    const legacyKey=`studybridge.blank.${owner}.${course}`;
    let oldRequest;
    try {oldRequest=sessionStorage.getItem(legacyKey);} catch {}
    const timestamp=new Date().toLocaleString(t('zh-CN','en'),{dateStyle:'short',timeStyle:'short'});
    const record={title:`${t('空白笔记','Blank note')} · ${timestamp}`,requestId:oldRequest || crypto.randomUUID(),
      blankNote:true,paperTemplate:template,blankOrientation:usesTabletPaper()?'landscape':'portrait',sourcePageCount:1};
    if(oldRequest) {
      await save();
      const result=await postBlank(record).catch(error=>{
        if(error.status===410) try {sessionStorage.removeItem(legacyKey);} catch {}
        throw error;
      });
      if(token!==epoch)return;
      rememberNotebook(result.document);showDocuments(courseDocuments.get(course));
      await openDocument(result.document.id);
      if(token!==epoch)return;
      $('[data-document]').value=doc;syncPickers();
      try {sessionStorage.removeItem(legacyKey);} catch {}
      return;
    }
    record.id=await blankId(record.requestId);
    if(token!==epoch)return;
    if(dirty) {
      // Keep the original page recoverable before detaching its in-flight save.
      try {localStorage.setItem(draftKey(),JSON.stringify({version,items}));}
      catch {await save();}
      if(token!==epoch)return;
      void save().catch(()=>{});
    }
    await showPendingBlank(record,false);
    if(token===epoch && doc===record.id) editTitle(true);
  }
  async function blankId(requestId) {
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([owner,course,requestId])));
    return 'doc_blank_'+Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  async function saveRemovedCopy(job) {
    if(job.copying || !confirm(t('原笔记已删除。将当前页另存为新笔记？','The original was deleted. Save this page as a new notebook?'))) return;
    job.copying=true;
    try {
      const record={...job.record,requestId:crypto.randomUUID()};
      record.id=await blankId(record.requestId);
      if(creatingBlank!==job || epoch!==job.epoch) return;
      // Keep the original draft until both new recovery keys are durable.
      const key=draftKey(), copyKey=`studybridge.notes.${owner}.${course}.${record.id}.1`;
      localStorage.setItem(copyKey,JSON.stringify({version:0,items}));
      localStorage.setItem(blankPrefix()+record.id,JSON.stringify(record));
      const local=JSON.parse(localStorage.getItem(key) || 'null');
      if(!local || JSON.stringify(local.items)===JSON.stringify(items)) {
        localStorage.removeItem(job.key);localStorage.removeItem(key);
        job.records.delete(job.record.id);
      }
      pageWrites.delete(key);
      clearTimeout(timer);
      await showPendingBlank(record,true);
    } finally {job.copying=false;}
  }
  async function showPendingBlank(record,restore) {
    localBlankRecords().set(record.id,record);
    try {localStorage.setItem(blankPrefix()+record.id,JSON.stringify(record));} catch {}
    const previous=pdf;
    pdf=blankPaper(1,record.blankOrientation,`/api/courses/${course}/note-source/${record.id}`,record.paperTemplate);
    doc=record.id; page=1; zoom=1; version=0; dirty=false;
    items=[];undo=[];redo=[];selectedSticky=-1;mode='pen';
    showDocuments(courseDocuments.get(course) || []);
    $('.note-work').hidden=false;
    $('.note-scroll').scrollTop=0;$('.note-scroll').scrollLeft=0;
    if(restore) {
      let draft;
      try {draft=JSON.parse(localStorage.getItem(draftKey()));} catch {}
      if(draft) {items=draft.items;version=draft.version;dirty=true;}
    }
    const job=creatingBlank={record,restore,promise:null,epoch,courseId:course,records:localBlankRecords(),key:blankPrefix()+record.id};
    status(t('可以书写 · 正在同步到云端…','Ready to write · Syncing to cloud…'));
    if(previous) Promise.resolve(previous.destroy()).catch(()=>{});
    void confirmBlank(job).catch(()=>{});
    await drawPage();
    if(restore && dirty){
      status(t('已恢复本机草稿，正在同步。','Local draft restored. Syncing…'));
      clearTimeout(timer); timer=setTimeout(()=>void save().catch(()=>{}),800);
    }
  }
  async function switchCourse(id, {background=false} = {}) {
    const token = epoch;
    if (dirty || pageWrites.has(draftKey()) || creatingBlank) {
      status(t('正在保存当前笔记…','Saving the current note…'));
      await save();
    }
    if (token !== epoch) return;
    documentRequest=null;
    selectedSticky=-1; course = id; doc = ''; items = []; dirty = false;
    thumbnailObserver?.disconnect(); thumbnailSource=null;
    const previous = pdf;
    pdf = null;
    $('.note-work').hidden = true;
    $('[data-course]').value=course;
    const cached=courseDocuments.get(course);
    showDocuments(cached || []);
    const notice=cached ? (cached.length ? '' : emptyDocuments()) : loadingDocuments();
    status(course ? notice : '');
    if (previous) Promise.resolve(previous.destroy()).catch(()=>{});
    if (!course) return;
    const loading=listDocuments();
    if (!background) return loading;
    void loading.catch(()=>{
      if(token===epoch && course===id && !doc && !busy) status(t('课程列表更新失败，请重新选择这门课程重试。','Could not refresh the list. Select this course again to retry.'));
    });
  }
  async function openCourse(id) {
    if (!host?.isConnected || busy || course===id || ![...$('[data-course]').options].some(option=>option.value===id)) return;
    const token = epoch;
    busy=true; syncControls();
    try { await switchCourse(id,{background:true}); }
    catch (error) { if (token===epoch) status(error.message); }
    finally { if (token===epoch) { busy=false; syncControls(); syncPickers(); } }
  }
  function download(content,name,type) {
    const url = URL.createObjectURL(new Blob([content],{type})); const a = document.createElement('a'); a.href=url; a.download=name; a.click(); setTimeout(() => URL.revokeObjectURL(url),60000);
  }
  function syncControls() {
    if(!host)return;
    host.setAttribute('aria-busy',String(busy));
    host.querySelectorAll('[data-note],[data-mode],[data-insert-image],[data-upload],[data-page],[data-pen-only],[data-picker-toggle],[data-sticky-color]').forEach(el=>{
      el.disabled=busy;
      if(el.dataset.note==='cancel-export') {el.disabled=false;el.hidden=!exportJob;}
    });
    const original=$('[data-download-original]');
    const hasOriginal=Boolean(doc && Array.from($('[data-document]').options).some(o=>o.value===doc && o.hasAttribute('data-original')));
    original.hidden=!hasOriginal;
    if(hasOriginal)original.href='/api/courses/'+encodeURIComponent(course)+'/note-original/'+encodeURIComponent(doc);
    else original.removeAttribute('href');
    $('[data-note=undo]').disabled=busy || !undo.length;
    $('[data-note=redo]').disabled=busy || !redo.length;
    $('[data-note=prev]').disabled=busy || !pdf || page<=1;
    $('[data-note=next]').disabled=busy || !pdf || page>=pdf.numPages;
    $('[data-note=zoom-out]').disabled=busy || zoom<=1;
    $('[data-note=zoom-in]').disabled=busy || zoom>=3;
    $('[data-note=new-blank]').disabled=busy || Boolean(creatingBlank?.promise && !dirty) || !$('[data-course]').value;
    $('[data-note=paper-new]').disabled=$('[data-note=new-blank]').disabled;
    $('[data-note=paper-change]').hidden=!pdf?.paperTemplate;
    syncTitle();
    $('[data-note=study]').disabled=busy || !$('[data-course]').value;
    $('[data-picker-toggle="document"]').disabled=busy || $('[data-document]').options.length<2;
    $('[data-ink-palette]').disabled=busy || !['pen','highlight','text'].includes(mode);
    $('[data-width]').disabled=busy || ['hand','eraser','text','sticky','lasso'].includes(mode);
  }
  async function exportFullPdf() {
    const job={canceled:false,token:epoch,source:pdf,host,course,doc,owner};
    exportJob=job;syncControls();
    const check=()=>{if(job.canceled || epoch!==job.token || pdf!==job.source)throw new Error(t('已取消导出，笔记未改变。','Export canceled. Notes are unchanged.'));};
    try {
      status(t('正在准备完整 PDF…','Preparing the complete PDF…'));
      // A save conflict must not prevent taking a copy of the student's own draft.
      await Promise.all([save().catch(()=>{}),titleEdit?.saving]);check();
      const saved=await ctx.api(`/api/courses/${job.course}/notes/${job.doc}?all=true`);check();
      const pages=new Map(saved.pages.map(p=>[p.page,p]));
      let includesDraft=dirty;
      const prefix=`studybridge.notes.${job.owner}.${job.course}.${job.doc}.`;
      for(let i=0;i<localStorage.length;i++) {
        const key=localStorage.key(i);if(!key?.startsWith(prefix))continue;
        const n=Number(key.slice(prefix.length));
        if(!Number.isInteger(n)||n<1||n>job.source.numPages)continue;
        const draft=JSON.parse(localStorage.getItem(key));
        if(!Array.isArray(draft?.items))throw new Error(t('本机草稿无法读取，请先检查对应页面。','A local draft could not be read. Check that page before exporting.'));
        pages.set(n,{page:n,items:draft.items});includesDraft=true;
      }
      pages.set(page,{page,items:JSON.parse(JSON.stringify(items))});
      const exporter=await import('/course-notes-export.mjs?v=1.10.0');check();
      const bytes=await exporter.exportPdf({source:job.source,pages:[...pages.values()],check,
        progress:(current,total)=>{check();status(t('正在导出标注页 ','Exporting annotated pages ')+`${current} / ${total}`);}});
      check();
      const title=$('[data-document]').selectedOptions[0]?.textContent || 'course-notes';
      download(bytes,title.replace(/\.pdf$/i,'')+'-notes.pdf','application/pdf');
      status(includesDraft?t('完整 PDF 已导出，包含本机未同步草稿；云端笔记未被覆盖。','Complete PDF exported, including unsynced local drafts; cloud notes were not overwritten.'):t('完整 PDF 已导出，包含全部页面和笔记。','Complete PDF exported with all pages and notes.'));
    } finally {if(exportJob===job)exportJob=null;syncControls();}
  }
  function editText(point,index) {
    const dialog = $('[data-text-dialog]'), input = dialog.querySelector('textarea');
    dialog.querySelector('label').firstChild.textContent=items[index]?.type==='sticky'?t('便签文字','Sticky note text'):t('文字笔记（清空可删除）','Text note (empty to delete)');
    input.value = index === undefined ? '' : items[index].text;
    dialog.returnValue='cancel'; dialog.showModal(); input.focus();
    dialog.onclose = () => {
      if (dialog.returnValue !== 'save') return;
      if(index===undefined && !input.value.trim())return;
      if(index!==undefined && input.value===items[index]?.text)return;
      remember();
      if (items[index]?.type==='sticky') items[index].text=input.value;
      else if (index !== undefined) { if (input.value.trim()) items[index].text = input.value; else items.splice(index,1); }
      else if (input.value.trim()) items.push({type:'text',x:point[0],y:point[1],text:input.value,color:inkColors.pen,width:.022});
      changed();
    };
  }
  function putMedia(item, index) {
    const next = items.slice();
    if (index === undefined) index = next.length;
    next[index] = item;
    model.validate({version,items:next});
    remember(); items = next; selectedSticky = index; mode = 'hand'; changed();
    $('svg.note-ink').focus({preventScroll:true});
  }
  function editMap(index) {
    const dialog = $('[data-map-dialog]'), input = dialog.querySelector('textarea');
    const current = items[index], origin = draftKey(), token = epoch;
    input.value = current?.outline ?? t('中心主题\n  分支一\n    要点\n  分支二','Main topic\n  First branch\n    Detail\n  Second branch');
    input.setCustomValidity('');
    input.oninput = () => input.setCustomValidity('');
    dialog.querySelector('form').onsubmit = event => {
      if (event.submitter?.value !== 'save') return;
      if (epoch !== token || draftKey() !== origin) { dialog.close(); event.preventDefault(); return; }
      const outline = input.value.replace(/\t/g,'  ').trimEnd();
      try {
        model.mapNodes(outline);
        putMedia({...current,type:'mindmap',x:current?.x??.14,y:current?.y??.20,w:current?.w??.72,h:current?.h??.40,color:current?.color??inkColors.pen,outline},index);
      } catch (error) {
        event.preventDefault();
        input.setCustomValidity(error.statusCode === 413 ? t('本页空间已满。','This page is full.') : t('首行填写中心主题。每层缩进两个空格，最多四层、24 个主题，每个主题最多 64 字。','Start with one root. Use two spaces per level, up to four levels and 24 topics of 64 characters each.'));
        input.reportValidity();
      }
    };
    dialog.showModal(); input.focus();
  }
  async function insertPhoto(file, token) {
    if (!/\.(jpe?g|png)$/i.test(file.name) || file.size > 20*1024*1024) throw Error(t('请选择 20 MB 以内的 JPG 或 PNG 图片。','Choose a JPG or PNG up to 20 MB.'));
    const image = new Image(), url = URL.createObjectURL(file);
    try {
      image.src = url; await image.decode();
      const canvas = document.createElement('canvas');
      let side = Math.min(1440, Math.max(image.naturalWidth,image.naturalHeight)), src;
      do {
        const scale = side / Math.max(image.naturalWidth,image.naturalHeight);
        canvas.width = Math.max(1,Math.round(image.naturalWidth*scale));
        canvas.height = Math.max(1,Math.round(image.naturalHeight*scale));
        const g = canvas.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0,0,canvas.width,canvas.height);
        g.drawImage(image,0,0,canvas.width,canvas.height);
        src = canvas.toDataURL('image/jpeg',.82);
        side *= .75;
      } while (src.length > 120000 && side >= 1);
      if (epoch !== token) return;
      const aspect = Number($('svg.note-ink').dataset.ratio) * canvas.width / canvas.height;
      const w = Math.max(.08, Math.min(.56,.48*aspect)), h = Math.max(.05,Math.min(.48,w/aspect));
      putMedia({type:'image',x:(1-w)/2,y:(1-h)/2,w,h,src});
    } finally { URL.revokeObjectURL(url); }
  }
  let importList=[], importTimer, importSequence=0, importVisit;
  const uploads=new Map();
  function renderImports() {
    const panel=$('[data-imports]');
    if(!panel)return;
    const rows=new Map(importList.map(job=>[job.id,job]));
    for(const job of uploads.values()) if(!rows.has(job.id))rows.set(job.id,job);
    const labels={uploading:t('正在上传','Uploading'),queued:t('等待处理','Queued'),working:t('正在准备课件','Preparing pages'),filing:t('正在归档','Filing'),choose:t('请选择归属课程','Choose a course'),ready:t('课件已就绪','Ready to open')};
    const html=[...rows.values()].map(job=>{
      const button=(action,label)=>`<button type="button" data-import-action="${action}" data-import-id="${esc(job.id)}">${label}</button>`;
      const open=job.state==='ready'?button('open',t('打开','Open')):job.state==='choose'?button('choose',t('选择课程','Choose course')):'';
      const close=['ready','failed','choose'].includes(job.state)?button('dismiss',job.state==='choose'?t('取消','Cancel'):t('关闭提示','Dismiss')):'';
      return `<div><strong>${esc(job.name)}</strong><span>${esc(labels[job.state] || job.error || t('导入失败','Import failed'))}</span>${open}${close}</div>`;
    }).join('');
    if(panel.innerHTML!==html)panel.innerHTML=html;
    panel.hidden=!rows.size;
  }
  async function refreshImports() {
    clearTimeout(importTimer);
    if(!host?.isConnected || !owner)return;
    const token=epoch,seq=++importSequence;
    let retry=false;
    try {
      const result=await ctx.api('/api/note-imports');
      if(token!==epoch || seq!==importSequence)return;
      const readyForCurrentCourse = result.imports?.some(job=>job.state==='ready' && job.courseId===course &&
        !importList.some(previous=>previous.id===job.id && previous.state==='ready'));
      if(readyForCurrentCourse)await listDocuments({quiet:true});
      if(token!==epoch || seq!==importSequence)return;
      if(Array.isArray(result.imports))importList=result.imports;
      for(const job of importList)uploads.delete(job.id);
      renderImports();
    } catch { retry=true; /* Keep the last progress while offline. */ }
    if(token===epoch && seq===importSequence && (retry || [...uploads.values()].some(j=>j.state==='uploading') || importList.some(j=>['queued','working','filing'].includes(j.state)))) {
      importTimer=setTimeout(refreshImports,retry ? 8000 : 1600);
    }
  }
  async function uploadMaterial(file) {
    const token=epoch;
    if (!/\.(pdf|pptx?|docx?|jpe?g|png)$/i.test(file.name) || !file.size || file.size>50*1024*1024) {
      status(t('请选择 50 MB 以内的 PDF、PPT、Word 或图片。','Choose a PDF, PowerPoint, Word file or image up to 50 MB.'));return;
    }
    const id=crypto.randomUUID(), job={id,name:file.name,state:'uploading'};
    uploads.set(id,job);renderImports();
    try {
      const response=await fetch('/api/note-imports/'+id+'?name='+encodeURIComponent(file.name),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/octet-stream'},body:file});
      const result=await response.json();
      if(!response.ok)throw Error(result.error || t('上传失败','Upload failed'));
      if(token!==epoch)return;
      uploads.delete(id);importList=importList.filter(j=>j.id!==id).concat(result);
    } catch(error) {
      if(token!==epoch)return;
      uploads.set(id,{...job,state:'failed',error:error.message});
    }
    renderImports();void refreshImports();
  }
  async function handleImport(action,id,token) {
    const job=importList.find(j=>j.id===id);
    if(!job){
      if(action==='dismiss'){uploads.delete(id);renderImports();}return;
    }
    const url='/api/note-imports/'+id;
    if(action==='choose'){
      const selected=await chooseFiling(job);
      if(selected && token===epoch)await ctx.api(url,{method:'PATCH',body:{courseId:selected}});
    }
    if(action==='open' && job.state==='ready') {
      await save();if(token!==epoch)return;
      if(course!==job.courseId)await switchCourse(job.courseId);else await listDocuments();
      if(token!==epoch)return;
      const id='doc_'+job.id;
      await openDocument(id);if(token!==epoch)return;
      $('[data-document]').value=id;syncPickers();
    }
    if((action==='open'||action==='dismiss') && token===epoch)await ctx.api(url,{method:'DELETE'});
    if(token===epoch)await refreshImports();
  }
  async function chooseFiling(match) {
    const token = epoch;
    const data = await ctx.api('/api/courses');
    if (token !== epoch) return null;
    const courses = data.courses.filter(c => c.chatType !== 'general' && c.name !== 'Schedule & Deadlines');
    if (!courses.length) throw new Error(t('请先在学习区建立课程，再上传课件。','Create a course in Study first, then upload your PDF.'));
    const dialog = $('[data-filing-dialog]'), select = dialog.querySelector('select');
    select.innerHTML = `<option value="">${t('请选择归属课程','Choose the destination course')}</option>` + courses.map(c => `<option value="${esc(c.id)}">${esc(c.name)}${c.term ? ' · ' + esc(c.term) : ''}</option>`).join('');
    dialog.querySelector('p').textContent = match.reason === 'ambiguous'
      ? t('识别到多个课程或学期，请选择归属。','Multiple courses or terms match. Choose the destination.')
      : t('未能明确匹配已有课程，请选择归属。','No clear course match. Choose the destination.');
    dialog.returnValue = 'cancel'; dialog.showModal(); select.focus();
    return new Promise(resolve => { dialog.onclose = () => resolve(token === epoch && dialog.returnValue === 'save' ? select.value : null); });
  }
  function bindPaperWheel(viewport) {
    let lastTime = -Infinity, lastDirection = 0, edgeSince = null, handoff = false;
    let previous = 0, peak = 0, quiet = 0, candidate = null;
    function atEdge(element, direction) {
      return direction < 0 ? element.scrollTop <= .5 :
        element.scrollHeight - element.clientHeight - element.scrollTop <= .5;
    }
    viewport.addEventListener('wheel', event => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey ||
          event.altKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      if (viewport.closest('.note-focus')) { lastTime = -Infinity; return; }
      const direction = Math.sign(event.deltaY);
      const edge = atEdge(viewport, direction);
      const now = event.timeStamp, gap = now - lastTime;
      const restart = direction !== lastDirection || gap >= 900;
      let unit = 1;
      if (event.deltaMode === 1) unit = parseFloat(getComputedStyle(viewport).lineHeight) || 16;
      if (event.deltaMode === 2) unit = viewport.clientHeight;
      const size = Math.abs(event.deltaY * unit);
      let trigger = '';
      if (restart || !edge) {
        handoff = false; candidate = null; edgeSince = null; quiet = 0; peak = 0;
      }
      if (edge && !restart && !handoff) {
        // A clear, recent pause is sufficient. A short gap or a second impulse
        // inside an inertial tail needs corroboration from two wheel samples.
        if (gap >= 80) trigger = '短暂停顿';
        else if (candidate && now - candidate.time <= 75 && size >= Math.max(2, candidate.size * .72)) {
          trigger = candidate.reason;
        } else {
          candidate = null;
          if (edgeSince !== null && now - edgeSince >= 55 && size >= 2) {
            if (gap >= 28 && size >= Math.max(2,previous * 1.2)) candidate = {time:now,size,reason:'短间隔后再次滚动'};
            else if (quiet >= 3 && size >= Math.max(3, previous * 1.7, previous + 2))
              candidate = {time:now,size,reason:'惯性减弱后再次加力'};
          }
        }
        if (trigger) handoff = true;
      }
      if (edge) {
        if (edgeSince === null) edgeSince = now;
        peak = Math.max(peak,size);
        quiet = size <= Math.max(1.5,peak * .25) ? quiet + 1 : 0;
      }
      previous = size; lastTime = now; lastDirection = direction;
      if (!handoff) return;
      const root = document.scrollingElement;
      let outer = viewport.parentElement;
      while (outer && outer !== root) {
        if (!atEdge(outer,direction) && /^(auto|scroll|overlay)$/.test(getComputedStyle(outer).overflowY)) break;
        outer = outer.parentElement;
      }
      outer = outer || root;
      if (!outer || atEdge(outer,direction)) return;
      if (event.cancelable) event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 2 ? outer.clientHeight : unit);
      outer.scrollTop = Math.max(0,Math.min(outer.scrollHeight - outer.clientHeight,outer.scrollTop + delta));
    }, {passive:false});
  }
  function bind() {
    host.addEventListener('click',async event => {
      const button = event.target.closest('button'); if (!button) return;
      const action = button.dataset.note;
      if (button.dataset.inkColor) {
        if (button.matches(':disabled')) return;
        finishGesture(false);
        inkColors[paletteMode()] = button.dataset.inkColor;
        paint();
        return;
      }
      if(action==='cancel-export') {if(exportJob)exportJob.canceled=true;return;}
      if(busy || (!action && !button.dataset.mode && !button.dataset.pickerToggle && !button.dataset.pickerOption && !button.dataset.importAction))return;
      if (action==='ink-delete' && (pointer!==undefined || !selectedInk.length)) return;
      let locked=false;const operationEpoch=epoch;
      try {
        if (button.dataset.pickerToggle) {
          const open=button.getAttribute('aria-expanded')==='true';
          if (open) closePickers(); else openPicker(button.dataset.pickerToggle);
          return;
        }
        if (button.dataset.pickerOption) {
          const key=button.dataset.pickerOption, select=$(`[data-${key}]`);
          select.value=button.dataset.value; closePickers(); syncPickers();
          $(`[data-picker-toggle="${key}"]`).focus();
          select.dispatchEvent(new Event('change',{bubbles:true})); return;
        }
        if(action==='rename'){editTitle();return;}
        if(action==='paper-new' || action==='paper-change'){showPaperDialog(action==='paper-change');return;}
        // Disabling a focused toolbar button can move keyboard focus to the document body.
        if ((button.dataset.mode || ['undo','redo','save','ink-delete','sticky-delete','sticky-text'].includes(action)) && pdf) {
          svg.focus({preventScroll:true});
        }
        finishGesture(false);busy=true;locked=true;syncControls();
        if(button.dataset.importAction) {await handleImport(button.dataset.importAction,button.dataset.importId,operationEpoch);return;}
        if (button.dataset.mode) { if (button.dataset.mode==='lasso') selectedSticky=-1; mode = button.dataset.mode; paint(); }
        const sticky=items[selectedSticky];
        if(action==='ink-copy' && selectedInk.length) {
          const box = model.inkBounds(selectedInk);
          const delta = model.inkDelta(box, box.right > .975 ? -.025 : .025, box.bottom > .975 ? -.025 : .025);
          const copies = selectedInk.map(item => model.shiftInk(item, delta));
          model.validate({version, items:items.concat(copies)});
          remember(); items.push(...copies); selectedInk=copies; changed();
          svg.focus({preventScroll:true});
        }
        if (action==='ink-delete') {
          const selection = new Set(selectedInk);
          remember();
          items = items.filter(item => !selection.has(item));
          selectedInk = [];
          changed();
        }
        if(action==='paper-choice'){await selectPaper(button.dataset.paperChoice);return;}
        if(action==='paper-cancel'){$('[data-paper-dialog]').close();return;}
        if(action==='map-new') editMap();
        if(action==='map-edit' && sticky?.type==='mindmap') editMap(selectedSticky);
        if(action==='media-delete' && model.isMedia(sticky)) {remember();items.splice(selectedSticky,1);selectedSticky=-1;changed();}
        if(action==='sticky-text' && sticky?.type==='sticky') editText(null,selectedSticky);
        if(action==='sticky-copy' && sticky?.type==='sticky') insertStickyCopy(sticky);
        if(action==='sticky-delete' && sticky?.type==='sticky') {remember();items.splice(selectedSticky,1);selectedSticky=-1;changed();}
        if (action === 'pdf') await exportFullPdf();
        if (action === 'save') await (creatingBlank?.removed ? saveRemovedCopy(creatingBlank) : save());
        if (action === 'new-blank' && course) await createBlankNote();
        if (action === 'add-course') {
          closePickers(); await save();
          if(epoch!==operationEpoch)return;
          const created=await ctx.addStudyCourse();
          if(created && epoch===operationEpoch) {
            await mount({...ctx,courseId:'',courses:[created,...ctx.courses.filter(item=>item.id!==created.id)]});
            await switchCourse(created.id);
            $('[data-course]').value=course; syncPickers();
          }
        }
        if (action === 'study' && course) { await save(); await ctx.openStudyCourse(course); }
        if (action === 'focus') { host.classList.toggle('note-focus'); button.textContent=host.classList.contains('note-focus')?t('退出专注','Exit focus'):t('专注书写','Focus'); }
        if (action === 'undo' && undo.length) { selectedSticky=-1; redo.push(JSON.stringify(items)); items=JSON.parse(undo.pop()); changed(); }
        if (action === 'redo' && redo.length) { selectedSticky=-1; undo.push(JSON.stringify(items)); items=JSON.parse(redo.pop()); changed(); }
        if (action === 'pages') {const rail=$('[data-page-list]');rail.hidden=!rail.hidden;updatePageList();}
        if (action === 'goto-page') await loadPage(Number(button.dataset.pageNumber));
        if (action === 'add-page') {
          await save();
          const result=await ctx.api(route('notes'),{method:'POST',body:{expectedPages:pdf.numPages}});
          if (epoch!==operationEpoch) return;
          const option=Array.from($('[data-document]').options).find(o=>o.value===doc);
          if(option?.hasAttribute('data-blank')) {
            option.dataset.pages=result.page;
            const notebook=courseDocuments.get(course)?.find(d=>d.id===doc);
            if(notebook)rememberNotebook({...notebook,sourcePageCount:result.page});
          }
          await openDocument(doc); await loadPage(result.page);
        }
        if (action === 'prev' && page>1) await loadPage(page-1);
        if (action === 'next' && page<pdf.numPages) await loadPage(page+1);
        if (action === 'zoom-in' || action === 'zoom-out') { zoom=Math.max(1,Math.min(3,zoom+(action==='zoom-in' ? .25 : -.25))); await drawPage(); }
        if (action === 'backup') download(JSON.stringify({course,document:doc,page,version,items},null,2),`notes-${page}.json`,'application/json');
        if (action === 'reload' && confirm(t('读取云端将替换本机这一页草稿。请先导出草稿备份。继续？','Reloading replaces this local draft. Export a backup first. Continue?'))) {
          const key=draftKey(), pending=pageWrites.get(key);
          if(pending?.promise)await pending.promise.catch(()=>{});
          if(operationEpoch!==epoch)return;
          if(creatingBlank)await confirmBlank(creatingBlank);
          const cloud=await ctx.api(route('notes'));
          if(operationEpoch!==epoch)return;
          pageWrites.delete(key); dirty=false;
          try { localStorage.removeItem(key); } catch {}
          await loadPage(page,cloud);
        }
        if (action === 'image') {
          const canvas = document.createElement('canvas'), base=$('.note-sheet canvas'); canvas.width=base.width; canvas.height=base.height;
          const g=canvas.getContext('2d'); g.drawImage(base,0,0);
          const svg=$('svg.note-ink').cloneNode(true); svg.querySelectorAll('[data-sticky-control], [data-lasso-overlay]').forEach(el=>el.remove()); svg.setAttribute('xmlns','http://www.w3.org/2000/svg'); svg.setAttribute('width',canvas.width); svg.setAttribute('height',canvas.height);
          const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
          try { const img=new Image(); img.src=url; await img.decode(); g.drawImage(img,0,0); canvas.toBlob(blob => { if(blob) download(blob,`notes-page-${page}.png`,'image/png'); }); } finally { URL.revokeObjectURL(url); }
        }
      } catch(e) { if(epoch===operationEpoch)status(e.message); } finally {if(locked && epoch===operationEpoch){busy=false;paint();}}
    });
    host.addEventListener('change', async event => {
      const el=event.target; if (busy || el.matches('[data-title-input]')) return;
      if(el.matches('[data-upload]')) {
        const file=el.files[0];el.value='';
        if(file)void uploadMaterial(file);return;
      }
      const operationEpoch=epoch;finishGesture(false); busy=true; syncControls();
      try {
        if (el.matches('[data-course]')) { try { if(el.value!==course || !doc) await switchCourse(el.value,{background:true}); } finally { el.value=course; syncPickers(); } }
        if (el.matches('[data-document]') && el.value) { try { await openDocument(el.value); } finally { el.value=doc; syncPickers(); } }
        if (el.matches('[data-page]')) { const n=Number(el.value); if (Number.isInteger(n) && n>=1 && n<=pdf.numPages) await loadPage(n); else el.value=page; }
        if (el.matches('[data-sticky-color]') && items[selectedSticky]?.type==='sticky') {remember();items[selectedSticky].background=el.value;changed();}
        if (el.matches('[data-color]')) { inkColors[paletteMode()]=el.value; paint(); }
        if (el.matches('[data-width]')) { width=Number(el.value); paint(); }
        if (el.matches('[data-pen-only]')) { penOnly=el.checked; paint(); }
        if (el.matches('[data-insert-image]') && el.files[0]) await insertPhoto(el.files[0],operationEpoch);
      } catch(e) { if(epoch===operationEpoch)status(e.message); } finally { if(epoch===operationEpoch) { busy=false; if (el.matches('[data-upload],[data-insert-image]')) { el.value=''; el.disabled=false; } syncControls(); paint(); } }
    });
    bindTitle();
    bindPaperWheel($('.note-scroll'));
    const svg=$('svg.note-ink'); let pointer,gesture,last,initial,pan,stickyStart,stickyOrigin,stickyStroke,resizeDirection;
    function insertStickyCopy(source) {
      const copy = model.transformSticky(structuredClone(source), .025, .025);
      model.validate({version:0, items:[...items, copy]});
      remember();
      items.push(copy);
      selectedSticky = items.length - 1;
      changed();
      svg.focus({preventScroll:true});
    }
    const point = e => { const r=svg.getBoundingClientRect(); return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))].map(n=>Math.round(n*100000)/100000); };
    function erase(from,to) {
      const size=svg.getBoundingClientRect();
      const remaining=erasePreview.filter((item,i)=>{
        if(item.type==='sticky'||model.isMedia(item))return true;
        let box;
        if(item.type==='text') {
          const rect=svg.querySelector(`[data-index="${i}"]`)?.getBoundingClientRect();
          if(rect)box={x:rect.left-size.left,y:rect.top-size.top,width:rect.width,height:rect.height};
        }
        return !model.hit(item,from,to,size,box);
      });
      if(remaining.length!==erasePreview.length){erasePreview=remaining;paint();}
    }
    function eraseSticky(from,to) {
      const note=erasePreview[selectedSticky],r=svg.getBoundingClientRect();
      const local=p=>[(p[0]-note.x)/note.w,(p[1]-note.y)/note.h];
      note.ink=note.ink.filter(ink=>!model.hit(ink,local(from),local(to),{width:r.width*note.w,height:r.height*note.h}));
    }
    let lassoLine, movingNodes, dragBounds;
    function updateLasso(p) {
      if (gesture === 'ink-move') {
        inkOffset = model.inkDelta(dragBounds, p[0]-stickyOrigin[0], p[1]-stickyOrigin[1]);
        const translation = `translate(${inkOffset[0]*1000} ${inkOffset[1]*1000*Number(svg.dataset.ratio)})`;
        for (const node of movingNodes) node.setAttribute('transform',translation);
      } else {
        const previous=lassoPath.at(-1);
        if (previous && Math.hypot(p[0]-previous[0],p[1]-previous[1]) < .002) return;
        lassoPath.push(p);
        const sample=svg.createSVGPoint();
        sample.x=p[0]*1000; sample.y=p[1]*1000*Number(svg.dataset.ratio);
        lassoLine.points.appendItem(sample);
      }
    }
    finishGesture=cancel=>{
      if(pointer===undefined)return;
      const id=pointer;pointer=undefined;
      if(svg.hasPointerCapture(id))svg.releasePointerCapture(id);
      if (gesture==='lasso') {
        if (!cancel) selectedInk=model.lassoInk(items,lassoPath);
        lassoLine=null; lassoPath=[];
      } else if (gesture==='ink-move') {
        if (!cancel && inkOffset.some(Boolean)) {
          const moved=new Map(selectedInk.map(item=>[item,model.shiftInk(item,inkOffset)]));
          const next=items.map(item=>moved.get(item) || item);
          try {
            model.validate({version,items:next});
            remember(); items=next; selectedInk=[...moved.values()]; changed();
          } catch(error) {status(error.message);}
        }
        movingNodes=null;
      } else if(gesture==='eraser' || gesture?.startsWith('sticky-')) {
        const remaining=erasePreview;erasePreview=null;
        if(!cancel && JSON.stringify(remaining)!==initial) {items=remaining;undo.push(initial);if(undo.length>60)undo.shift();redo=[];changed();}
      } else if(stroke && !cancel) {remember();items.push(stroke);stroke=null;changed();}
      stroke=null;gesture=null;pan=null;stickyStroke=null;paint();
    };
    svg.addEventListener('pointerdown',e=>{
      if(busy || !pdf || pointer!==undefined || e.button>0)return;
      // Finger panning remains native, including pinch zoom; stylus/mouse can draw.
      if(e.pointerType==='touch' && penOnly && ['pen','highlight','eraser','lasso'].includes(mode))return;
      if(e.pointerType==='touch' && mode==='hand' && !e.target.closest('[data-sticky],[data-media],[data-sticky-control]'))return;
      e.preventDefault();
      const p=point(e),target=e.target.closest('[data-index]'),index=target?Number(target.dataset.index):undefined;
      const sticky=items[index]?.type==='sticky'?items[index]:null;
      svg.focus({preventScroll:true});
      if (mode==='lasso') {
        pointer=e.pointerId; svg.setPointerCapture(pointer);
        if (e.target.hasAttribute('data-ink-selection')) {
          gesture='ink-move'; stickyOrigin=p; inkOffset=[0,0];
          dragBounds=model.inkBounds(selectedInk);
          movingNodes=[...svg.children].filter(node=>node.hasAttribute('data-ink-selection') ||
            (node.hasAttribute('data-index') && selectedInk.includes(items[Number(node.dataset.index)])));
        } else {
          gesture='lasso'; lassoPath=[];
          lassoLine=document.createElementNS(svg.namespaceURI,'polygon');
          lassoLine.setAttribute('data-lasso-overlay','');
          svg.append(lassoLine); updateLasso(p);
        }
        return;
      }
      if(model.isMedia(items[index]) && mode==='hand') {
        selectedSticky=index; pointer=e.pointerId; svg.setPointerCapture(pointer);
        initial=JSON.stringify(items); erasePreview=items.slice(); stickyStart=items[index]; stickyOrigin=p;
        resizeDirection=e.target.dataset.resize;
        gesture=resizeDirection?'sticky-resize':'sticky-move'; paint(); return;
      }
      if(sticky) {
        selectedSticky=index;
        if(mode==='text'){editText(null,index);paint();return;}
        pointer=e.pointerId;svg.setPointerCapture(pointer);initial=JSON.stringify(items);erasePreview=JSON.parse(initial);
        last=p;stickyOrigin=p;stickyStart=JSON.parse(JSON.stringify(sticky));
        if(mode==='eraser'){gesture='sticky-erase';eraseSticky(p,p);}
        else if(e.target.dataset.resize) {
          gesture='sticky-resize';
          resizeDirection=e.target.dataset.resize;
        }
        else if(['pen','highlight'].includes(mode)) {
          gesture='sticky-ink';
          stickyStroke={type:mode,color:activeInkColor(),width:Math.min(.1,width*(mode==='highlight'?7:1)/sticky.w),points:[[(p[0]-sticky.x)/sticky.w,(p[1]-sticky.y)/sticky.h]]};
          if(sticky.ink.length>=500){pointer=undefined;svg.releasePointerCapture(e.pointerId);erasePreview=null;status(t('便签笔画已满，请新建便签。','This note is full. Add another sticky note.'));return;}
          erasePreview[index].ink.push(stickyStroke);
        } else gesture='sticky-move';
        paint();return;
      }
      selectedSticky=-1;
      if(mode==='sticky') {remember();items.push(model.sticky(p));selectedSticky=items.length-1;changed();return;}
      if(mode==='text'){editText(p,items[index]?.type==='text'?index:undefined);return;}
      pointer=e.pointerId;gesture=mode;last=p;svg.setPointerCapture(pointer);
      if(mode==='hand') {
        const scroll=$('.note-scroll');pan={x:e.clientX,y:e.clientY,left:scroll.scrollLeft,top:scroll.scrollTop};svg.style.cursor='grabbing';return;
      }
      if(mode==='eraser'){initial=JSON.stringify(items);erasePreview=items.slice();erase(p,p);return;}
      stroke={type:mode,color:activeInkColor(),width:mode==='highlight'?width*7:width,points:[p]};paint();
    });
    svg.addEventListener('pointermove',e=>{
      if(e.pointerId!==pointer)return;e.preventDefault();
      if (gesture==='lasso' || gesture==='ink-move') {updateLasso(point(e));return;}
      if(gesture==='hand') {
        const scroll=$('.note-scroll');scroll.scrollLeft=pan.left+pan.x-e.clientX;scroll.scrollTop=pan.top+pan.y-e.clientY;return;
      }
      if(gesture==='sticky-move'||gesture==='sticky-resize') {
        const p=point(e);erasePreview[selectedSticky]=model.transformSticky(stickyStart,p[0]-stickyOrigin[0],p[1]-stickyOrigin[1],gesture==='sticky-resize' && resizeDirection);paint();return;
      }
      const liveLine = stroke && svg.lastElementChild?.tagName.toLowerCase()==='polyline' ? svg.lastElementChild : null;
      for(const sample of e.getCoalescedEvents?.().length?e.getCoalescedEvents():[e]) {
        const p=point(sample);
        if(gesture==='sticky-erase')eraseSticky(last,p);
        else if(gesture==='sticky-ink') {
          if(stickyStroke.points.length<12000)stickyStroke.points.push([Math.max(0,Math.min(1,(p[0]-stickyStart.x)/stickyStart.w)),Math.max(0,Math.min(1,(p[1]-stickyStart.y)/stickyStart.h))]);
        } else if(gesture==='eraser')erase(last,p);
        else if(stroke && stroke.points.length<12000) {
          stroke.points.push(p);
          if (liveLine) {
            const next=svg.createSVGPoint();next.x=p[0]*1000;next.y=p[1]*1000*Number(svg.dataset.ratio);
            liveLine.points.appendItem(next);
          }
        }
        last=p;
      }
      if(gesture!=='eraser' && !liveLine)paint();
    });
    svg.addEventListener('pointerup',e=>{if(e.pointerId===pointer){
        if(gesture==='lasso' || gesture==='ink-move')updateLasso(point(e));
        finishGesture(false);
      }});
    svg.addEventListener('pointercancel',e=>{if(e.pointerId===pointer)finishGesture(true);});
    svg.addEventListener('lostpointercapture',e=>{if(e.pointerId===pointer)finishGesture(false);});
    const clipboardType = 'application/x-studybridge-sticky+json';
    function copySelection(event) {
      const note = items[selectedSticky];
      if (!event.clipboardData || event.defaultPrevented || busy || pointer !== undefined || note?.type !== 'sticky') return;
      const json = JSON.stringify(note);
      // The HTML flavor carries the note through clipboards that only preserve standard formats.
      event.clipboardData.setData('text/plain', note.text);
      event.clipboardData.setData('text/html', `<span data-studybridge-sticky="${esc(json)}">${esc(note.text)}</span>`);
      try { event.clipboardData.setData(clipboardType, json); } catch { /* Standard HTML already contains the note. */ }
      event.preventDefault();
      if (event.type === 'cut') $('[data-note=sticky-delete]').click();
    }
    svg.addEventListener('copy', copySelection);
    svg.addEventListener('cut', copySelection);
    svg.addEventListener('paste', event => {
      if (!event.clipboardData || event.defaultPrevented || busy || !pdf || pointer !== undefined) return;
      let json = event.clipboardData.getData(clipboardType);
      if (!json) {
        const html = event.clipboardData.getData('text/html');
        if (!html.includes('data-studybridge-sticky=') || html.length > 2000000) return;
        const template = document.createElement('template');
        template.innerHTML = html;
        json = template.content.querySelector('[data-studybridge-sticky]')?.dataset.studybridgeSticky;
      }
      if (!json) return;
      event.preventDefault();
      try {
        if (json.length > 260000) throw new Error();
        const note = JSON.parse(json);
        if (note?.type !== 'sticky') throw new Error();
        const [validated] = model.validate({version:0,items:[note]});
        insertStickyCopy(validated);
      } catch (error) {
        status(error.statusCode === 413 ? t('本页空间已满','This page is full.') : t('无法粘贴此便签','Could not paste this sticky note.'));
      }
    });
    host.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey ||
          event.target.isContentEditable || event.target.closest('input, textarea, select, dialog, .note-field') || !pdf) return;
      const key = event.key.toLowerCase();
      const primary = Boolean(event.ctrlKey) !== Boolean(event.metaKey);
      const onCanvas = event.target === svg;
      const selected = onCanvas && items[selectedSticky]?.type === 'sticky';
      let action;
      if (primary) {
        if (key === 'z') action = event.shiftKey ? 'redo' : 'undo';
        if (!event.shiftKey) {
          if (key === 'y' && event.ctrlKey) action = 'redo';
          if (key === 's') action = 'save';
          if (key === 'd' && onCanvas && selectedInk.length) action='ink-copy';
          if (key === 'd' && selected) action = 'sticky-copy';
        }
      } else if (onCanvas && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
        if (key === 'escape' && (pointer !== undefined || selected || selectedInk.length)) {
          event.preventDefault();
          if (pointer !== undefined) finishGesture(true);
          else { selectedSticky = -1; selectedInk=[]; paint(); }
          return;
        }
        if (onCanvas && model.isMedia(items[selectedSticky])) {
          if (key==='delete' || key==='backspace') action='media-delete';
          if (key==='enter' && items[selectedSticky].type==='mindmap') action='map-edit';
        }
        if (key === 'delete' || key === 'backspace') {
          if (selected) action = 'sticky-delete';
          else if (selectedInk.length) action = 'ink-delete';
        }
        if (selected && key === 'enter') action = 'sticky-text';
      }
      if (!action) return;
      event.preventDefault();
      if (!event.repeat && !busy && pointer === undefined) $(`[data-note=${action}]`).click();
    });
    host.addEventListener('focusout',e=>{ const field=e.target.closest('.note-field'); if(field && !field.contains(e.relatedTarget))closePickers(); });
    host.addEventListener('keydown',e=>{
      const field=e.target.closest('.note-field'); if(!field)return;
      const trigger=field.querySelector('[data-picker-toggle]'), menu=field.querySelector('.note-picker-menu');
      if(e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if(e.key==='Escape'){if(!menu.hidden){e.preventDefault();closePickers();trigger.focus();}return;}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
      e.preventDefault();
      if(menu.hidden){
        openPicker(field.dataset.picker,true);
        if(e.key!=='Home' && e.key!=='End')return;
      }
      const options=[...menu.querySelectorAll('button')], index=options.indexOf(document.activeElement);
      const next=e.key==='Home'?0:e.key==='End'?options.length-1:(index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length;
      options[next]?.focus();
    });
  }
  function titleControls() {
    const rename=t('重命名','Rename');
    return `<button type="button" data-note="rename" aria-label="${rename}" title="${rename}" hidden>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5l3 3M3 17l4-.9L16.7 6.4a2.2 2.2 0 0 0-3.1-3.1L3.9 13Z"/></svg>
      </button>
      <form data-title-form hidden>
        <input data-title-input type="text" maxlength="160" autocomplete="off" enterkeyhint="done" aria-label="${t('笔记名称','Notebook name')}" placeholder="${t('输入笔记名称','Note name')}">
        <button data-title-cancel type="button"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button>
        <button data-title-submit type="submit"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8"/></svg></button>
      </form>`;
  }
  function picker(key, label, placeholder) {
    return `<div class="note-field" data-picker="${key}"><span class="note-field-label">${label}</span><button type="button" class="note-picker-trigger" data-picker-toggle="${key}" aria-haspopup="${key==='course'?'dialog':'listbox'}" aria-expanded="false" aria-controls="note-${key}-menu" aria-label="${label}"><span>${placeholder}</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5 6 3 3 3-3"/></svg></button><select data-${key} hidden tabindex="-1" aria-hidden="true"><option value="">${placeholder}</option></select>${key==='document'?titleControls():''}<div id="note-${key}-menu" class="note-picker-menu" role="${key==='course'?'dialog':'listbox'}" aria-label="${label}" hidden></div></div>`;
  }
  function closePickers() {
    if (!host) return;
    host.querySelectorAll('[data-picker-toggle]').forEach(button => button.setAttribute('aria-expanded','false'));
    host.querySelectorAll('.note-picker-menu').forEach(menu => { menu.hidden=true; });
  }
  function syncPickers(opening) {
    if (!host) return;
    for (const key of ['course','document']) {
      const select=$(`[data-${key}]`), trigger=$(`[data-picker-toggle="${key}"]`), menu=$(`#note-${key}-menu`);
      if (!select || !trigger) continue;
      const selected=select.selectedOptions[0];
      const groupName=isNote=>isNote?t('笔记','Notes'):t('课件','Course materials');
      const isCourse=key==='course';
      const label=isCourse?t('课程','Course'):selected?.value
        ? groupName(selected.hasAttribute('data-blank')) : t('课程内容','Course content');
      const title=!isCourse && !$('[data-course]').value
        ? t('请先选择课程','Choose a course first') : selected?.textContent || select.options[0]?.textContent || '';
      trigger.querySelector('span').textContent=title;
      trigger.disabled=busy || !isCourse && select.options.length<2;
      trigger.setAttribute('aria-label',label+' · '+title);
      trigger.previousElementSibling.textContent=label;
      if (key===opening) {
        const entries=Array.from(select.options).filter(option=>option.value);
        const row=option=>`<button type="button" role="option" tabindex="-1" data-picker-option="${key}" data-value="${esc(option.value)}" aria-selected="${option.selected}"><span>${esc(option.textContent)}</span><span class="note-picker-check" aria-hidden="true">${option.selected?'✓':''}</span></button>`;
        const empty=`<p>${t('暂无可选项目','Nothing to select yet')}</p>`;
        if (isCourse) {
          menu.innerHTML=`<div role="listbox" aria-label="${label}">${entries.map(row).join('') || empty}</div><button type="button" class="note-add-course" data-note="add-course"><span>${t('添加课程','Add course')}</span><span aria-hidden="true">＋</span></button>`;
        } else {
          menu.innerHTML=[true,false].map(isNote=>{
            const options=entries.filter(option=>option.hasAttribute('data-blank')===isNote);
            if (!options.length) return '';
            const heading=groupName(isNote);
            return `<div role="group" aria-label="${heading}"><div class="note-group-title" aria-hidden="true">${heading}</div>${options.map(row).join('')}</div>`;
          }).join('') || empty;
        }
      }
    }
  }
  function openPicker(key, focus=false) {
    closePickers(); syncPickers(key);
    const trigger=$(`[data-picker-toggle="${key}"]`), menu=$(`#note-${key}-menu`);
    if (trigger.disabled) return;
    menu.hidden=false; trigger.setAttribute('aria-expanded','true');
    if (focus) (menu.querySelector('[aria-selected="true"]') || menu.querySelector('button'))?.focus();
  }
  document.addEventListener('click',event=>{if(host && !event.target.closest('.note-field'))closePickers();});
  function build() {
    host=document.createElement('section'); host.className='course-notes';
    const icons={
      lasso:'<path d="M6 17c-4-2-4-8 0-11s11-3 14 2-1 10-7 11c-4 1-8-1-7-4s6-2 5 2c0 3-2 5-5 5"/>',
      sticky:'<path d="M4 3h16v12l-5 6H4V3Zm11 18v-6h5M8 8h8M8 12h5"/>',
      hand:'<path d="M8 13V6a2 2 0 0 1 4 0v6-8a2 2 0 0 1 4 0v8-6a2 2 0 0 1 4 0v9c0 4-2.5 6-6 6h-1c-2 0-3.5-1-5-3l-4-5a2 2 0 0 1 3-2l1 1"/>',
      pen:'<path d="m15 5 4 4M4 20l5-1L20 8a2.8 2.8 0 0 0-4-4L5 15l-1 5Z"/>',
      highlight:'<path d="m13 4 7 7-7 7-7-7 7-7ZM6 11l-2 5 4 4 5-2M4 16l-2 5h6M14 7l3 3"/>',
      text:'<path d="M5 7V4h14v3M12 4v16M8 20h8"/>',
      eraser:'<path d="m15 3 6 6a1.5 1.5 0 0 1 0 2l-9 9H7l-5-5a1.5 1.5 0 0 1 0-2L13 3a1.5 1.5 0 0 1 2 0ZM7 8l9 9M12 20h9"/>',
      undo:'<path d="m8 4-5 5 5 5M3 9h11a6 6 0 0 1 0 12h-3"/>',
      redo:'<path d="m16 4 5 5-5 5M21 9H10a6 6 0 0 0 0 12h3"/>'
    };
    const icon=id=>`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icons[id]}</svg>`;
    const button=(id,zh,en)=>`<button type="button" data-note="${id}"${icons[id]?` class="note-icon-button" aria-label="${t(zh,en)}" title="${t(zh,en)}"`:''}>${icons[id]?icon(id):t(zh,en)}</button>`;
    const customColor = t('自定义颜色','Custom color');
    const palette = `<fieldset class="note-ink-palette" data-ink-palette aria-label="${t('笔迹颜色','Ink colors')}">${Object.entries(inkPalettes).map(([kind,colors]) =>
      `<div data-ink-options="${kind}"${kind === 'highlight' ? ' hidden' : ''}>${colors.map(([value,zh,en]) =>
        `<button type="button" data-ink-color="${value}" style="--swatch:${value}" aria-label="${t(zh,en)}" title="${t(zh,en)}" aria-pressed="false"></button>`
      ).join('')}</div>`
    ).join('')}<label class="note-custom-ink" title="${customColor}"><span aria-hidden="true">+</span><input type="color" data-color aria-label="${customColor}"></label></fieldset>`;
    host.innerHTML=`<div class="note-picker"><div class="note-location">${picker('course',t('课程','Course'),t('选择课程','Choose a course'))}${picker('document',t('课程内容','Course content'),documentPlaceholder())}</div><div class="note-picker-actions"><span class="note-create-paper">${button('new-blank','新建空白笔记','New blank note')}<button type="button" data-note="paper-new" aria-haspopup="dialog">${t('模板','Paper')}<span class="note-paper-value"> · <span data-new-paper-name>${t(...paperNames[preferredPaper()])}</span></span> ▾</button></span><label class="note-upload"><span aria-hidden="true">＋</span>${t('导入文件','Import file')}<input data-upload aria-label="${t('导入课件、文档、PDF 或图片','Import slides, a document, PDF or image')}" type="file" accept=".pdf,.ppt,.pptx,.doc,.docx,.png,.jpg,.jpeg"></label>${button('study','在学习区查看','View in Study')}</div></div>
    <p data-title-message role="alert" hidden>${t('名称未保存，点对勾重试。','Name not saved. Select the checkmark to retry.')}</p>
    <div data-imports class="note-import-list" aria-live="polite" hidden></div><p role="status" aria-live="polite"></p><div class="note-work" hidden><div class="note-toolbar" role="toolbar" aria-label="${t('笔记工具','Note tools')}">${[['hand','浏览','Browse'],['pen','画笔','Pen'],['highlight','高亮','Highlight'],['text','文字','Text'],['sticky','便签','Sticky note'],['lasso','套索','Lasso'],['eraser','橡皮','Eraser']].map(([id,zh,en])=>`<button type="button" class="note-icon-button" data-mode="${id}" aria-pressed="false" aria-label="${t(zh,en)}" title="${t(zh,en)}">${icon(id)}</button>`).join('')}<button type="button" data-note="ink-copy" hidden>${t('复制选中笔迹','Duplicate selected ink')}</button><button type="button" data-note="ink-delete" aria-label="${t('删除选中笔迹','Delete selected ink')}" aria-keyshortcuts="Delete Backspace" hidden>${t('删除','Delete')}</button>${palette}<select data-width aria-label="${t('笔宽','Stroke width')}"><option value=".0015">${t('细','Fine')}</option><option value=".003" selected>${t('中','Medium')}</option><option value=".006">${t('粗','Broad')}</option></select>${button('undo','撤销','Undo')}${button('redo','重做','Redo')}<label class="note-media-upload">${t('插入图片','Insert image')}<input type="file" data-insert-image accept=".jpg,.jpeg,.png"></label>${button('map-new','思维导图','Mind map')}<label><input type="checkbox" data-pen-only>${t('仅触控笔书写','Stylus only')}</label><span data-tool-status></span></div>
    <div class="note-navigation">${button('pages','页面','Pages')}${button('add-page','添加空白页','Add blank page')}${button('prev','上一页','Previous')}<input type="number" data-page min="1" value="1" aria-label="${t('页码','Page')}"><span data-total></span>${button('next','下一页','Next')}${button('zoom-out','缩小','Zoom out')}${button('zoom-in','放大','Zoom in')}${button('save','保存','Save')}${button('pdf','导出完整 PDF','Export PDF')}<button type="button" data-note="cancel-export" hidden>${t('取消导出','Cancel export')}</button>${button('focus','专注书写','Focus')}<details><summary>${t('更多','More')}</summary>${button('paper-change','更换整本纸张','Change notebook paper')}<a data-download-original download hidden>${t('下载原文件','Download original file')}</a>${button('image','导出当前页图片','Export page image')}${button('backup','导出草稿','Export draft')}${button('reload','重新读取云端','Reload cloud')}</details></div>
    <div class="note-pages-work"><nav data-page-list hidden aria-label="${t('页面','Pages')}"></nav><div class="note-scroll"><div class="note-sheet"><canvas></canvas><svg class="note-ink" tabindex="0" aria-keyshortcuts="Delete Backspace" xmlns="http://www.w3.org/2000/svg" aria-label="${t('课件标注画布','Annotation canvas')}"></svg></div></div></div>
    <div data-media-tools class="note-sticky-tools" hidden>${button('map-edit','编辑导图','Edit map')}${button('media-delete','删除选中对象','Delete selection')}<span>${t('浏览模式下拖动可移动，拖动边角可缩放。','In Browse, drag to move or drag an edge to resize.')}</span></div>
    <div data-sticky-tools class="note-sticky-tools" hidden inert aria-label="${t('便签操作','Sticky note actions')}">${button('sticky-text','编辑文字','Edit note text')}${button('sticky-copy','复制便签','Duplicate note')}${button('sticky-delete','删除便签','Delete note')}<label>${t('背景','Background')}<input type="color" data-sticky-color value="#fff2a8" aria-label="${t('便签背景颜色','Sticky note background')}"></label><span>${t('切换画笔可在便签上手写','Use the pen to write on the note')}</span></div>
    </div>
    <dialog data-paper-dialog aria-labelledby="note-paper-title"><h3 id="note-paper-title"></h3><div class="note-paper-options">${model.paperTypes.map(type=>`<button type="button" data-note="paper-choice" data-paper-choice="${type}"><svg viewBox="0 0 160 108" aria-hidden="true"><path d="${model.paperPattern(type,160,108)}" fill="none" stroke="currentColor" stroke-width="${model.paperLineWidth(type)}" stroke-linecap="${type==='dotted'?'round':'butt'}"/></svg><span>${t(...paperNames[type])}</span></button>`).join('')}</div>${button('paper-cancel','取消','Cancel')}</dialog>
    <dialog data-filing-dialog><form method="dialog"><p></p><label>${t('归属课程','Destination course')}<select required></select></label><div><button value="cancel" formnovalidate>${t('取消','Cancel')}</button><button value="save">${t('归档并打开','File and open')}</button></div></form></dialog>
    <dialog data-map-dialog><form method="dialog"><label>${t('思维导图','Mind map')}<textarea rows="8" maxlength="1800" aria-describedby="note-map-format"></textarea></label><p id="note-map-format">${t('每行一个主题。子主题比上一级多缩进两个空格。','Use one topic per line. Indent child topics with two more spaces.')}</p><div><button value="cancel" formnovalidate>${t('取消','Cancel')}</button><button value="save">${t('完成','Done')}</button></div></form></dialog>
    <dialog data-text-dialog><form method="dialog"><label>${t('文字笔记（清空可删除）','Text note (empty to delete)')}<textarea maxlength="4000" rows="6"></textarea></label><div><button value="cancel">${t('取消','Cancel')}</button><button value="save">${t('完成','Done')}</button></div></form></dialog>`;
    syncInkPalette();
    bind();
  }
  function usesTabletPaper() {
    const ipad = /iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return ipad || window.matchMedia('(pointer: coarse) and (min-width: 701px) and (min-height: 600px)').matches;
  }
  async function mount(context) {
    if (host && (owner!==context.userId || !document.getElementById('courseNotesSlot'))) finishGesture(false);
    ctx=context;
    if (owner!==ctx.userId) {
      if(exportJob)exportJob.canceled=true;
      thumbnailObserver?.disconnect(); thumbnailSource=null;
      titleEdit=null;courseDocuments.clear();documentRequest=null;creatingBlank=null;blankRecords.clear();
      clearTimeout(importTimer);importList=[];uploads.clear();importSequence++;importVisit=undefined;
      epoch++; pageWrites.clear(); busy=false; stroke=null;selectedSticky=-1;
      inkColors.pen=inkPalettes.pen[0][0]; inkColors.highlight=inkPalettes.highlight[0][0];
      clearTimeout(timer); if(pdf) void pdf.destroy(); host=null; pdf=null; course='';doc=''; dirty=false;owner=ctx.userId;items=[]; undo=[];redo=[];
    }
    const slot=document.getElementById('courseNotesSlot');
    if(!slot || !owner) { importVisit=undefined; return; }
    const nextLanguage = window.StudyBridgeI18n.getLanguage();
    if (host && language !== nextLanguage) {
      finishGesture(false);
      host = null; build();
      if (course) { await listDocuments(); $('[data-document]').value=doc; }
      if (pdf) { $('.note-work').hidden=false; await drawPage(); status(dirty ? t('未同步，草稿已保留','Unsynced; draft preserved') : t('已保存到云端','Saved to cloud')); }
    }
    language = nextLanguage;
    const entering=!host?.isConnected;
    if (!host) build(); slot.replaceChildren(host);
    // The shell replaces the slot again when the course list arrives on the same visit.
    window.StudyBridgeLecture?.connect(context);
    if(entering) renderImports();
    if(ctx.visit == null ? entering : importVisit !== ctx.visit) void refreshImports();
    importVisit=ctx.visit;
    const select = $('[data-course]');
    select.innerHTML = `<option value="">${t('选择课程','Choose a course')}</option>` + ctx.courses.filter(c=>c.chatType!=='general' && c.name!=='Schedule & Deadlines').map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    select.value = course; syncPickers(); syncControls();
    if (!course && ctx.courseId) await openCourse(ctx.courseId);
  }
  window.addEventListener('online',()=>{
    if(!owner)return;
    for(const job of pageWrites.values()) if(job.key!==draftKey())void flushPage(job).catch(()=>{});
    if(dirty || creatingBlank)void save().catch(()=>{});
  });
  window.addEventListener('beforeunload',e=>{finishGesture(false);if(dirty){backup();e.preventDefault();e.returnValue='';}});
  window.StudyBridgeCourseNotes={mount,openCourse};
})();
