/* Store media as blobs in IndexedDB, separate from the lightweight pick list. */
const library = (() => {
  'use strict';
  let db;
  let revision = 0;
  const mime = {
    mp4:'video/mp4', m4v:'video/mp4', webm:'video/webm', mov:'video/quicktime',
    pdf:'application/pdf', epub:'application/epub+zip', txt:'text/plain',
    png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp'
  };
  const media = ['mp4','m4v','webm','mov','pdf','epub','txt'];
  const images = ['jpg','jpeg','png','webp'];
  const book = ext => ['pdf','epub','txt'].includes(ext);
  function bytes(size) {
    const n=Math.max(0,Math.min(3,Math.floor(Math.log2(size||1)/10)));
    return (size / 1024**n).toLocaleString(undefined,{maximumFractionDigits:1})+' '+['B','KB','MB','GB'][n];
  }
  async function load() {
    db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open('with-love.library.v1',1);
      req.onupgradeneeded=()=>{
        req.result.createObjectStore('state');
        req.result.createObjectStore('files');
      };
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
    db.onversionchange=()=>db.close();
    const state=await read('collection','state');
    revision=state?.revision||0;
    return state;
  }
  function read(key,store='files') {
    return new Promise((resolve,reject)=>{
      const req=db.transaction(store).objectStore(store).get(key);
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
  }
  // Metadata, replacements and removals succeed or fail in a single transaction.
  function commit(state,changes={}) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['state','files'],'readwrite');
      const states=tx.objectStore('state');
      const files=tx.objectStore('files');
      const current=states.get('collection');
      let failure;
      tx.onabort=()=>reject(failure || tx.error || new Error('The save was interrupted.'));
      tx.oncomplete=()=>{revision++; resolve();};
      current.onsuccess=()=>{
        try {
          if ((current.result?.revision||0)!==revision) {
            throw new Error('This shelf changed in another tab. Reload before saving.');
          }
          for (const [key,blob] of Object.entries(changes)) {
            if (blob===null) files.delete(key);
            else files.put(blob,key);
          }
          states.put({...state,revision:revision+1},'collection');
        } catch (error) {
          failure=error;
          tx.abort();
        }
      };
    });
  }
  function errorText(error) {
    if (error?.name==='QuotaExceededError') return 'There’s not enough browser storage. Free up some space or choose a smaller file.';
    if (error?.name==='NotReadableError') return 'That file changed or can’t be read. Please choose it again.';
    return error instanceof Error && !(error instanceof DOMException) ? error.message :
      'Couldn’t save this change. Check your browser’s free storage and try again.';
  }
  async function validate(file,slot) {
    const ext=file.name.split('.').pop().toLowerCase();
    const allowed=slot==='cover'?images:media;
    if (!file.size) throw new Error('That file is empty. Choose a different file.');
    if (!allowed.includes(ext)) throw new Error(slot==='cover'?'Choose a JPG, PNG or WebP cover.':'Choose an MP4, M4V, WebM, MOV, PDF, EPUB or TXT file.');
    const data=new Uint8Array(await file.slice(0,512).arrayBuffer());
    const head=String.fromCharCode(...data);
    const invalid=()=>{
      throw new Error('This doesn’t look like a valid '+ext.toUpperCase()+' file. Please choose a different file.');
    };
    if (ext==='pdf' && !head.includes('%PDF-')) invalid();
    if (ext==='epub' && !head.startsWith('PK\u0003\u0004')) invalid();
    if (ext==='txt' && head.includes('\0')) throw new Error('Choose a plain UTF-8 text file.');
    if (['mov','mp4','m4v'].includes(ext) && !/^(....)(ftyp|moov|mdat|free|wide|skip)/s.test(head)) invalid();
    if (ext==='webm' && !head.startsWith('\x1a\x45\xdf\xa3')) invalid();
    if (slot==='cover') {
      if (file.size>16*1024*1024) throw new Error('Choose a cover under 16 MB.');
      if (ext==='png' && !head.startsWith('\x89PNG')) invalid();
      if (['jpg','jpeg'].includes(ext) && !head.startsWith('\xff\xd8\xff')) invalid();
      if (ext==='webp' && !(head.startsWith('RIFF') && head.slice(8,12)==='WEBP')) invalid();
      const image=new Image();
      image.src=URL.createObjectURL(file);
      try { await image.decode(); } catch {invalid();} finally {URL.revokeObjectURL(image.src);}
    }
    return {name:file.name,size:file.size,ext};
  }
  function controls(icon) {
    return `<div class="wl-attachments">
      <div class="wl-slot" data-slot="file">
        <label class="wl-drop">
          <input type="file" multiple name="file" aria-label="Upload a movie, episodes or book" accept="${media.map(x=>'.'+x).join(',')}">
          <span class="wl-upload-glyph">${icon('upload')}</span>
          <span><strong>Choose a movie, episode or book</strong>
          <small>Select multiple videos for a series · MP4, M4V, WebM, MOV, PDF, EPUB, TXT</small></span>
        </label>
        <button type="button" class="wl-clear" aria-label="Remove attachment" hidden>${icon('close')}</button>
      </div>
      <div class="wl-slot" data-slot="cover">
        <label class="wl-drop">
          <input type="file" name="cover" aria-label="Choose cover image" accept=".jpg,.jpeg,.png,.webp">
          <span class="wl-upload-glyph">${icon('picture')}</span>
          <span><strong>Add a cover</strong><small>Optional · JPG, PNG or WebP</small></span>
        </label>
        <button type="button" class="wl-clear" aria-label="Remove cover" hidden>${icon('close')}</button>
      </div>
    </div>`;
  }
  function attach(editor,item) {
    const title=editor.querySelector('[name=title]');
    const kind=editor.querySelector('[name=kind]');
    const error=editor.querySelector('[role=alert]');
    const changes={};
    const rejected=new Map();
    const meta={file:item?.file,cover:item?.cover};
    let autoTitle='';
    let pending=0;
    const list=editor.querySelector('.wl-episode-editor');
    const episodes=[];
    function addEpisode(ep) {
      const row=document.createElement('div');
      row.className='wl-episode-row';
      row.innerHTML='<label>Season<input type="number" min="1" max="999" inputmode="numeric"></label><label>Ep.<input type="number" min="1" max="9999" inputmode="numeric"></label><label>Episode title<input maxlength="80"></label><button type="button" aria-label="Remove episode">×</button><small></small>';
      const [season,number,title]=row.querySelectorAll('input');
      season.value=ep.season;
      number.value=ep.number;
      title.value=ep.title;
      const remove=row.querySelector('button');
      remove.setAttribute('aria-label','Remove episode '+ep.number+' from the list');
      row.querySelector('small').textContent=ep.file?.name||(ep.apiId?'Saved episode':'Google Drive · linked');
      const record={ep,season,number,title};
      row.querySelector('button').onclick=()=>{
        episodes.splice(episodes.indexOf(record),1);
        row.remove();
        error.textContent='';
      };
      episodes.push(record);
      list.append(row);
    }
    for(const ep of item?.episodes||[]) addEpisode({...ep});
    function appendVideo(file,blob) {
      const base=file.name.replace(/\.[^.]+$/,'').replace(/[_.]+/g,' ').trim();
      const match=base.match(/\b(?:s(?:eason)?\s*(\d{1,3})\s*[- ]*)?e(?:p(?:isode)?)?\s*(\d{1,4})\b/i)
        ||base.match(/\b(\d{1,3})x(\d{1,4})\b/i);
      const last=episodes.at(-1);
      const season=Number(match?.[1]||last?.season.value||1);
      const num=Number(match?.[2])||Math.max(season===1&&(item?.file||item?.driveId)?1:0,0,...episodes.filter(r=>+r.season.value===season).map(r=>+r.number.value))+1;
      const clean=s=>s.replace(/^[\s-]+|[\s-]+$/g,'');
      if(!title.value.trim()||title.value===autoTitle) {
        autoTitle=clean(match?base.slice(0,match.index):base.replace(/\s*\d+$/,'' )).slice(0,80);
        title.value=autoTitle;
        title.setCustomValidity('');
      }
      const name=match?clean(base.slice(match.index+match[0].length)):base;
      addEpisode({key:crypto.randomUUID(),season,number:num,title:(name||'Episode '+num).slice(0,80),
        ...(blob?{file,blob}:{driveId:file.id})});
    }
    const importer=list.querySelector('[data-import]');
    if(importer) importer.onclick=async()=>{
      const field=list.querySelector('[name=episode-link]');
      const message=list.querySelector('[role=status]');
      const match=field.value.trim().match(/^https:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders|file\/d)\/([\w-]{10,160})(?:[/?#]|$)/);
      if(!match) {message.textContent='Paste a Google Drive folder or video link.';return}
      pending++;
      importer.disabled=true;
      message.textContent='Checking Drive…';
      try {
        let files;
        if(match[0].includes('/file/d/')) files=[{id:match[1],name:'Episode.mp4'}];
        else {
          const response=await fetch('/api/episodes?id='+match[1]);
          if(!response.ok) throw Error('Cannot read that folder. Check viewer access or paste individual video links.');
          files=await response.json();
        }
        if(!files.length) throw Error('No videos found. Use a folder with viewer access and videos directly inside, or paste a video link.');
        const before=episodes.length;
        for(const video of files.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}))) {
          if(!drive.valid(video.id)||item?.driveId===video.id||episodes.some(r=>r.ep.driveId===video.id)) continue;
          appendVideo(video);
        }
        field.value='';
        message.textContent=(episodes.length-before)+' added · '+(files.length-episodes.length+before)+' already linked. Check titles and numbers, then save.';
      } catch(err) {message.textContent=err.message}
      finally {pending--;importer.disabled=false}
    };
    for (const el of editor.querySelectorAll('[data-slot]')) {
      const slot=el.dataset.slot;
      const clear=el.querySelector('button');
      const clearLabel=clear.getAttribute('aria-label');
      const input=el.querySelector('input');
      const name=el.querySelector('strong');
      const hint=el.querySelector('small');
      const original=[name.textContent,hint.textContent];
      if(slot==='file') {
        kind.onchange=()=>{
          const series=kind.value==='Series';
          list.hidden=!series;
          input.accept=series?'.mp4,.m4v,.mov,.webm':media.map(x=>'.'+x).join(',');
          if(series && changes.file && !book(meta.file.ext)) {
            appendVideo(meta.file,changes.file);
            delete changes.file;
            meta.file=item?.file;
          }
          paint();
        };
        kind.onchange();
      }
      let attempt=0;
      function paint() {
        const failed=rejected.has(slot);
        if(slot==='file' && kind.value==='Series'&&!failed) {
          name.textContent='Add episodes';
          hint.textContent='Choose or drop multiple videos · MP4, M4V, WebM, MOV';
          clear.hidden=true;
          el.classList.remove('wl-attached','wl-rejected');
          return;
        }
        const data=failed?null:meta[slot];
        name.textContent=data?.name || original[0];
        hint.textContent=failed?'Try again or dismiss with ×':data?.remote?'Visible to everyone · Click to replace':data ? bytes(data.size)+' · Click to replace' : original[1];
        clear.hidden=!data&&!failed;
        clear.setAttribute('aria-label',failed?'Dismiss failed selection':clearLabel);
        el.classList.toggle('wl-attached',!!data);
        el.classList.toggle('wl-rejected',failed);
      }
      async function choose(list) {
        if (!list.length || editor.inert) return;
        const id=++attempt;
        const file=list[0];
        pending++;
        error.textContent='';
        try {
          if(slot==='file' && (list.length>1||kind.value==='Series')) {
            const checked=[];
            for(const video of [...list].sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}))) {
              const data=await validate(video,slot);
              if(book(data.ext)) throw new Error('Choose video files for episodes.');
              checked.push([data,video.slice(0,video.size,mime[data.ext])]);
            }
            if(id!==attempt) return;
            kind.value='Series';
            kind.onchange();
            for(const pair of checked) appendVideo(...pair);
            rejected.delete(slot);
            return;
          }
          if (list.length>1) throw new Error('Choose one file per pick.');
          const data=await validate(file,slot);
          if (id!==attempt) return;
          rejected.delete(slot);
          meta[slot]=data;
          // Slicing sets a trusted content type and leaves large videos as disk-backed blobs.
          changes[slot]=file.slice(0,file.size,mime[data.ext]);
          if (slot==='file') {
            if (book(data.ext)) kind.value='Book';
            else if (kind.value==='Book') kind.value='Movie';
            kind.onchange();
            if (!title.value.trim() || title.value===autoTitle) {
              autoTitle=file.name.replace(/\.[^.]+$/,'').replace(/_/g,' ').trim().slice(0,80);
              title.value=autoTitle;
              title.setCustomValidity('');
            }
          }
        } catch (err) {
          if (id===attempt) rejected.set(slot,errorText(err));
        } finally {
          pending--;
          paint();
          error.textContent=[...rejected.values()].join(' ');
        }
      }
      clear.onclick=()=>{
        attempt++;
        if (!rejected.delete(slot)) {
          meta[slot]=undefined;
          changes[slot]=null;
        }
        error.textContent=[...rejected.values()].join(' ');
        paint();
        input.focus();
      };
      input.onchange=()=>{
        const list=[...input.files];
        input.value='';
        choose(list);
      };
      el.ondragover=e=>{ e.preventDefault();el.classList.add('wl-over'); };
      el.ondragleave=()=>el.classList.remove('wl-over');
      el.ondrop=e=>{
        e.preventDefault();
        el.classList.remove('wl-over');
        choose(e.dataTransfer.files);
      };
      paint();
    }
    return key=>{
      if (pending) throw new Error('Wait a moment for the file check to finish.');
      if (rejected.size) throw new Error([...rejected.values()].join(' '));
      if (meta.file && book(meta.file.ext)!==(kind.value==='Book')) {
        throw new Error(book(meta.file.ext)?'Choose Book for this file.':'Choose Movie or Series for this video.');
      }
      const writes={};
      for (const [slot,value] of Object.entries(changes)) writes[slot+':'+key]=value;
      const uploads=[];
      if(kind.value!=='Series' && (episodes.length||item?.episodes?.length))
        throw new Error('Keep Series selected while episodes are attached.');
      if(kind.value==='Series') {
        const seen=new Set(item?.file||item?.driveId?['1:1']:[]);
        meta.episodes=episodes.map(({ep,season,number,title})=>{
          const pos=Number(season.value)+':'+Number(number.value);
          if(!+season.value||!+number.value||!season.validity.valid||!number.validity.valid)
            throw new Error('Enter a positive season and episode number for each video.');
          if(seen.has(pos)) throw new Error('Each episode needs a different number in its season.');
          seen.add(pos);
          const {blob,sent,...data}=ep;
          Object.assign(data,{season:+season.value,number:+number.value,title:title.value.trim()||'Episode '+number.value});
          if(blob) {
            writes['file:'+data.key]=blob;
            uploads.push({ep,data});
          }
          return data;
        }).sort((a,b)=>a.season-b.season||a.number-b.number);
        for(const old of item?.episodes||[]) if(!meta.episodes.some(ep=>ep.key===old.key)) writes['file:'+old.key]=null;
      }
      return {meta,writes,uploads};
    };
  }
  async function thumbnail(file) {
    const image=await createImageBitmap(file);
    const canvas=document.createElement('canvas');
    try {
      const scale=Math.min(1,960/Math.max(image.width,image.height));
      canvas.width=Math.max(1,Math.round(image.width*scale));
      canvas.height=Math.max(1,Math.round(image.height*scale));
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fffaf3';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Could not create the thumbnail.')),'image/jpeg',.9));
    } finally { image.close(); }
  }
  function covers(el) {
    const urls=[];
    let disposed=false;
    const groups=new Map();
    for (const img of el.querySelectorAll('img[data-cover]')) {
      const key=img.dataset.cover;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(img);
    }
    for (const [key,images] of groups) {
      read('cover:'+key).then(file=>{
        if (disposed || !file) return;
        const url=URL.createObjectURL(file);
        urls.push(url);
        for (const img of images) img.src=url;
      }).catch(()=>{ /* The generated cover stays visible if storage is unavailable. */ });
    }
    return ()=>{disposed=true;urls.forEach(url=>URL.revokeObjectURL(url));};
  }
  return {load,commit,read,controls,attach,covers,thumbnail,bytes,errorText};
})();
