/* Display each document without injecting book markup or following its external links. */
const reader = (() => {
  'use strict';
  async function epub(file, host, cleanup) {
    const archive=new zip.ZipReader(new zip.BlobReader(file),{useWebWorkers:false});
    cleanup.push(()=>archive.close().catch(()=>{}));
    const entries=new Map();
    for await (const entry of archive.getEntriesGenerator()) {
      if (entries.size>30000) throw new Error();
      entries.set(entry.filename,entry);
    }
    async function xml(path) {
      const entry=entries.get(path);
      if (!entry || entry.encrypted || entry.uncompressedSize>16*1024*1024) throw new Error();
      const source=await entry.getData(new zip.TextWriter());
      if (/<!ENTITY/i.test(source)) throw new Error();
      const doc=new DOMParser().parseFromString(source.replaceAll('&nbsp;','&#160;'),'application/xml');
      if (doc.querySelector('parsererror')) throw new Error();
      return doc;
    }
    const tags=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name));
    const info=await xml('META-INF/container.xml');
    const path=tags(info,'rootfile')[0].getAttribute('full-path');
    const opf=await xml(path);
    const manifest=new Map(tags(opf,'item').map(n=>[n.getAttribute('id'),n]));
    const sections=tags(opf,'itemref').map(n=>manifest.get(n.getAttribute('idref')))
      .filter(n=>n && ['application/xhtml+xml','text/html'].includes(n.getAttribute('media-type')));
    const select=document.createElement('select');
    select.setAttribute('aria-label','Book section');
    const page=document.createElement('article');
    page.className='wl-pages';
    for (const [i,section] of sections.entries()) {
      select.add(new Option('Section '+(i+1)+' of '+sections.length,String(i)));
    }
    if (!sections.length) throw new Error();
    const prev=document.createElement('button'), next=document.createElement('button');
    prev.textContent='Previous';
    next.textContent='Next';
    prev.className=next.className='wl-btn wl-soft';
    const nav=document.createElement('div');
    nav.className='wl-line wl-chapters';
    nav.append(prev,select,next);
    host.replaceChildren(nav,page);
    async function show(i) {
      select.selectedIndex=i;
      prev.disabled=i===0;
      next.disabled=i===sections.length-1;
      page.textContent='Opening section…';
      try {
        const relative=sections[i].getAttribute('href');
        // Resolve a path inside the archive only. No request is made.
        const url=new URL(relative,'https://book.invalid/'+path);
        if (url.origin!=='https://book.invalid') throw new Error();
        const doc=await xml(decodeURIComponent(url.pathname.slice(1)));
        if (select.selectedIndex!==i) return;
        const body=tags(doc,'body')[0];
        const content=[];
        function extract(node) {
          if (node.nodeType===3 || node.nodeType===4) content.push(node.nodeValue);
          if (node.nodeType!==1 || ['script','style','svg','iframe','object'].includes(node.localName)) return;
          if (node.localName==='img' && node.getAttribute('alt')) content.push(node.getAttribute('alt'));
          for (const child of node.childNodes) extract(child);
          if (/^(p|h[1-6]|div|br|li|section|blockquote|tr)$/.test(node.localName)) content.push('\n\n');
        }
        extract(body);
        page.textContent=content.join('').replace(/[ \t]+/g,' ').replace(/\n\s*\n/g,'\n\n').trim() ||
          'This section has no readable text. Try the next section.';
        page.scrollTop=0;
        if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
          page.animate?.([{opacity:.25,translate:'0 8px'},{opacity:1,translate:'0 0'}],
            {duration:380,easing:'ease-out'});
      } catch {
        if (select.selectedIndex===i) page.textContent='This section couldn’t be read. Try the next one or download the book.';
      }
    }
    prev.onclick=()=>show(select.selectedIndex-1);
    next.onclick=()=>show(select.selectedIndex+1);
    select.onchange=()=>show(select.selectedIndex);
    await show(0);
  }
  function mount(panel,item) {
    const host=panel.querySelector('.wl-display');
    const download=panel.querySelector('a');
    const cleanup=[];
    let closed=false;
    async function open() {
      const file=await library.read('file:'+item.key);
      if (closed) return;
      if (!file) {
        host.textContent='The saved file is missing. Edit the pick to attach your copy again.';
        return;
      }
      const url=URL.createObjectURL(file);
      cleanup.push(()=>URL.revokeObjectURL(url));
      download.href=url;
      download.download=item.file.name;
      download.hidden=false;
      const ext=item.file.ext;
      if (item.kind!=='Book') {
        const video=document.createElement('video');
        video.controls=true;
        video.playsInline=true;
        video.setAttribute('aria-label',item.title);
        video.onerror=()=>{
          if (!closed) host.textContent='This browser can’t play the video. Download it to open in your video player, or attach another format.';
        };
        host.replaceChildren(video);
        cleanup.push(()=>{video.pause();video.removeAttribute('src');video.load();});
        video.src=url;
        video.play().catch(()=>{ /* Native controls remain available. */ });
      } else if (ext==='pdf') {
        const viewer=document.createElement('iframe');
        viewer.title=item.title;
        viewer.dataset.src=url;
        host.replaceChildren(viewer);
        cleanup.push(mountPdf(viewer,url));
      } else if (ext==='txt') {
        const page=document.createElement('article');
        page.className='wl-pages';
        if (file.size>16*1024*1024) page.textContent='This text file is too large to display here. Download it to open in a reader.';
        else page.textContent=await file.text();
        host.replaceChildren(page);
      } else if (ext==='epub') {
        await epub(file,host,cleanup);
      }
    }
    open().catch(()=>{
      if (closed) return;
      host.textContent=item.file.ext==='epub' && !download.hidden ?
        'This EPUB couldn’t be opened in the text reader. Download it to use your usual reading app.' :
        'Couldn’t open this file. Try again or replace it in Edit pick.';
    });
    return ()=>{closed=true;cleanup.reverse().forEach(fn=>fn());};
  }
  return {mount};
})();
