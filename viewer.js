/* =======================================================================
   viewer.js — in-page file viewer
   Any link with data-preview opens the file in an overlay on top of the page
   instead of downloading it. Nothing is saved to the device.
   - Images, PDF, video, audio, text/CSV/code: shown natively by the browser
   - Word (.docx) and Excel (.xlsx/.csv): converted on the fly (libraries load
     only the first time one is opened)
   - Anything else: a clear message with an optional Download button
   ======================================================================= */
(function(){
  const LIBS = {
    mammoth: 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js',
    xlsx: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
    pdfjs: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
  };
  const PDF_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
  const loaded = {};
  function loadLib(name, globalName){
    if(window[globalName]) return Promise.resolve();
    if(!loaded[name]) loaded[name] = new Promise((res, rej)=>{
      const s = document.createElement('script'); s.src = LIBS[name];
      s.onload = res; s.onerror = ()=>{ loaded[name] = null; rej(new Error('Could not load the viewer — check your internet connection.')); };
      document.head.appendChild(s);
    });
    return loaded[name];
  }

  const escHtml = (s)=>String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function dataUrlMime(url){ const m = /^data:([^;,]+)/.exec(url||''); return m ? m[1].toLowerCase() : ''; }
  function ext(name){ const m = /\.([a-z0-9]+)$/i.exec(name||''); return m ? m[1].toLowerCase() : ''; }
  function dataUrlToBytes(url){
    const comma = url.indexOf(',');
    const meta = url.slice(0, comma), data = url.slice(comma+1);
    if(/;base64/i.test(meta)){
      const bin = atob(data); const bytes = new Uint8Array(bin.length);
      for(let i=0;i<bin.length;i++) bytes[i] = bin.charCodeAt(i);
      return bytes;
    }
    return new TextEncoder().encode(decodeURIComponent(data));
  }
  const TEXT_EXT = ['txt','md','csv','json','xml','html','htm','css','js','ts','py','java','c','cpp','h','cs','php','sql','log','ini','yml','yaml'];
  function kindOf(mime, name){
    const e = ext(name);
    if(mime.startsWith('image/') || ['png','jpg','jpeg','gif','webp','bmp','svg'].includes(e)) return 'image';
    if(mime==='application/pdf' || e==='pdf') return 'pdf';
    if(mime.startsWith('video/') || ['mp4','webm','ogg','mov'].includes(e)) return 'video';
    if(mime.startsWith('audio/') || ['mp3','wav','m4a','aac','oga'].includes(e)) return 'audio';
    if(e==='docx' || mime.includes('wordprocessingml')) return 'docx';
    if(['xlsx','xls'].includes(e) || mime.includes('spreadsheetml') || mime==='application/vnd.ms-excel') return 'sheet';
    if(e==='csv' || mime==='text/csv') return 'sheet';
    if(mime.startsWith('text/') || mime==='application/json' || TEXT_EXT.includes(e)) return 'text';
    return 'other';
  }
  const ICONS = { image:'🖼️', pdf:'📕', video:'🎬', audio:'🎵', docx:'📘', sheet:'📗', text:'📄', other:'📎' };

  let overlay = null, objectUrl = null, group = [], index = 0, zoomed = false;

  function close(){
    if(!overlay) return;
    overlay.classList.add('closing');
    const el = overlay; overlay = null;
    setTimeout(()=>el.remove(), 180);
    if(objectUrl){ URL.revokeObjectURL(objectUrl); objectUrl = null; }
    document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey, true);
  }
  function onKey(e){
    if(!overlay) return;
    if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); close(); }
    else if(e.key==='ArrowRight' && group.length>1){ e.preventDefault(); show(index+1); }
    else if(e.key==='ArrowLeft' && group.length>1){ e.preventDefault(); show(index-1); }
  }

  function open(items, start){
    group = items; index = start || 0;
    if(!overlay){
      overlay = document.createElement('div');
      overlay.className = 'fv-overlay';
      overlay.innerHTML = `
        <div class="fv-top">
          <div class="fv-title"><span class="fv-icon"></span><div><b class="fv-name"></b><span class="fv-meta"></span></div></div>
          <div class="fv-actions">
            <button class="fv-btn fv-zoom" title="Zoom" hidden>🔍</button>
            <a class="fv-btn fv-dl" title="Save a copy to this device">⬇ <span>Download</span></a>
            <button class="fv-btn fv-close" title="Close (Esc)" aria-label="Close">✕</button>
          </div>
        </div>
        <button class="fv-nav fv-prev" aria-label="Previous file">‹</button>
        <div class="fv-stage"><div class="fv-body"></div></div>
        <button class="fv-nav fv-next" aria-label="Next file">›</button>
        <div class="fv-count"></div>`;
      document.body.appendChild(overlay);
      overlay.querySelector('.fv-close').onclick = close;
      overlay.querySelector('.fv-prev').onclick = ()=>show(index-1);
      overlay.querySelector('.fv-next').onclick = ()=>show(index+1);
      overlay.querySelector('.fv-zoom').onclick = toggleZoom;
      overlay.querySelector('.fv-stage').addEventListener('click', e=>{ if(e.target.classList.contains('fv-stage')) close(); });
      document.body.style.overflow = 'hidden';
      document.addEventListener('keydown', onKey, true);
    }
    show(index);
  }
  function toggleZoom(){
    zoomed = !zoomed;
    const img = overlay && overlay.querySelector('.fv-img');
    if(img) img.classList.toggle('zoomed', zoomed);
  }

  async function show(i){
    if(!overlay || !group.length) return;
    index = (i + group.length) % group.length; zoomed = false;
    if(objectUrl){ URL.revokeObjectURL(objectUrl); objectUrl = null; }
    const f = group[index];
    const mime = (f.mime || dataUrlMime(f.url) || '').toLowerCase();
    const kind = kindOf(mime, f.name);
    overlay.querySelector('.fv-icon').textContent = ICONS[kind];
    overlay.querySelector('.fv-name').textContent = f.name || 'File';
    const sizeText = f.size && typeof fmtFileSize==='function' ? fmtFileSize(Number(f.size)) : '';
    overlay.querySelector('.fv-meta').textContent = [f.owner, sizeText].filter(Boolean).join(' · ');
    const dl = overlay.querySelector('.fv-dl'); dl.href = f.url; dl.setAttribute('download', f.name || 'file');
    overlay.querySelector('.fv-zoom').hidden = kind!=='image';
    overlay.querySelectorAll('.fv-nav').forEach(b=>b.hidden = group.length<2);
    overlay.querySelector('.fv-count').textContent = group.length>1 ? `${index+1} / ${group.length}` : '';
    const body = overlay.querySelector('.fv-body');
    body.className = 'fv-body fv-' + kind;
    body.innerHTML = '<div class="fv-loading"><i></i>Opening file…</div>';

    try{
      if(!f.url) throw new Error('This file has no content.');
      if(kind==='image'){
        body.innerHTML = `<img class="fv-img" src="${escHtml(f.url)}" alt="${escHtml(f.name)}">`;
        body.querySelector('img').onclick = toggleZoom;
      }else if(kind==='pdf'){
        // Draw each page with PDF.js so it works on phones too (many mobile browsers can't show PDFs inline).
        const bytes = dataUrlToBytes(f.url);
        try{
          await loadLib('pdfjs', 'pdfjsLib');
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = window.pdfjsLib.GlobalWorkerOptions.workerSrc || PDF_WORKER;
          const pdf = await window.pdfjsLib.getDocument({ data: bytes }).promise;
          const token = f; // stop drawing if the user moves to another file
          body.innerHTML = `<div class="fv-pdfpages"></div>`;
          const wrap = body.querySelector('.fv-pdfpages');
          const width = Math.min(900, overlay.querySelector('.fv-stage').clientWidth - 40);
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          for(let n=1; n<=Math.min(pdf.numPages, 100); n++){
            if(!overlay || group[index]!==token) return;
            const page = await pdf.getPage(n);
            const base = page.getViewport({ scale:1 });
            const vp = page.getViewport({ scale: (width / base.width) * dpr });
            const canvas = document.createElement('canvas');
            canvas.width = vp.width; canvas.height = vp.height;
            canvas.style.width = (vp.width/dpr)+'px'; canvas.className = 'fv-pdfpage';
            wrap.appendChild(canvas);
            await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
          }
          overlay.querySelector('.fv-meta').textContent += ` · ${pdf.numPages} page${pdf.numPages===1?'':'s'}`;
        }catch(pdfErr){
          // Fallback: the browser's own PDF viewer
          console.warn('PDF.js unavailable, using built-in viewer', pdfErr);
          objectUrl = URL.createObjectURL(new Blob([bytes], { type:'application/pdf' }));
          body.innerHTML = `<iframe class="fv-frame" src="${objectUrl}#view=FitH" title="${escHtml(f.name)}"></iframe>`;
        }
      }else if(kind==='video' || kind==='audio'){
        const bytes = dataUrlToBytes(f.url);
        objectUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
        if(kind==='video') body.innerHTML = `<video class="fv-media" src="${objectUrl}" controls autoplay playsinline></video>`;
        else body.innerHTML = `<div class="fv-audio-card"><div class="fv-big">🎵</div><b>${escHtml(f.name)}</b><audio src="${objectUrl}" controls autoplay></audio></div>`;
      }else if(kind==='text'){
        const text = new TextDecoder().decode(dataUrlToBytes(f.url));
        body.innerHTML = `<pre class="fv-text">${escHtml(text)}</pre>`;
      }else if(kind==='docx'){
        await loadLib('mammoth', 'mammoth');
        const bytes = dataUrlToBytes(f.url);
        const result = await window.mammoth.convertToHtml({ arrayBuffer: bytes.buffer });
        body.innerHTML = `<article class="fv-doc">${result.value || '<p><i>This document is empty.</i></p>'}</article>`;
      }else if(kind==='sheet'){
        await loadLib('xlsx', 'XLSX');
        const bytes = dataUrlToBytes(f.url);
        const wb = ext(f.name)==='csv' || mime==='text/csv'
          ? window.XLSX.read(new TextDecoder().decode(bytes), { type:'string' })
          : window.XLSX.read(bytes, { type:'array' });
        const tabs = wb.SheetNames.map((n,k)=>`<button class="fv-sheet-tab ${k===0?'active':''}" data-sheet="${k}">${escHtml(n)}</button>`).join('');
        body.innerHTML = `<div class="fv-sheet">${wb.SheetNames.length>1?`<div class="fv-sheet-tabs">${tabs}</div>`:''}<div class="fv-sheet-table"></div></div>`;
        const renderSheet = (k)=>{
          body.querySelector('.fv-sheet-table').innerHTML = window.XLSX.utils.sheet_to_html(wb.Sheets[wb.SheetNames[k]], { header:'', footer:'' });
          body.querySelectorAll('.fv-sheet-tab').forEach(t=>t.classList.toggle('active', Number(t.dataset.sheet)===k));
        };
        body.querySelectorAll('.fv-sheet-tab').forEach(t=>t.onclick=()=>renderSheet(Number(t.dataset.sheet)));
        renderSheet(0);
      }else{
        body.innerHTML = `<div class="fv-unsupported"><div class="fv-big">${ICONS.other}</div><b>Preview isn't available for this file type</b>
          <p>${escHtml(ext(f.name).toUpperCase() || 'This')} files can't be shown inside the browser. Images, PDF, Word (.docx), Excel, text, video and audio open here directly.</p>
          <a class="btn btn-gold" href="${escHtml(f.url)}" download="${escHtml(f.name||'file')}">Download to open</a></div>`;
      }
    }catch(err){
      console.error('file preview failed', err);
      body.innerHTML = `<div class="fv-unsupported"><div class="fv-big">⚠️</div><b>Couldn't open this file</b><p>${escHtml(err.message || 'The file may be damaged.')}</p>
        <a class="btn btn-ghost" href="${escHtml(f.url)}" download="${escHtml(f.name||'file')}">Download instead</a></div>`;
    }
  }

  function itemFrom(a){
    return { url: a.getAttribute('href'), name: a.dataset.name || a.getAttribute('download') || 'File', mime: a.dataset.mime || '', size: a.dataset.size || '', owner: a.dataset.owner || '' };
  }
  // One listener for the whole app: works for links rendered at any time.
  document.addEventListener('click', (e)=>{
    const a = e.target.closest && e.target.closest('a[data-preview]');
    if(!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button!==0) return;
    if(a.closest('.fv-overlay')) return;
    e.preventDefault();
    e.stopPropagation();
    // Inside a window (e.g. Submissions) arrows flip through every file in it.
    const scope = a.closest('.modal') || a.closest('.attachment-list, .bubble, .chat-bubble, .mat-item') || a.parentNode;
    const links = Array.from(scope.querySelectorAll('a[data-preview]'));
    const items = links.map(itemFrom);
    open(items, Math.max(0, links.indexOf(a)));
  }, true);

  window.openFileViewer = (file)=>open([file], 0);
})();
