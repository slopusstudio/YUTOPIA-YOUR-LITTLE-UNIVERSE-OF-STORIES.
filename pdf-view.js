// Keep the toolbar outside the zoomable page strip. Only nearby pages own canvases.
function mountPdf(frame,url) {
  const box=document.createElement('div');
  box.className='wl-pdf';
  box.innerHTML=`<div class="wl-pdf-tools">
    <button aria-label="Zoom out">−</button><button aria-label="Fit to width">100%</button>
    <button aria-label="Zoom in">+</button><span role="status">Opening PDF…</span>
    <button aria-label="Switch to original preview">Original</button></div>
    <div class="wl-pdf-scroll" tabindex="0" aria-label="PDF pages"><div></div></div>`;
  frame.replaceWith(box);
  const dialog=box.closest('.wl-dialog');
  const menu=document.createElement('button');
  menu.className='wl-reader-menu';
  menu.type='button';
  menu.setAttribute('aria-label','Reading controls');
  menu.setAttribute('aria-expanded','false');
  menu.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  menu.onclick=()=>menu.setAttribute('aria-expanded',String(menu.getAttribute('aria-expanded')!=='true'));
  dialog.prepend(menu);
  if(menu.offsetWidth) menu.focus({preventScroll:true});
  const [minus,fit,plus,original]=box.querySelectorAll('button');
  const status=box.querySelector('[role=status]');
  const scroller=box.lastElementChild,strip=scroller.firstElementChild;
  const controller=new AbortController();
  let task,observer,resize,closed=false,scale=1,pinch,timer,doc;
  const active=new Map();
  function release(slot) {
    const entry=active.get(slot);
    if(!entry) return;
    active.delete(slot);
    entry.job?.cancel();
    slot.querySelectorAll('canvas').forEach(c=>{c.width=c.height=0;c.remove()});
    entry.page?.cleanup();
  }
  function dispose() {
    if(closed) return;
    closed=true;
    menu.remove();
    controller.abort();
    clearTimeout(timer);
    observer?.disconnect();
    resize?.disconnect();
    for(const slot of active.keys()) release(slot);
    task?.destroy().catch(()=>{});
  }
  function fallback() {
    if(closed) return;
    dispose();
    box.replaceWith(frame);
    frame.src=frame.dataset.src;
  }
  original.onclick=fallback;
  async function paint(slot) {
    const entry=active.get(slot);
    if(!entry || !entry.page || closed) return;
    entry.job?.cancel();
    const page=entry.page;
    const base=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:Math.min(
      slot.clientWidth*Math.min(devicePixelRatio,2.5)/base.width,
      Math.sqrt(3600000/(base.width*base.height)))});
    const canvas=document.createElement('canvas');
    canvas.width=Math.ceil(viewport.width);
    canvas.height=Math.ceil(viewport.height);
    const job=entry.job=page.render({canvasContext:canvas.getContext('2d'),viewport});
    try {
      await job.promise;
      if(active.get(slot)===entry && entry.job===job) {
        const old=slot.firstElementChild;
        slot.replaceChildren(canvas);
        if(old) old.width=old.height=0;
      }
    } catch(e) {
      if(e.name!=='RenderingCancelledException' && active.get(slot)===entry) fallback();
    }
  }
  async function show(slot) {
    if(active.has(slot)||closed) return;
    const entry={};
    active.set(slot,entry);
    try {
      const page=await doc.getPage(Number(slot.dataset.page));
      if(active.get(slot)!==entry) return;
      entry.page=page;
      const v=page.getViewport({scale:1});
      slot.style.aspectRatio=v.width+'/'+v.height;
      paint(slot);
    } catch {fallback()}
  }
  function sharpen() {
    clearTimeout(timer);
    timer=setTimeout(()=>active.forEach((_,slot)=>paint(slot)),180);
  }
  function zoom(value,x=scroller.clientWidth/2,y=scroller.clientHeight/2) {
    const next=Math.min(5,Math.max(1,value));
    const ratio=next/scale;
    const left=(scroller.scrollLeft+x)*ratio-x,top=(scroller.scrollTop+y)*ratio-y;
    scale=next;
    strip.style.width=scale*100+'%';
    scroller.scrollTo(left,top);
    fit.textContent=Math.round(scale*100)+'%';
    minus.disabled=scale<=1;
    plus.disabled=scale>=5;
    sharpen();
  }
  minus.onclick=()=>zoom(scale/1.3);
  plus.onclick=()=>zoom(scale*1.3);
  fit.onclick=()=>zoom(1);
  const distance=(a,b)=>Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
  scroller.addEventListener('touchstart',e=>{
    if(e.touches.length!==2) return;
    e.preventDefault();
    pinch=scale/Math.max(1,distance(...e.touches));
  },{passive:false});
  scroller.addEventListener('touchmove',e=>{
    if(!pinch||e.touches.length!==2) return;
    e.preventDefault();
    const [a,b]=e.touches,r=scroller.getBoundingClientRect();
    zoom(pinch*distance(a,b),(a.clientX+b.clientX)/2-r.left,(a.clientY+b.clientY)/2-r.top);
  },{passive:false});
  scroller.addEventListener('touchend',()=>pinch=null);
  scroller.addEventListener('touchcancel',()=>pinch=null);
  async function open() {
    const [pdf,res]=await Promise.all([import('./assets/pdf.min.mjs'),
      fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal})]);
    if(!res.ok || res.headers.get('content-type')?.includes('text/html')) return fallback();
    const data=new Uint8Array(await res.arrayBuffer());
    if(closed) return;
    pdf.GlobalWorkerOptions.workerSrc=new URL('assets/pdf.worker.min.mjs',document.baseURI).href;
    const size=Number(res.headers.get('X-PDF-Size'));
    const source={isEvalSupported:false,useSystemFonts:true};
    if(size>data.length) {
      const chunk=1024*1024;
      const range=new pdf.PDFDataRangeTransport(size,data);
      range.requestDataRange=async (start,end)=>{
        try {
          const bytes=new Uint8Array(end-start);
          for(let i=start;i<end;i+=chunk) {
            const part=await fetch(url+'&offset='+i,{signal:controller.signal});
            if(!part.ok||Number(part.headers.get('X-PDF-Size'))!==size) throw Error();
            bytes.set(new Uint8Array(await part.arrayBuffer()),i-start);
          }
          if(!closed) range.onDataRange(start,bytes);
        } catch {fallback()}
      };
      Object.assign(source,{range,rangeChunkSize:chunk,disableAutoFetch:true,disableStream:true});
    } else source.data=data;
    task=pdf.getDocument(source);
    task.onPassword=fallback;
    doc=await task.promise;
    const first=await doc.getPage(1);
    if(closed) return;
    const v=first.getViewport({scale:1});
    status.textContent=doc.numPages+' pages';
    observer=new IntersectionObserver(entries=>{
      for(const e of entries) e.isIntersecting?show(e.target):release(e.target);
    },{root:scroller,rootMargin:'300px 0px'});
    const pages=document.createDocumentFragment();
    for(let i=1;i<=doc.numPages;i++) {
      const slot=document.createElement('div');
      slot.dataset.page=i;
      slot.setAttribute('aria-label','Page '+i);
      slot.style.aspectRatio=v.width+'/'+v.height;
      pages.append(slot);
      observer.observe(slot);
    }
    strip.append(pages);
    let width=scroller.clientWidth;
    resize=new ResizeObserver(()=>{
      if(!scroller.clientWidth || scroller.clientWidth===width) return;
      const ratio=scroller.clientWidth/width;
      width=scroller.clientWidth;
      scroller.scrollTo(scroller.scrollLeft*ratio,scroller.scrollTop*ratio);
      sharpen();
    });
    resize.observe(scroller);
    minus.disabled=scale===1;
  }
  open().catch(fallback);
  return dispose;
}
