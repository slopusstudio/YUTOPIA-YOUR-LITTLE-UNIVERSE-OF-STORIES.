(() => {
  'use strict';
  const root = document.getElementById('with-love-preview');
  const standalone = root.dataset.local === 'true';
  const storageKey = 'with-love.collection.v1';
  const picksUrl = '/api/picks';
  let shelfUnavailable=false;
  const version = 2;
  const formats = ['Movie', 'Series', 'Book'];
  const kinds = ['All', ...formats];
  const screens = [...root.querySelectorAll('.wl')].map((el,i) => ({
    el, i, section: 0, filter: 'All', order: 0, page: 0, feature: 0, panel: null, query:'', searching:false,
    radius: [10,7,3][i], showNotes: true
  }));
  let shelf = [];
  let selected = 0;
  let fileReady = false;
  let busy = false;
  const online = location.protocol !== 'file:' && location.hostname.endsWith('vercel.app');
  const admin=online && location.pathname.replace(/\/$/,'')==='/admin';
  if(admin) document.title='Owner · YUTOPIA';
  const valid = x => x && Number.isSafeInteger(x.key) && x.key >= 0 &&
    formats.includes(x.kind) && typeof x.title === 'string' && typeof x.note === 'string';
  function restore(state) {
    if (state?.version !== version || !Array.isArray(state.picks) || !state.picks.every(valid)) return;
    shelf = state.picks;
    if (standalone && screens[state.design]) selected = state.design;
  }
  async function start(entrance) {
    if (standalone) {
      let stored,backup;
      try {
        stored=await library.load();
        fileReady=true;
      } catch { /* Allow notes if browser file storage is disabled. */ }
      try {backup=JSON.parse(localStorage.getItem(storageKey));} catch { /* Storage disabled. */ }
      restore(stored || backup);
    } else restore(window.openai?.widgetState?.privateContent);
    if (online) {
      try {
        const rows = await fetch(picksUrl).then(r => r.ok ? r.json() : Promise.reject());
        const local=new Map(shelf.filter(x=>x.apiId).map(x=>[String(x.apiId),x]));
        let key=Math.max(0,...shelf.map(x=>x.key));
        const loaded = rows.map(row => ({
          ...(local.get(String(row.id)) || {key:++key}),
          apiId:row.id,kind:row.kind,...drive.unpack(row,local.get(String(row.id))),
          favorite: !!row.favorite, done: !!row.finished,episodes:[]
        }));
        const parents=new Map(loaded.filter(x=>x.kind==='Series').map(x=>[String(x.apiId),x]));
        shelf=loaded.filter(x=>{
          const link=x.kind==='Series' && x.note.match(/^\[YUTOPIA Episode:([\w-]+):(\d+):(\d+)\]$/);
          const parent=link && parents.get(link[1]);
          if(!parent||parent===x||!drive.valid(x.driveId)) return true;
          parent.episodes.push({apiId:x.apiId,driveId:x.driveId,season:+link[2],number:+link[3],title:x.title,key:'episode-'+x.apiId});
          return false;
        });
        for(const x of shelf) x.episodes.sort((a,b)=>a.season-b.season||a.number-b.number);
      } catch {
        shelfUnavailable=true;
      }
    }
    if(entrance) {
      await entrance;
      if(document.startViewTransition) {
        const transition=document.startViewTransition(()=>{renderAll();});
        await transition.updateCallbackDone;
        return;
      }
      const welcome=screens[0].el.querySelector('.wl-welcome');
      await welcome.animate([{opacity:1},{opacity:0}],{duration:350,easing:'ease-in'}).finished;
    }
    renderAll();
    if(entrance) screens[selected].el.querySelector('.wl-board')?.animate?.(
      [{opacity:0,transform:'translateY(16px)'},{opacity:1,transform:'translateY(0)'}],
      {duration:680,easing:'cubic-bezier(.2,.75,.22,1)'});
  }
  async function syncRemote(previous, next,children=false) {
    if (!online) return;
    const childRows=items=>items.flatMap(x=>(x.episodes||[]).map(ep=>({
      ...ep,kind:'Series',favorite:false,done:false,parent:ep,
      note:'[YUTOPIA Episode:'+x.apiId+':'+ep.season+':'+ep.number+']'
    })));
    const oldMap = new Map(previous.map(x => [x.apiId, x]));
    const nextMap = new Map(next.map(x => [x.apiId, x]));
    for (const item of next) {
      if (previous.includes(item)) continue;
      const old=oldMap.get(item.apiId);
      if(children && old && old.title===item.title && old.note===item.note && old.driveId===item.driveId) continue;
      const payload = {...drive.pack(item),kind:item.kind,favorite:item.favorite,finished:item.done};
      if (item.apiId) {
        const response=await fetch(picksUrl+'?id='+encodeURIComponent(item.apiId), {
          method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)
        });
        if (!response.ok) throw new Error('Could not update this pick.');
      } else {
        const result = await fetch(picksUrl, {
          method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)
        }).then(r => r.ok ? r.json() : Promise.reject(new Error('Could not save to the shared shelf. Retry Save without closing this form.')));
        item.apiId = result.id;
        if(item.parent) item.parent.apiId=result.id;
      }
    }
    if(!children) await syncRemote(childRows(previous),childRows(next),true);
    for (const item of previous) if (item.apiId && !nextMap.has(item.apiId)) {
      const response=await fetch(picksUrl+'?id='+encodeURIComponent(item.apiId), {method:'DELETE'});
      if (!response.ok) throw new Error('Could not remove this pick.');
    }
  }
  async function persist(s,{picks=shelf,design=selected,writes={},upload,draft},success) {
    if (busy) return;
    const data={version,picks,design};
    const status=s.el.querySelector('.wl-status');
    const target=s.el.querySelector('.wl-dialog') || s.el.querySelector('.wl-base');
    busy=true;
    target.inert=true;
    status.textContent='Saving…';
    try {
      if (upload) await upload(status);
      status.textContent='Saving…';
      await syncRemote(shelf,picks);
      if (fileReady) await library.commit(data,writes);
      else if (standalone) localStorage.setItem(storageKey,JSON.stringify(data));
      else if (new TextEncoder().encode(JSON.stringify(data)).length < 15000) {
        window.openai?.setWidgetState?.({modelContent:null,privateContent:data})?.catch(()=>{});
      }
    } catch (error) {
      // Retain successful row IDs if a later episode fails during this save.
      if(draft?.apiId && draft.episodes?.length) s.panel.savedDraft=draft;
      status.textContent=standalone ? library.errorText(error) : 'Couldn’t save your pick.';
      const selector=target.querySelector('[data-choose=design]');
      if (selector) selector.value=selected;
      return;
    } finally {
      target.inert=false;
      busy=false;
    }
    shelf=picks;
    selected=design;
    success();
  }

  const strokes = {
    search:'<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
    upload:'<path d="M12 16V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>',
    picture:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m4 18 5-5 3 3 4-5 5 6"/>',
    play:'<path d="M6 4v16l14-8Z" fill="currentColor"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    heart: '<path d="M20.8 4.9a5.6 5.6 0 0 0-8 .1l-.8.9-.85-.9a5.6 5.6 0 0 0-8 .1c-2.4 2.4-2 6.2.25 8.5L12 22l8.65-8.4c2.3-2.3 2.6-6.2.15-8.7Z"/>',
    Movie: '<path d="m3 10 18-4-1-4L2 6l1 4v10a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V10H3ZM6 5.2l3 3.5m3-4.9 3 3.6"/>',
    Book: '<path d="M12 6c-3-2-7-2-10-1v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14"/>',
    Series: '<rect x="2" y="7" width="20" height="14" rx="3"/><path d="m7 2 5 5 5-5"/>',
    All: '<rect x="3" y="3" width="7" height="7" rx="1.3"/><rect x="14" y="3" width="7" height="7" rx="1.3"/><rect x="3" y="14" width="7" height="7" rx="1.3"/><rect x="14" y="14" width="7" height="7" rx="1.3"/>',
    shuffle: '<path d="M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3.4-1.5 4.7-3.6m4.6-4.8C15.5 7.8 16.8 6 18 6h3m-3-3 3 3-3 3"/>',
    dice: '<g transform="rotate(-14 12 12)"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 8h.1M16 16h.1M8 16h.1M16 8h.1M12 12h.1" stroke-width="2.8"/></g>',
    sort: '<path d="M7 4v16m-4-4 4 4 4-4m6 4V4m-4 4 4-4 4 4"/>',
    tick: '<path d="m4 12 5 5L20 6"/>',
    back: '<path d="m14 6-6 6 6 6"/>',
    next: '<path d="m10 6 6 6-6 6"/>',
    close: '<path d="m6 6 12 12m0-12L6 18"/>',
    mail: '<rect x="2" y="4.5" width="20" height="15" rx="3"/><path d="m3 6 9 7 9-7"/>',
    pen: '<path d="M4 16 17 3l4 4L8 20l-6 2 2-6ZM14 6l4 4"/>',
    palette: '<path d="M12 22c-5.8 0-10-4.5-10-10S6 2 12 2s10 4.5 10 9-3.4 4.4-6.9 4.4c-2.1 0-2.3 1.9-1.2 3.3 1.5 1.8-.1 3.3-1.9 3.3Z"/><path stroke-width="3" d="M6.5 12h.01M9 7h.01m5.2-.2h.01m3.3 4h.01"/>',
    sparkle: '<path fill="currentColor" stroke-width=".8" d="M10 2c1.2 7.4 1.8 8.4 9 10-7.2 1.4-8 2.6-9 10-1-7.4-2.1-8.6-9-10 6.9-1.6 8-2.6 9-10Zm9 0c.4 2.8 1.1 3.7 4 4-2.9.6-3.4 1.2-4 4-.7-2.8-1-3.4-4-4 2.8-.4 3.3-1.2 4-4Z"/>'
  };
  const icon = name => `<svg class="wl-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${strokes[name]}</svg>`;
  const letter = `<svg class="wl-letter" aria-hidden="true" viewBox="0 0 54 46" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <g transform="rotate(-10 27 23)"><rect x="6" y="12" width="40" height="28" rx="3" fill="var(--wl-stamp)"/>
    <path d="m8 14 18 15 18-15M8 38l13-12m23 12L31 26"/><path fill="currentColor" d="M26 31c-2-2-9-6-7-10 1.5-3 5-2.5 7 .5 2-3 6-3.5 7-.2 1 3-3 7-7 9.7Z"/></g>
    <path d="m41 6 2-4m2 6 5-3m-2 7h4"/></svg>`;
  const doodle = `<svg class="wl-sketch" aria-hidden="true" viewBox="0 0 52 46" fill="none" stroke="currentColor" stroke-width="3.1" stroke-linecap="round" stroke-linejoin="round"><path d="M16 40C10 31 0 14 6 10c5-4 11 5 12 14C25 9 41-1 44 7c4 11-20 27-29 34"/><path d="m41 24 6-2m-8 7 4 2" stroke-width="2.3"/></svg>`;
  const swash = `<svg class="wl-swash" viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden="true"><path d="M2 11Q84-5 197 6Q118 3 68 12" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg>`;
  const esc = v => String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const get = key => shelf.find(x => x.key === Number(key));
  const label = type => ({All:'All picks', Movie:'Movies', Series:'Series', Book:'Books'})[type];
  const navLabels = s => [['Our shelf','Discover','Our notes'][s.i], 'Favorites', 'Finished','Uploads'];
  function visible(s) {
    const terms=s.query.trim().toLowerCase().split(/\s+/);
    const picks = shelf.filter(x => (s.section === 0 || (s.section === 1 ? x.favorite : s.section === 3 ? x.file || x.driveId || x.episodes?.length : x.done)) &&
      (s.filter === 'All' || x.kind === s.filter) &&
      terms.every(t=>(x.title+' '+x.note+' '+label(x.kind)).toLowerCase().includes(t)));
    if (s.order === 1) picks.sort((a,b) => a.title.localeCompare(b.title));
    if (s.order === 2) picks.reverse();
    if(s.bookOrder && (s.filter==='All'||s.filter==='Book')) {
      const books=picks.filter(x=>x.kind==='Book').sort((a,b)=>
        (s.bookOrder.get(a.key)??Infinity)-(s.bookOrder.get(b.key)??Infinity));
      let i=0;
      return picks.map(x=>x.kind==='Book'?books[i++]:x);
    }
    return picks;
  }
  function shuffleBooks(s) {
    const books=visible(s).filter(x=>x.kind==='Book');
    if(books.length<2) return;
    const first=books[0];
    for(let i=books.length-1;i>0;i--) {
      const j=Math.floor(Math.random()*(i+1));
      [books[i],books[j]]=[books[j],books[i]];
    }
    if(books[0]===first) [books[0],books[1]]=[books[1],books[0]];
    s.bookOrder=new Map(books.map((book,i)=>[book.key,i]));
    s.page=0;
  }
  function candidates(s, last) {
    return visible(s).filter(x=>x.key!==last && (s.section===2 || !x.done));
  }
  function randomPick(s, last) {
    const choices = candidates(s,last);
    return choices[Math.floor(Math.random()*choices.length)];
  }
  function poster(x) {
    const jacket=x.kind==='Book' && jackets.get(x.title);
    if (x.cover && !x.cover.remote && fileReady) return `<span class="wl-art wl-custom wl-image" aria-hidden="true">${icon('picture')}<img data-cover="${x.key}" alt=""></span>`;
    const thumb=drive.valid(x.coverId)?x.coverId:x.driveId;
    const useDrive=drive.valid(thumb) && (x.coverId || !jacket || x.title==='Binding 13 — Chloe Walsh');
    const src=useDrive?`https://drive.google.com/thumbnail?id=${thumb}&amp;sz=w640`:jacket;
    const image=src?`<img class="wl-thumb" loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${src}" ${useDrive&&jacket?`data-fallback="${jacket}"`:''} alt="">`:'';
    const design = (x.key + formats.indexOf(x.kind)) % 3;
    return `<span class="wl-art wl-custom tone-${design}" aria-hidden="true">${icon('sparkle')}<b>${esc(x.title)}</b>${icon(x.kind)}${image}</span>`;
  }
  const profileKey='yutopia.profiles.v1';
  let profiles=['Yukti'], active=0;
  try {
    const saved=JSON.parse(localStorage.getItem(profileKey));
    if(saved?.names?.[0]==='Yukti' && Array.isArray(saved.names) && saved.names.every(n=>typeof n==='string'&&n.length<=20)){
      profiles=saved.names;
      if(Number.isInteger(saved.active)&&profiles[saved.active]) active=saved.active;
    }
  } catch {}
  function avatar(i) {
    const color=['#ffc4cd','#c0ded3','#d7caff','#ffda9e'][i%4];
    return `<svg viewBox="0 0 48 48" class="wl-avatar" aria-hidden="true">
      <circle cx="24" cy="24" r="24" fill="${color}"/>
      <g fill="#fff9ef" stroke="#663842" stroke-width="1.55" stroke-linejoin="round">
        <path d="M13 21C4 1 17 0 21 17Q24 16 27 17C30 0 44 1 35 21C48 35 32 42 24 41C14 42 0 34 13 21Z"/>
        <path d="M21 32q3 4 6 0" fill="none" stroke-linecap="round"/>
      </g>
      <g fill="#63323e"><circle cx="17" cy="28" r="1.7"/><circle class="wl-eye" cx="31" cy="28" r="1.7"/></g>
      <path class="wl-wink" d="M28.5 29Q31 25.8 33.5 28.4" fill="none" stroke="#63323e" stroke-width="1.9" stroke-linecap="round"/>
      <g fill="#ff9caa"><ellipse cx="14" cy="32" rx="3" ry="1.8"/><ellipse cx="34" cy="32" rx="3" ry="1.8"/></g>
      <path d="M34 16C23 7 26 23 34 19C44 25 45 10 34 16" fill="#dc4461" stroke="#8d2941"/><circle cx="34" cy="17.5" r="2.3" fill="#fff0c8"/>
    </svg>`;
  }
  function welcome(s) {
    s.el.innerHTML=`<div class="wl-welcome">
      <div class="wl-evening" aria-hidden="true">
        ${Array.from({length:24},(_,i)=>`<i style="left:${(i*37+4)%100}%;top:${(i*61+7)%100}%;--size:${7+i*7%13}px;animation-delay:-${i*3.7}s;animation-duration:${i%2?12+i%9:4+i%5}s"></i>`).join('')}
      </div>
      <div class="wl-welcome-card">
        <div class="wl-welcome-brand">${letter}YUTOPIA</div>
        <h1>Who’s here?</h1>
        <div class="wl-choices">
          ${profiles.map((name,i)=>`<button class="wl-person" data-do="switch-profile" data-id="${i}">${avatar(i)}<span>${esc(name)}</span></button>`).join('')}
          <button class="wl-person" data-do="welcome-add" aria-expanded="false"><span class="wl-add-avatar">${icon('plus')}</span><span>Add profile</span></button>
        </div>
        <div class="wl-form" hidden>
          <label>Profile name<input name="profile" maxlength="20" placeholder="Enter a name" autocomplete="off"></label>
          <button class="wl-btn wl-main" data-do="create-profile">Open shelf ${icon('next')}</button>
          <p class="wl-local">Profiles stay on this device and share one shelf.</p>
        </div>
        <p class="wl-status" role="status"></p>
      </div>
    </div>`;
  }
  function profilePanel(s) {
    return `<div class="wl-form wl-people">
      <h2 id="wl-dialog-${s.i}">Who’s here?</h2>
      <div class="wl-line">${profiles.map((name,i)=>`<button class="wl-person" data-do="switch-profile" data-id="${i}" aria-pressed="${i===active}">${avatar(i)}<span>${esc(name)}</span></button>`).join('')}</div>
      <label>New profile<input name="profile" maxlength="20" placeholder="Enter a name" autocomplete="off"></label>
      <button class="wl-btn wl-main" data-do="create-profile">${icon('plus')}Add profile</button>
      <p class="wl-local">Profiles stay on this device. Everyone shares the same shelf.</p>
    </div>`;
  }
  function header(s) {
    const mark = s.i===1 ? icon('sparkle') : letter;
    const selector = standalone ? `<label class="wl-picker wl-design">${icon('palette')}
      <select aria-label="Switch design" data-choose="design">${screens.map(v => `<option value="${v.i}" ${v.i===s.i?'selected':''}>${v.el.dataset.variant}</option>`).join('')}</select></label>` : '';
    return `<header class="wl-header">
      <div class="wl-logo">
        <span class="wl-wordmark">${mark}YUTOPIA</span>
        <span class="wl-divider" aria-hidden="true">|</span>
        <span class="wl-tagline">LITTLE UNIVERSE OF STORIES.</span>
      </div>
      <nav class="wl-nav" aria-label="Collection">${(standalone?[0,3,1,2]:[0,1,2]).map(i =>
        `<button data-do="section" data-id="${i}" aria-pressed="${i===s.section}">${navLabels(s)[i]}${i===s.section?'<span class="wl-indicator" aria-hidden="true"></span>':''}</button>`).join('')}</nav>
      <div class="wl-actions">${selector}<button data-do="add" aria-label="Add a pick" class="wl-btn wl-main">${icon(fileReady?'upload':'plus')}<span>Add a pick</span></button>
      <div class="wl-identity"><button data-do="profiles" aria-label="Switch profile, ${esc(profiles[active])}">${avatar(active)}<span>${esc(profiles[active])}</span></button>
      <button data-do="new-profile" aria-label="Add profile" title="Add profile">${icon('plus')}</button></div></div>
    </header>`;
  }
  function hero(s, picks) {
    if(admin) return `<section class="wl-owner wl-form" aria-label="Owner controls">
      <h1>Manage uploads</h1>
      <p>Connect the owner's Google account to send movies and books to YUTOPIA Media.</p>
      <div class="wl-line">
        <button type="button" data-do="drive" class="wl-btn wl-soft">${drive.connected()?'Disconnect Google Drive':'Connect Google Drive'}</button>
        <button type="button" data-do="invite" class="wl-btn wl-main" ${drive.connected()?'':'hidden'}>Enable homepage uploads</button>
        <a class="wl-text" href="/">View shelf</a>
      </div>
      <div data-config hidden>
        <button type="button" data-do="copy-config" class="wl-btn wl-main">Copy configuration</button>
        <input aria-label="Encrypted Vercel setting" type="text" autocomplete="off" spellcheck="false" readonly hidden name="inviteLink" style="-webkit-text-security:disc;color:transparent">
      </div>
      <p class="wl-local">Once enabled, anyone visiting the homepage can use your Drive storage and view uploads. Disconnecting here only signs you out. Revoke YUTOPIA in Google to stop uploads.</p>
      <p class="wl-owner-message" role="status"></p>
    </section>`;
    const surprise = shelf.length ? `<button class="wl-btn wl-main" data-do="surprise" ${!candidates(s).length?'disabled':''}>${icon('dice')}Surprise me</button>` : '';
    if (s.i === 0) return `<div class="wl-sunset">
      <div class="wl-intro"><h1>For you, <em>always.${swash}</em> ${doodle}</h1>
        <p>Movies, books and series that made me think of you.</p>${surprise}
      </div></div>`;
    if (s.i === 2) return `<div class="wl-scribble">
      <h1>Thought of <em>you${swash}</em> ${doodle}</h1>
      ${surprise}</div>`;
    const x = picks.find(item=>item.key===s.feature) || picks[0];
    if (!x) return '<div class="wl-film"></div>';
    s.feature = x.key;
    const long = x.title.length>20;
    return `<div class="wl-film wl-alt-film" aria-live="polite">
      <div class="wl-spot">
        <div class="wl-eyebrow">${icon('sparkle')}${s.section===2?'From our archive':'Tonight’s pick'}</div>
        <h1 class="${long?'wl-long':''}">${esc(x.title)}</h1>
        <p>${esc(x.note || (x.kind==='Book'?'A story to read together.':'Let’s watch this one together.'))}</p>
        <div class="wl-line">
          <button class="wl-btn wl-main" data-do="open" data-id="${x.key}">${icon('mail')}${x.note?'Read my note':'Open pick'}</button>
          <button class="wl-btn wl-ghost" data-do="shuffle" ${!candidates(s,x.key).length?'disabled':''}>${icon('shuffle')}Shuffle</button>
        </div>
      </div><div class="wl-feature-art">${poster(x)}</div>
    </div>`;
  }
  function tools(s) {
    const tabs = kinds.map(kind=>`<button data-do="filter" data-id="${kind}" aria-pressed="${s.filter===kind}">
      ${s.i===0 ? icon(kind):''}${kind==='All' && s.i!==0 ? (s.i===1?'All':'All notes') : label(kind)}</button>`).join('');
    const mixed=s.bookOrder && (s.filter==='All'||s.filter==='Book');
    const orders=['Recently added','Title A–Z','Oldest first'];
    const sort = `<label class="wl-picker wl-sort">${icon('sort')}<span>${mixed?'Books shuffled':orders[s.order]}</span>
      <select data-choose="order" aria-label="Sort collection">${mixed?'<option disabled selected>Books shuffled</option>':''}${orders.map((k,j)=>`<option value="${j}" ${!mixed&&s.order===j?'selected':''}>${k}</option>`).join('')}</select></label>`;
    return `<div class="wl-tools">${s.i===1?`<h2>${s.section?navLabels(s)[s.section]:'Our collection'}</h2>`:''}
      <div class="wl-tabs" role="group" aria-label="Type of story">${tabs}</div>
      <div class="wl-find-tools"><button data-do="search" aria-label="Search" aria-expanded="${s.searching}">${icon('search')}<span>Search</span></button>${s.i!==1?sort:''}</div></div>
      ${s.searching?`<div class="wl-search" role="search">${icon('search')}<input name="query" type="search" autocomplete="off" aria-label="Search titles and notes" placeholder="Search titles and notes…" value="${esc(s.query)}"><button data-do="search" aria-label="Close search">${icon('close')}</button></div>`:''}`;
  }
  function favorite(x) {
    return `<button data-do="heart" data-id="${x.key}" class="wl-heart"
      aria-pressed="${!!x.favorite}" aria-label="Favorite ${esc(x.title)}">${icon('heart')}</button>`;
  }
  function tile(x,s) {
    const caption = `<span class="wl-title">${esc(x.title)}</span>`;
    const total=(x.episodes?.length||0)+(x.file||x.driveId?1:0);
    const meta = `<span class="wl-type">${icon(x.kind)}${x.kind==='Series'&&total?total+(total===1?' episode':' episodes'):x.kind}${x.done?`<span class="wl-done">${icon('tick')}Finished</span>`:''}</span>`;
    const note = s.showNotes && x.note ? `<span class="wl-hand">${esc(x.note)}</span>` : '';
    return `<article class="wl-tile"><button class="wl-open" data-do="open" data-id="${x.key}" aria-label="Open ${esc(x.title)}">
      <span class="wl-framed">${poster(x)}${x.file||x.driveId||x.episodes?.length?`<span class="wl-badge">${icon(x.kind==='Book'?'Book':'play')}</span>`:''}</span>
      <span class="wl-caption">${s.i===2 ? meta+caption+note : caption+meta}</span>
    </button>${favorite(x)}</article>`;
  }
  function categoryHead(s,kind,count,seeAll) {
    return `<div class="wl-category-head"><h2>${icon(kind)}${label(kind)} <small>${count}</small></h2>
      <div class="wl-book-actions">
        ${kind==='Book'&&count>1?`<button class="wl-text" data-do="mix-books" aria-label="Shuffle books" title="Shuffle books">${icon('shuffle')}<span>Shuffle</span></button>
          ${s.bookOrder?`<button class="wl-text" data-do="restore-books" aria-label="Restore book order" title="Restore book order">${icon('close')}</button>`:''}`:''}
        ${seeAll?`<button class="wl-text" data-do="filter" data-id="${kind}">See all ${icon('next')}</button>`:''}
      </div></div>`;
  }
  function collection(s,picks) {
    if(shelfUnavailable&&!shelf.length) return '<div class="wl-empty"><p>Couldn’t load the shared shelf.</p><button class="wl-btn wl-main" data-do="reload-shelf">Try again</button></div>';
    if(s.query.trim()&&!picks.length) return `<div class="wl-empty"><p>No matches in this section.</p><button data-do="clear-search" class="wl-btn wl-soft">Clear search</button></div>`;
    if(s.filter==='All' && picks.length) {
      return ['Book','Movie','Series'].map(kind=>{
        const group=picks.filter(x=>x.kind===kind);
        if(!group.length) return '';
        return `<section class="wl-category" aria-label="${label(kind)}">
          ${categoryHead(s,kind,group.length,group.length>6)}
          <div class="wl-grid">${group.slice(0,6).map(x=>tile(x,s)).join('')}</div>
        </section>`;
      }).join('');
    }
    const count = Math.ceil(picks.length/6);
    s.page = Math.max(0,Math.min(s.page,count-1));
    const rows = picks.slice(s.page*6,s.page*6+6);
    if (!rows.length) {
      if (s.section===3 && s.filter==='All') return `<div class="wl-empty"><p>Bring your own stories.</p><button class="wl-btn wl-main" data-do="add">${icon('upload')}Upload a movie or book</button></div>`;
      const message = s.filter!=='All' ?
        `No ${label(s.filter).toLowerCase()} in this section yet.` :
        s.section===1 ? 'Tap a heart to save a favorite here.' : s.section===2 ? 'Your finished stories will go here.' : 'Your shelf is empty';
      return `<div class="wl-empty">${!shelf.length?letter:''}<p>${message}</p><button class="wl-btn wl-soft" data-do="${shelf.length?'home':'add'}">${shelf.length?'See all picks':icon('plus')+'Add your first pick'}</button></div>`;
    }
    const head=s.filter==='Book'?`<div class="wl-category wl-books-heading">${categoryHead(s,'Book',picks.length,false)}</div>`:'';
    return `${head}<div class="wl-grid">${rows.map(x=>tile(x,s)).join('')}</div>${count<2?'':`<div class="wl-pager">
      <button data-do="page" data-id="-1" aria-label="Previous page" ${s.page===0?'disabled':''}>${icon('back')}</button>
      ${s.page+1} / ${count}<button data-do="page" data-id="1" aria-label="Next page" ${s.page+1===count?'disabled':''}>${icon('next')}</button></div>`}`;
  }
  function editor(s,x) {
    return `<div class="wl-form">
      <h2 id="wl-dialog-${s.i}">${x?'Edit pick':'Add a pick'}</h2>
      <div class="wl-fields">
        <label>Title<input name="title" required maxlength="80" value="${esc(x?.title||'')}" placeholder="Movie, series or book title"></label>
        <label>Type<select name="kind">${formats.map(k=>`<option ${(x?.kind||s.panel.kind||s.filter)===k?'selected':''}>${k}</option>`).join('')}</select></label>
      </div>
      ${fileReady?library.controls(icon):standalone?'<p role="alert">File storage is unavailable. Allow site storage to attach a movie or book.</p>':''}
      <div class="wl-episode-editor" hidden>
        ${x?.kind==='Series'&&(x.file||x.driveId)?'<p class="wl-local">Your original video stays as Season 1, Episode 1.</p>':''}
        ${online?`<div class="wl-import"><label>From Google Drive<input type="url" name="episode-link" placeholder="Paste a folder or video link"></label>
          <button type="button" class="wl-btn wl-soft" data-import>Import</button>
          <small class="wl-local">Use a viewer-accessible folder with videos directly inside. Import again to add new episodes. No re-upload.</small>
          <small class="wl-local" role="status"></small></div>`:''}
      </div>
      <label>Your note<textarea name="note" rows="2" maxlength="320" placeholder="I picked this because…">${esc(x?.note||'')}</textarea></label>
      ${online?`<p class="wl-local">Saving shares your cover, title and note with everyone. Anyone with the link can view or download your file.</p>
        ${admin&&drive.connected()&&x?.driveId?'<button type="button" class="wl-text" data-do="unlink">Unlink Drive file on save</button>':''}`:
        fileReady?'<p class="wl-local">Files stay in this browser on this device. Keep your originals.</p>':''}
      <p class="wl-status" role="alert"></p>
      <div class="wl-line">${x?'<button type="button" data-do="remove" class="wl-text">Remove pick</button>':''}
      <button class="wl-btn wl-main" type="button" data-do="save">${icon('tick')}${x?'Save changes':'Save pick'}</button></div>
    </div>`;
  }
  function episodeList(x) {
    if(x.kind!=='Series') return '';
    const rows=x.episodes||[];
    let season;
    return `<div class="wl-episode-list">${rows.map((ep,i)=>{
      const heading=ep.season!==season?`<h3>Season ${ep.season}</h3>`:'';
      season=ep.season;
      return `${heading}<button data-do="episode" data-episode="${i}"><b>${ep.number}</b><span>${esc(ep.title)}</span>${icon('play')}</button>`;
    }).join('')}<button class="wl-text" data-do="edit">${icon('plus')}Add episodes</button></div>`;
  }
  function details(s,x) {
    return `<div class="wl-details">
      <div class="wl-book">${poster(x)}</div>
      <div class="wl-copy">
        <span class="wl-type">${icon(x.kind)}${x.kind}</span>
        <h2 id="wl-dialog-${s.i}">${esc(x.title)}</h2>
        ${episodeList(x)}
        ${x.kind==='Book'&&!x.file&&!drive.valid(x.driveId)?'<p class="wl-file-info">No book file is linked to this pick.</p>':''}
        ${x.file ? `<div class="wl-file-info">${esc(x.file.name)} · ${library.bytes(x.file.size)}</div>`:''}
        <div class="wl-line">
          ${x.file?`<button data-do="read" class="wl-btn wl-main">${x.kind==='Book'?icon('Book')+'Read book':icon('play')+(x.kind==='Series'?'Play episode':'Play movie')}</button>`:''}
          ${drive.valid(x.driveId)?`<button data-do="preview" class="wl-btn wl-main">${x.kind==='Book'?icon('Book')+'Read book':icon('play')+(x.kind==='Series'?'Watch episode':'Watch movie')}</button>`:''}
          ${x.kind==='Book'&&!x.file&&!x.driveId&&fileReady?`<button data-do="edit" class="wl-btn wl-main">${icon('upload')}Attach PDF or book</button>`:''}
          <button data-do="done" class="wl-btn ${x.done||x.file||x.driveId?'wl-soft':'wl-main'}" aria-pressed="${!!x.done}">${icon('tick')}${x.done?'Finished':x.kind==='Book'?'Mark as read':'Mark as watched'}</button>
          ${favorite(x)}
        </div>
        <div class="wl-line"><button class="wl-text" data-do="edit">${icon('pen')}Edit pick</button>
        ${s.panel.random && candidates(s,x.key).length?`<button class="wl-text" data-do="again">${icon('dice')}Pick again</button>`:''}</div>
        ${x.note ? `<p class="wl-message">${esc(x.note)}</p>`:''}
      </div></div>`;
  }
  function preview(s,x) {
    const book=x.kind==='Book';
    return `<div class="wl-reader wl-preview ${book?'wl-reading':'wl-cinema'}">
      <div class="wl-line">
        <button class="wl-text" data-do="back">${icon('back')}Back</button>
        <div class="wl-preview-title"><small>YUTOPIA &nbsp; ✦ &nbsp; ${book?'Reading room':'Movie night'}</small>
        <h2 id="wl-dialog-${s.i}">${esc(x.title)}</h2></div>
        <button class="wl-text" data-do="expand" aria-label="Fullscreen" title="Fullscreen">
          <svg class="wl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6"/></svg>
        </button>
      </div>
      <div class="wl-display"><iframe title="${esc(x.title)}" ${book?'data-src':'src'}="https://drive.google.com/file/d/${x.driveId}/preview" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe></div>
      <div class="wl-reader-footer"><span>${book?'Reading room':'Movie night'} · YUTOPIA</span>
      <a href="https://drive.google.com/file/d/${x.driveId}/view" target="_blank" rel="noopener noreferrer">Open in Drive</a>
      <button class="wl-text" data-do="retry">Reload</button></div>
    </div>`;
  }
  function playing(s) {
    const show=get(s.panel.key);
    const ep=show?.episodes?.[s.panel.episode];
    return ep?{...ep,kind:'Series',title:show.title+' · S'+ep.season+' E'+ep.number+' · '+ep.title}:show;
  }
  function panel(s) {
    const x = playing(s);
    const content = s.panel.mode==='profiles' ? profilePanel(s) : s.panel.mode==='edit' ? editor(s,x) :
      s.panel.mode==='preview' && drive.valid(x.driveId) ? preview(s,x) :
      s.panel.mode==='read' ? `<div class="wl-reader">
        <div class="wl-line"><button class="wl-text" data-do="back">${icon('back')}Back</button>
        <h2 id="wl-dialog-${s.i}">${esc(x.title)}</h2></div>
        <div class="wl-display">Opening file…</div>
        <div class="wl-reader-footer"><span>${x.file.ext==='epub'?'EPUB · Text view':esc(x.file.name)}</span><a hidden>Download original</a></div>
      </div>` :
      s.panel.mode==='remove' ? `<div class="wl-delete"><h2 id="wl-dialog-${s.i}">Remove ${esc(x.title)}?</h2>
        <p>${x.file || x.cover?'This removes the pick, note and attached copies from the shelf. Your original files stay on your device.':'This removes the pick and its note from all three designs.'}</p>
      ${x.episodes?.length?`<p>This also removes ${x.episodes.length} episodes from the shelf.</p>`:''}
      ${x.driveId||x.episodes?.some(ep=>ep.driveId)?'<p>Originals stay in Google Drive.</p>':''}
        <div class="wl-line"><button data-do="edit" class="wl-btn wl-soft">Keep pick</button><button data-do="confirm" class="wl-btn wl-main">Remove</button></div></div>` :
      details(s,x);
    return `<div class="wl-shade"><div class="wl-dialog" role="dialog" aria-modal="true" aria-labelledby="wl-dialog-${s.i}">
      <button class="wl-x" data-do="close" aria-label="Close">${icon('close')}</button>${content}
      ${s.panel.mode!=='edit'?'<p class="wl-status" role="alert"></p>':''}</div></div>`;
  }
  function refresh(s,dialogOnly=false) {
    s.disposeReader?.();
    s.disposePanelCovers?.();
    s.disposePanelCovers=null;
    if(dialogOnly && s.el.querySelector('.wl-base')) {
      const board=s.el.querySelector('.wl-board');
      board.querySelector('.wl-base').inert=!!s.panel;
      board.querySelector(':scope > .wl-shade,:scope > .wl-status').outerHTML=s.panel?panel(s):'<p class="wl-status" role="alert"></p>';
      s.disposeReader=s.attachments=null;
      mountPanel(s);
      return;
    }
    s.disposeCovers?.();
    s.disposeReader=s.disposeCovers=s.attachments=null;
    if(standalone && s.el.hidden) {
      s.el.replaceChildren();
      return;
    }
    const picks = visible(s);
    if (s.panel && s.panel.key!==undefined && !get(s.panel.key)) s.panel=null;
    s.el.innerHTML = `<div class="wl-board">
      <div class="wl-base" ${s.panel?'inert':''}>
        ${header(s)}${hero(s,picks)}${tools(s)}<div class="wl-results" aria-live="polite">${collection(s,picks)}</div>
      </div>${s.panel?panel(s):''}
      ${s.panel?'':'<p class="wl-status" role="alert"></p>'}</div>`;
    s.el.querySelectorAll('button,select').forEach(el=>el.classList.add('cursor-interaction'));
    if (fileReady && !s.el.hidden) s.disposeCovers=library.covers(s.el.querySelector('.wl-base'));
    mountPanel(s);
  }
  function mountPanel(s) {
    const frame=s.el.querySelector('.wl-reading iframe[data-src]');
    if(frame) {
      const item=get(s.panel.key);
      const url='/api/pdf?id='+item.driveId;
      s.disposeReader=mountPdf(frame,url);
    }
    if (fileReady && s.panel && !s.el.hidden) {
      s.disposePanelCovers=library.covers(s.el.querySelector('.wl-dialog'));
      const item=get(s.panel?.key);
      if (s.panel?.mode==='edit' && s.el.querySelector('.wl-attachments')) s.attachments=library.attach(s.el.querySelector('.wl-dialog .wl-form'),item);
      if (s.panel?.mode==='read') s.disposeReader=reader.mount(s.el.querySelector('.wl-reader'),playing(s));
    }
  }
  function showLocal() {
    screens.forEach(s=>{s.el.hidden=s.i!==selected;});
  }
  function renderAll() {
    if (standalone) showLocal();
    screens.forEach(s=>refresh(s));
  }
  const motionAllowed=()=>!matchMedia('(prefers-reduced-motion: reduce)').matches;
  function glide(s,action,direction=0,previousMark) {
    if(!motionAllowed() || !s.el.animate) return;
    const enter=(node,x,y,delay=0)=>node?.animate(
      [{opacity:0,translate:x+'px '+y+'px'},{opacity:1,translate:'0 0'}],
      {duration:480,delay,fill:'backwards',easing:'cubic-bezier(.2,.74,.24,1)'});
    if(action==='search') enter(s.el.querySelector('.wl-search'),0,-8);
    if(previousMark) {
      const mark=s.el.querySelector('.wl-indicator');
      const next=mark.getBoundingClientRect();
      const dx=previousMark.left+previousMark.width/2-next.left-next.width/2;
      const timing={duration:560,easing:'cubic-bezier(.22,.75,.2,1)'};
      if(next.width) mark.animate([
        {translate:dx+'px 0',scale:(previousMark.width/next.width)+' 1'},
        {translate:'0 0',scale:'1 1'}
      ],timing);
      s.el.querySelector('.wl-sunset,.wl-film,.wl-scribble')?.animate([
        {opacity:.78,translate:direction*7+'px 0'},{opacity:1,translate:'0 0'}
      ],timing);
      s.el.querySelector('.wl-tools').animate([{opacity:.58},{opacity:1}],timing);
    }
    if(action==='shuffle'||action==='filter')
      enter(s.el.querySelector('.wl-spot'),direction*14,6);
    if(!['section','home','page','filter','order','search','clear-search','mix-books','restore-books'].includes(action)) return;
    const groups=s.el.querySelectorAll('.wl-results :is(.wl-category-head,.wl-tile,.wl-category-add,.wl-empty,.wl-pager)');
    Array.from(groups).slice(0,14).forEach((node,i)=>enter(node,direction*14,direction?0:10,Math.min(i,5)*22));
  }
  // Keep the outgoing dialog or design visible while the new view is rendered.
  function crossfade(s,render) {
    if(!motionAllowed()||!document.startViewTransition) {
      render();
      if(motionAllowed()) screens[selected].el.animate?.([{opacity:.5},{opacity:1}],{duration:320});
      return;
    }
    const html=document.documentElement;
    html.classList.add('wl-switching');
    const transition=document.startViewTransition(render);
    s.transition=transition;
    transition.finished.finally(()=>{
      if(s.transition===transition) html.classList.remove('wl-switching');
    });
  }
  function update(s, all=false, focus='',dialogOnly=false) {
    if (all) renderAll();
    else refresh(s,dialogOnly);
    const target = s.panel ? (s.el.querySelector('input[name=title]') || s.el.querySelector('.wl-x')) :
      (focus && s.el.querySelector(focus)) || s.el.querySelector('[data-do="section"][aria-pressed="true"]');
    target?.focus({preventScroll:true});
  }
  function reset(s) {
    s.bookOrder=null;
    s.query='';s.searching=false;
    s.section = s.page = s.order = 0;
    s.filter = 'All';
  }
  function handle(s,button) {
    if (busy) return;
    const {do:action, id} = button.dataset;
    const previousMark=action==='section'&&Number(id)!==s.section&&motionAllowed()
      ?s.el.querySelector('.wl-indicator')?.getBoundingClientRect():null;
    const direction=action==='page'?Number(id):action==='filter'?Math.sign(kinds.indexOf(id)-kinds.indexOf(s.filter)):
      action==='section'?Math.sign([0,3,1,2].indexOf(Number(id))-[0,3,1,2].indexOf(s.section)):0;
    const item = get(id ?? s.panel?.key);
    const source = `[data-do="${action}"]${id===undefined?'':`[data-id="${id}"]`}`;
    let focus=source;
    switch(action) {
      case 'reload-shelf': location.reload(); return;
      case 'welcome-add': {
        const form=s.el.querySelector('.wl-form');
        form.hidden=!form.hidden;
        button.setAttribute('aria-expanded',String(!form.hidden));
        if(!form.hidden) form.querySelector('input').focus();
        else button.focus();
        return;
      }
      case 'profiles': case 'new-profile':
        s.panel={mode:'profiles',source};
        update(s);
        s.el.querySelector(action==='new-profile'?'[name=profile]':'.wl-person[aria-pressed=true]').focus();
        return;
      case 'switch-profile': case 'create-profile': {
        let next=Number(id);
        const names=profiles.slice();
        const status=s.el.querySelector('.wl-status');
        if(action==='create-profile'){
          const name=s.el.querySelector('[name=profile]').value.trim();
          if(!name){status.textContent='Enter a profile name.';return;}
          if(names.some(n=>n.toLowerCase()===name.toLowerCase())){status.textContent='That profile already exists. Select it above.';return;}
          next=names.push(name)-1;
        }
        try {localStorage.setItem(profileKey,JSON.stringify({names,active:next}));}
        catch {
          if(action==='create-profile'){status.textContent='Allow browser storage to save profiles.';return;}
        }
        profiles=names;
        active=next;
        s.panel=null;
        if(s.el.querySelector('.wl-welcome')){
          busy=true;
          let entrance;
          if(action==='switch-profile'&&!matchMedia('(prefers-reduced-motion: reduce)').matches) {
            button.classList.add('wl-hop');
            const burst=document.createElement('span');
            burst.className='wl-burst';
            burst.setAttribute('aria-hidden','true');
            burst.innerHTML=['♥','✦','♥','✦','♥'].map((shape,i)=>
              `<i style="--dx:${(i-2)*33}px;--dy:${-84+Math.abs(i-2)*20}px">${shape}</i>`).join('');
            button.append(burst);
            s.el.querySelector('.wl-welcome-card').classList.add('wl-entering');
            entrance=button.querySelector('.wl-avatar').getAnimations()
              .find(animation=>animation.animationName==='wl-hop')?.finished.catch(()=>{});
          }
          status.textContent='Opening your shelf…';
          start(entrance).then(()=>screens[selected].el.querySelector('[data-do=profiles]')?.focus({preventScroll:true}))
            .finally(()=>{busy=false;});
          return;
        }
        update(s,true,'[data-do=profiles]');
        return;
      }
      case 'unlink':
        s.panel.unlink=!s.panel.unlink;
        button.textContent=s.panel.unlink?'File will be unlinked · Undo':'Unlink Drive file on save';
        return;
      case 'copy-config': {
        if(!admin) return;
        const field=s.el.querySelector('[name=inviteLink]');
        const status=s.el.querySelector('.wl-owner-message');
        if(!field.value) return;
        const copied=()=>{status.textContent='Copied. Paste into YUTOPIA_UPLOAD_CONFIG in Vercel, save for Production and redeploy. Keep it private.';};
        const fallback=()=>{
          field.hidden=false;
          field.focus();
          field.select();
          try {
            if(document.execCommand('copy')) {field.hidden=true;copied();return;}
          } catch {}
          status.textContent='Clipboard blocked. The setting is selected. Press Ctrl+C or ⌘C, then paste it in Vercel.';
        };
        if(navigator.clipboard?.writeText) navigator.clipboard.writeText(field.value).then(copied,fallback);
        else fallback();
        return;
      }
      case 'invite': {
        if(!admin) return;
        const status=s.el.querySelector('.wl-owner-message');
        button.disabled=true;
        drive.invite().then(result=>{
          const field=s.el.querySelector('[name=inviteLink]');
          s.el.querySelector('[data-config]').hidden=!!result.enabled;
          if(result.enabled) {
            field.hidden=true;
            field.value='';
            status.textContent='Homepage uploads enabled. Visitors can now save files without signing in.';
            return;
          }
          field.value=result.setup;
          field.hidden=true;
          status.textContent='Click Copy configuration, then paste into Vercel as YUTOPIA_UPLOAD_CONFIG and redeploy. Keep it private.';
        }).catch(err=>{status.textContent=err.message;}).finally(()=>{button.disabled=false;});
        return;
      }
      case 'drive': {
        if(!admin) return;
        const status=s.el.querySelector('.wl-owner-message');
        const field=s.el.querySelector('[name=inviteLink]');
        s.el.querySelector('[data-config]').hidden=true;
        field.hidden=true;
        field.value='';
        status.textContent='';
        button.disabled=true;
        const task=button.textContent.startsWith('Disconnect')?Promise.resolve(drive.disconnect()):drive.connect();
        task.then(()=>{
          s.el.querySelector('[data-do=invite]').hidden=!drive.connected();
          button.textContent=drive.connected()?'Disconnect Google Drive':'Connect Google Drive';
          status.textContent=drive.connected()?'Connected. Enable homepage uploads to allow visitors to upload.':'Disconnected.';
        }).catch(err=>{status.textContent=err.message;}).finally(()=>{button.disabled=false;});
        return;
      }
      case 'save': savePick(s); return;
      case 'section': reset(s); s.section=Number(id); break;
      case 'home': reset(s); break;
      case 'filter': s.filter=id; s.page=0; break;
      case 'page': s.page+=Number(id); break;
      case 'shuffle': s.feature=randomPick(s,s.feature)?.key; break;
      case 'mix-books': shuffleBooks(s); break;
      case 'restore-books': s.bookOrder=null; s.page=0; focus='[data-do=mix-books]'; break;
      case 'search': case 'clear-search':
        s.searching=action==='clear-search'||!s.searching;
        s.query='';s.page=0;
        focus=s.searching?'[name=query]':'[data-do=search]';
        break;
      case 'add': s.panel={mode:'edit',source,kind:id}; break;
      case 'open': s.panel={mode:'view',key:item.key,source}; break;
      case 'surprise': case 'again': {
        const x=randomPick(s,s.panel?.key);
        if (!x) return;
        s.panel={mode:'view',key:x.key,random:true,source:'[data-do="surprise"]'};
        break;
      }
      case 'heart': case 'done': {
        const field=action==='heart'?'favorite':'done';
        const picks=shelf.map(x=>x===item ? {...x,[field]:!x[field]} : x);
        persist(s,{picks},()=>update(s,true,focus));
        return;
      }
      case 'episode': {
        s.panel.episode=Number(button.dataset.episode);
        s.panel.mode=item.episodes[s.panel.episode].driveId?'preview':'read';
        break;
      }
      case 'back': delete s.panel.episode; s.panel.mode='view'; break;
      case 'expand': {
        const dialog=s.el.querySelector('.wl-dialog');
        const frame=dialog.querySelector('.wl-pdf')?dialog:dialog.querySelector('.wl-preview iframe');
        const fallback=()=>dialog.classList.toggle('wl-expanded');
        if(document.fullscreenElement) {document.exitFullscreen();return;}
        if(frame.requestFullscreen) frame.requestFullscreen().catch(fallback);
        else fallback();
        return;
      }
      case 'retry': break;
      case 'preview': case 'read': case 'edit': case 'remove': s.panel.mode=action; break;
      case 'confirm': {
        const picks=shelf.filter(x=>x.key!==item.key);
        const writes={['file:'+item.key]:null,['cover:'+item.key]:null};
        for(const ep of item.episodes||[]) writes['file:'+ep.key]=null;
        persist(s,{picks,writes},()=>{s.panel=null;update(s,true);});
        return;
      }
      case 'close':
        focus=s.panel.source;
        crossfade(s,()=>{s.panel=null;update(s,false,focus,true);});
        return;
      default: return;
    }
    update(s,false,focus,!!s.panel);
    glide(s,action,direction,previousMark);
  }
  function savePick(s) {
    const titleInput=s.el.querySelector('[name="title"]');
    const title=titleInput.value.trim();
    if (!title) {
      titleInput.setCustomValidity('Please enter a title.');
      titleInput.reportValidity();
      titleInput.focus();
      return;
    }
    const item=get(s.panel.key);
    const kind=s.el.querySelector('[name="kind"]').value;
    const note=s.el.querySelector('[name="note"]').value.trim();
    const key=item?.key ?? Math.max(0,...shelf.map(x=>x.key))+1;
    let attachments;
    try {
      attachments=s.attachments?.(key) || {};
    } catch (err) {
      s.el.querySelector('.wl-status').textContent=err.message;
      return;
    }
    const entry={favorite:false,done:false,...item,key,title,kind,note,...attachments.meta};
    if(s.panel.savedDraft) {
      entry.apiId=s.panel.savedDraft.apiId;
      const saved=new Map(s.panel.savedDraft.episodes.map(ep=>[ep.key,ep.apiId]));
      for(const ep of entry.episodes||[]) ep.apiId??=saved.get(ep.key);
    }
    const picks=item?shelf.map(x=>x===item ? entry : x):[entry,...shelf];
    const slot='file:'+key;
    const blob=attachments.writes?.[slot];
    const cloud=online;
    if (s.panel.unlink || blob) delete entry.driveId;
    const coverSlot='cover:'+key;
    const coverBlob=attachments.writes?.[coverSlot];
    if(coverBlob===null) delete entry.coverId;
    const shareCover=cloud && fileReady && entry.cover && !entry.cover.remote && (coverBlob || !entry.coverId);
    const upload=cloud && (shareCover || blob || attachments.uploads?.length) ? async status=>{
      if(shareCover) {
        const source=coverBlob || await library.read(coverSlot);
        if(!source) throw new Error('Choose the cover again or remove it to continue.');
        if(!s.panel.coverSent || s.panel.coverSent.source!==coverBlob){
          status.textContent='Preparing shared cover…';
          const thumb=await library.thumbnail(source);
          s.panel.coverSent={source:coverBlob,...await drive.upload(thumb,'YUTOPIA-cover.jpg',status)};
        }
        if(!s.panel.coverSent.shared) await drive.share(s.panel.coverSent);
        entry.coverId=s.panel.coverSent.id;
        entry.cover={name:'Shared cover',remote:true};
      }
      for(const [i,{ep,data}] of (attachments.uploads||[]).entries()) {
        const progress={set textContent(msg){status.textContent='Episode '+(i+1)+' of '+attachments.uploads.length+' · '+msg}};
        progress.textContent='Starting upload…';
        ep.sent??=await drive.upload(ep.blob,ep.file.name,progress);
        if(!ep.sent.shared) await drive.share(ep.sent);
        data.driveId=ep.sent.id;
        delete data.file;
        delete attachments.writes['file:'+data.key];
      }
      if(!blob) return;
      const file=blob || await library.read(slot);
      if (!file) throw new Error('Please choose the file again.');
      if (s.panel.sent?.file!==file) {
        status.textContent='Starting Drive upload…';
        s.panel.sent={file,...await drive.upload(file,entry.file.name,status)};
      }
      if(!s.panel.sent.shared){
        status.textContent='Enabling viewer access…';
        await drive.share(s.panel.sent);
      }
      entry.driveId=s.panel.sent.id;
      delete entry.file;
      attachments.writes[slot]=null;
    }:null;
    persist(s,{picks,writes:attachments.writes,upload,draft:entry},()=>{
      s.panel=null;
      if (!item || !visible(s).some(x=>x.key===key)) {
        const uploads=s.section===3 && (entry.file || entry.driveId || entry.episodes?.length);
        reset(s);
        if (uploads) s.section=3;
      }
      s.feature=key;
      update(s,true,`[data-do="open"][data-id="${key}"]`);
    });
  }
  // Capture before navigation can replace the button. Keep feedback out of the layout.
  function buttonFeedback(event) {
    const button=event.target.closest('button:enabled,.wl-picker,.wl-drop,a');
    if(!button || !motionAllowed() || !button.animate || button.classList.contains('wl-hop')) return;
    if(event.target.matches('input[type=file]')) return;
    const rect=button.getBoundingClientRect();
    if(!rect.width) return;
    const action=button.dataset.do;
    const heart=action==='heart' && button.getAttribute('aria-pressed')!=='true';
    const festive=heart || ['surprise','mix-books','done','save'].includes(action);
    const x=event.detail?event.clientX:rect.left+rect.width/2;
    const y=event.detail?event.clientY:rect.top+rect.height/2;
    const fx=document.createElement('span');
    fx.className='wl-tap-fx';
    fx.setAttribute('aria-hidden','true');
    fx.style.left=x+'px';
    fx.style.top=y+'px';
    fx.style.color=getComputedStyle(button).getPropertyValue('--wl-tone');
    (document.fullscreenElement||document.body).append(fx);
    const ring=document.createElement('span');
    fx.append(ring);
    ring.animate([{scale:'.25',opacity:.8},{scale:'1.4',opacity:0}],
      {duration:430,easing:'ease-out',fill:'forwards'});
    const count=festive?9:4;
    for(let i=0;i<count;i++) {
      const dot=document.createElement('i');
      dot.textContent=heart && i%2===0?'♥':i%2?'✦':'•';
      const angle=(i/count)*Math.PI*2+.35;
      const radius=(festive?44:24)+i%3*6;
      fx.append(dot);
      dot.animate([
        {transform:'scale(.2)',opacity:0},
        {opacity:1,offset:.18},
        {transform:`translate(${Math.cos(angle)*radius}px,${Math.sin(angle)*radius-10}px) rotate(${i%2?45:-45}deg) scale(1.1)`,opacity:0}
      ],{duration:festive?610:430,easing:'cubic-bezier(.12,.58,.32,1)',fill:'forwards'});
    }
    setTimeout(()=>fx.remove(),680);
    button.animate([{scale:'.95'},{scale:'1.035',offset:.52},{scale:'1'}],
      {duration:320,easing:'ease-out'});
  }
  root.addEventListener('click',buttonFeedback,true);
  function wire(s) {
    s.el.addEventListener('error',event=>{
      const img=event.target;
      if(!img.classList?.contains('wl-thumb')) return;
      if(img.dataset.fallback){
        img.src=img.dataset.fallback;
        delete img.dataset.fallback;
      } else img.remove();
    },true);
    s.el.addEventListener('click',e=>{
      if (e.target.classList.contains('wl-shade')) s.el.querySelector('.wl-x').click();
      const button=e.target.closest('button[data-do]');
      if (button) handle(s,button);
    });
    s.el.addEventListener('change',e=>{
      if (e.target.dataset.choose==='design') {
        persist(s,{design:Number(e.target.value)},()=>{
          crossfade(s,()=>{
            renderAll();
            screens[selected].el.querySelector('[data-choose="design"]').focus({preventScroll:true});
          });
        });
      } else if (e.target.dataset.choose==='order') {
        s.bookOrder=null;
        s.order=Number(e.target.value); s.page=0;
        update(s,false,'[data-choose="order"]');
        glide(s,'order');
      }
    });
    s.el.addEventListener('input',e=>{
      if(e.target.name==='title') e.target.setCustomValidity('');
      if(e.target.name!=='query') return;
      s.query=e.target.value;
      s.page=0;
      const picks=visible(s);
      s.el.querySelector('.wl-results').innerHTML=collection(s,picks);
      if(s.i===1&&!admin) s.el.querySelector('.wl-film').outerHTML=hero(s,picks);
      const surprise=s.el.querySelector('[data-do=surprise]');
      if(surprise) surprise.disabled=!candidates(s).length;
      s.disposeCovers?.();
      if(fileReady) s.disposeCovers=library.covers(s.el);
    });
    s.el.addEventListener('keydown',e=>{
      if(e.target.name==='query'&&e.key==='Escape'){
        e.preventDefault();
        s.el.querySelector('[data-do=search]').click();
        return;
      }
      if(e.target.name==='profile' && !s.panel){
        if(e.key==='Enter'&&!e.isComposing) s.el.querySelector('[data-do=create-profile]').click();
        if(e.key==='Escape') s.el.querySelector('[data-do=welcome-add]').click();
        return;
      }
      if (!s.panel) return;
      if(e.key==='Enter'&&!e.isComposing&&e.target.name==='profile'){
        e.preventDefault();
        s.el.querySelector('[data-do=create-profile]').click();
        return;
      }
      if (e.key==='Enter' && !e.isComposing && e.target.name==='title') {
        e.preventDefault();
        savePick(s);
        return;
      }
      if (e.key==='Escape') s.el.querySelector('.wl-x').click();
      if (e.key==='Tab') {
        const controls=[...s.el.querySelectorAll('.wl-dialog :is(button:enabled,input:enabled,textarea:enabled,select:enabled,a[href],video[controls],iframe)')].filter(el=>!el.hidden);
        const first=controls[0], last=controls[controls.length-1];
        if (e.shiftKey && e.target===first) {e.preventDefault();last.focus();}
        if (!e.shiftKey && e.target===last) {e.preventDefault();first.focus();}
      }
    });
  }
  screens.forEach(wire);
  if(standalone&&!admin) welcome(screens[0]);
  else start();
  if (!standalone) {
    window.addEventListener('openai:set_globals',e=>{
      const state = e.detail?.globals?.widgetState?.privateContent;
      if (state?.version===version && JSON.stringify(state.picks)!==JSON.stringify(shelf)) {
        restore(state); renderAll();
      }
    });
    if (globalThis.Tweak) screens.forEach(s=>{
      function customize() {
        s.el.style.setProperty('--wl-corners',s.radius+'px');
        s.el.classList.toggle('wl-hide-notes',!s.showNotes);
      }
      const tweak=new Tweak({container:s.el,onChange:customize});
      tweak.addSlider(s,'radius',{label:'Cover corners',min:0,max:22,unit:'px'});
      if (s.i===2) tweak.addToggle(s,'showNotes',{label:'Handwritten notes'});
      customize();
    });
  }
})();
