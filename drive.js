const drive = (() => {
  const scope = 'https://www.googleapis.com/auth/drive.file';
  const client_id = '540155923812-l32d81beml8jnuln44gv04e6ru6r5tne.apps.googleusercontent.com';
  const api = 'https://www.googleapis.com/drive/v3/files';
  // Keep the owner's literal email out of the public bundle.
  const ownerDigest='665a76c3f34539ec783ca7e164365b09a5b2470634273acd04fc64120511f008';
  async function verifyOwner(accessToken) {
    const response=await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
      headers:{Authorization:'Bearer '+accessToken}
    });
    if (!response.ok) throw new Error();
    const email=(await response.json()).user?.emailAddress?.trim().toLowerCase();
    if (!email) throw new Error();
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(email));
    return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')===ownerDigest;
  }
  const valid = id => typeof id === 'string' && /^[A-Za-z0-9_-]{10,160}$/.test(id);
  let token, expires, folder;
  if(location.hash.startsWith('#upload=')) history.replaceState(null,'',location.pathname+location.search);
  const connected = () => !!token && Date.now() < expires;
  function disconnect() {
    token = folder = null;
    try { sessionStorage.removeItem('yutopia.invite'); } catch {}
  }
  function connect() {
    disconnect();
    return new Promise((resolve,reject) => {
      const fail = () => reject(new Error('Drive access was not granted. Allow popups and try connecting again.'));
      function login() {
        window.google.accounts.oauth2.initTokenClient({
          client_id, scope, include_granted_scopes:false, error_callback:fail,
          async callback(result) {
            if (!result.access_token || !result.scope?.split(' ').includes(scope)) return fail();
            try {
              if (!await verifyOwner(result.access_token)) {
                return reject(new Error('Only the YUTOPIA owner can connect Drive. Choose the owner account.'));
              }
            } catch {
              return reject(new Error('Could not verify your Drive account. Reconnect to try again.'));
            }
            token = result.access_token;
            expires = Date.now() + (Number(result.expires_in)-60)*1000;
            resolve();
          }
        }).requestAccessToken({prompt:'select_account'});
      }
      if (window.google?.accounts?.oauth2) return login();
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.onload = login;
      script.onerror = fail;
      document.head.append(script);
    });
  }
  async function request(url, method='GET', data, headers={}) {
    if (!connected()) throw new Error('Reconnect Google Drive to continue.');
    const response = await fetch(url, {
      method, headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...headers},
      body:JSON.stringify(data)
    });
    if (response.status===401) disconnect();
    if (!response.ok) throw new Error((await response.json().catch(()=>null))?.error?.message || 'Drive request failed. Check your connection and reconnect.');
    return response;
  }
  async function destination() {
    if (folder) return folder;
    const mimeType='application/vnd.google-apps.folder';
    const q="trashed=false and 'me' in owners and mimeType='"+mimeType+"' and appProperties has { key='yutopiaFolder' and value='1' }";
    const list=await (await request(api+'?q='+encodeURIComponent(q))).json();
    const dir=list.files[0] || await (await request(api,'POST',{
      name:'YUTOPIA Media',mimeType,appProperties:{yutopiaFolder:'1'}
    })).json();
    folder=dir.id;
    return folder;
  }
  async function inviteApi(data) {
    const res=await fetch('/api/invite',{method:'POST',headers:{'Content-Type':'application/json','X-Yutopia':'upload'},body:JSON.stringify(data)});
    const result=await res.json();
    if(!res.ok) throw new Error(result.error);
    return result;
  }
  async function invite() {
    if(!connected()) throw new Error('Reconnect as the Drive owner first.');
    const code=await new Promise((resolve,reject)=>{
      const fail=()=>reject(new Error('Google did not authorize uploads.'));
      window.google.accounts.oauth2.initCodeClient({
        client_id,scope,include_granted_scopes:false,ux_mode:'popup',select_account:true,
        callback:r=>r.code?resolve(r.code):fail(),error_callback:fail
      }).requestCode();
    });
    return inviteApi({code,folder:await destination()});
  }
  async function ownerSession(blob,name) {
    const parent=await destination();
    const session=await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable','POST',
      {name,parents:[parent],appProperties:{yutopiaMedia:'1'}},
      {'X-Upload-Content-Type':blob.type,'X-Upload-Content-Length':String(blob.size)});
    return session.headers.get('Location');
  }
  async function share(sent) {
    if(sent.uploadKey) await inviteApi({shareId:sent.id,uploadKey:sent.uploadKey});
    else await request(api+'/'+sent.id+'/permissions','POST',{type:'anyone',role:'reader',allowFileDiscovery:false});
    sent.shared=true;
  }
  async function upload(blob,name,status) {
    const uploadKey=connected()?null:crypto.randomUUID();
    const url=!uploadKey?await ownerSession(blob,name):(await inviteApi({name,type:blob.type,size:blob.size,uploadKey})).url;
    if (!url || new URL(url).origin!=='https://www.googleapis.com') throw new Error('Drive could not start the upload.');
    const id=await new Promise((resolve,reject)=>{
      const xhr=new XMLHttpRequest();
      xhr.open('PUT',url);
      xhr.responseType='json';
      xhr.upload.onprogress=e=>{status.textContent='Uploading to Drive… '+Math.floor(100*e.loaded/blob.size)+'%';};
      xhr.onerror=xhr.onabort=()=>reject(new Error('Upload interrupted. Check your connection and retry.'));
      xhr.onload=()=>{
        if (xhr.status>=200 && xhr.status<300 && valid(xhr.response?.id)) resolve(xhr.response.id);
        else reject(new Error(xhr.response?.error?.message || 'Drive upload failed. Check your available storage.'));
      };
      xhr.send(blob);
    });
    return {id,uploadKey};
  }
  // The existing shelf endpoint round-trips notes. Store only a private file reference.
  const marker=/(?:^|\n)\[YUTOPIA Drive:([A-Za-z0-9_-]{10,160})\]$/;
  const coverMarker=/(?:^|\n)\[YUTOPIA Cover:([A-Za-z0-9_-]{10,160})\]$/;
  const titleMarker=/ \[D:([A-Za-z0-9_-]{10,160})\]$/;
  function unpack(row,local) {
    const note=row.note||'';
    const match=note.match(marker);
    const short=row.title.match(titleMarker);
    const restored=note.length===320 && valid(local?.driveId) && local.note===note && local.title===row.title;
    const urlId=row.file_url?.match(/^https:\/\/drive\.google\.com\/file\/d\/([\w-]{10,160})(?:\/|$)/)?.[1];
    const body=note.replace(marker,'');
    const coverId=body.match(coverMarker)?.[1];
    return {title:row.title.replace(titleMarker,''),note:body.replace(coverMarker,''),coverId,
      cover:coverId?{name:'Shared cover',remote:true}:local?.cover?.remote?undefined:local?.cover,
      driveId:match?.[1]||short?.[1]||urlId||(restored?local.driveId:undefined)};
  }
  function pack(item) {
    const {title,note,driveId,coverId}=item;
    return {title,note:note+(valid(coverId)?'\n[YUTOPIA Cover:'+coverId+']':'')+
      (valid(driveId)?'\n[YUTOPIA Drive:'+driveId+']':'')};
  }
  return {connect,disconnect,connected,invite,upload,share,pack,unpack,valid};
})();
