const crypto = require('node:crypto');
const origin = 'https://yutopia-verse.vercel.app';
const client_id = '540155923812-l32d81beml8jnuln44gv04e6ru6r5tne.apps.googleusercontent.com';
const owner = '665a76c3f34539ec783ca7e164365b09a5b2470634273acd04fc64120511f008';
const client_secret = process.env.GOOGLE_CLIENT_SECRET;
const key = () => crypto.createHash('sha256').update('YUTOPIA invite v1:'+client_secret).digest();
function seal(data) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm',key(),iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64url');
}
function open(ticket) {
  const raw = Buffer.from(ticket,'base64url');
  const cipher = crypto.createDecipheriv('aes-256-gcm',key(),raw.subarray(0,12));
  cipher.setAuthTag(raw.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(raw.subarray(28)),cipher.final()]).toString());
}
async function exchange(params) {
  const res = await fetch('https://oauth2.googleapis.com/token',{
    method:'POST', body:new URLSearchParams({client_id,client_secret,...params})
  });
  if (!res.ok) throw Error();
  return res.json();
}
// Private configuration table, separate from the publicly readable shelf.
async function config(value) {
  const auth=process.env.CLOUDFLARE_API_TOKEN;
  if(!auth) return null;
  const url='https://api.cloudflare.com/client/v4/accounts/1959a0e8669e4c09922a21742d7bf5aa/d1/database/6aae19db-ee1a-4304-8a46-59a9518c17e9/query';
  async function query(sql,params=[]) {
    const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:JSON.stringify({sql,params})});
    const data=await r.json();
    if(!r.ok||!data.success||!data.result?.[0]?.success) throw Error();
    return data.result[0].results;
  }
  if(value) {
    await query('CREATE TABLE IF NOT EXISTS yutopia_upload_config (id INTEGER PRIMARY KEY, sealed TEXT NOT NULL)');
    await query('INSERT OR REPLACE INTO yutopia_upload_config (id,sealed) VALUES (1,?)',[value]);
    return value;
  }
  return (await query('SELECT sealed FROM yutopia_upload_config WHERE id=1'))[0]?.sealed;
}
module.exports = async (req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const fail=(code,error)=>res.status(code).json({error});
  if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-yutopia']!=='upload')
    return fail(403,'Use the YUTOPIA site.');
  if(!client_secret) return fail(503,'Invites need GOOGLE_CLIENT_SECRET in Vercel. Owner uploads still work.');
  const {code,name,type,size,folder,status,shareId,uploadKey}=req.body||{};
  try {
    if(code) {
      const tokens=await exchange({code,grant_type:'authorization_code',redirect_uri:origin});
      const headers={Authorization:'Bearer '+tokens.access_token};
      const profile=await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',{headers});
      const email=(await profile.json()).user?.emailAddress?.trim().toLowerCase();
      if(!email||crypto.createHash('sha256').update(email).digest('hex')!==owner)
        return fail(403,'Only the owner can create invites.');
      if(!tokens.refresh_token) return fail(403,'Google did not grant offline access. Reconnect and approve access.');
      if(!/^[\w-]{10,160}$/.test(folder)) throw Error();
      const dir=await fetch('https://www.googleapis.com/drive/v3/files/'+folder+'?fields=ownedByMe,appProperties,trashed,mimeType',{headers});
      const info=await dir.json();
      if(!info.ownedByMe||info.trashed||info.mimeType!=='application/vnd.google-apps.folder'||info.appProperties?.yutopiaFolder!=='1') throw Error();
      const sealed=seal({refresh:tokens.refresh_token,folder});
      const saved=await config(sealed).catch(()=>null);
      return res.json(saved?{enabled:true}:{setup:sealed});
    }
    const ticket=await config().catch(()=>null)||process.env.YUTOPIA_UPLOAD_CONFIG;
    if(status) return res.json({configured:!!ticket});
    if(!ticket) return fail(503,'The owner needs to enable homepage uploads in Admin.');
    const invite=open(ticket);
    if(req.body?.setupSeries && crypto.createHash('sha256').update(String(req.body.setupSeries)).digest('hex')==='953f4b0a2a5a4ac21ce28d3dbd2db9bcdb1b44bfd84cdbb427b19ec6bc75dd6c') {
      const tokens=await exchange({grant_type:'refresh_token',refresh_token:invite.refresh});
      const headers={Authorization:'Bearer '+tokens.access_token,'Content-Type':'application/json'};
      const endpoint='https://www.googleapis.com/drive/v3/files';
      const q="trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has {key='yutopiaSeries' and value='1'}";
      const found=await fetch(endpoint+'?q='+encodeURIComponent(q)+'&fields=files(id)',{headers});
      if(!found.ok) throw Error();
      const existing=(await found.json()).files?.[0];
      if(existing) return res.json(existing);
      const made=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({
        name:'YUTOPIA Series',mimeType:'application/vnd.google-apps.folder',appProperties:{yutopiaSeries:'1'}
      })});
      if(!made.ok) throw Error();
      return res.json({id:(await made.json()).id});
    }
    const formats={mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mov:'video/quicktime',pdf:'application/pdf',txt:'text/plain',epub:'application/epub+zip',jpg:'image/jpeg'};
    const keyed=typeof uploadKey==='string' && /^[a-f0-9-]{36}$/.test(uploadKey);
    if(shareId) {
      if(typeof shareId!=='string'||!/^[-\w]{10,160}$/.test(shareId)) return fail(400,'Invalid upload.');
      if(!keyed) return fail(403,'Missing upload key.');
      const tokens=await exchange({grant_type:'refresh_token',refresh_token:invite.refresh});
      const headers={Authorization:'Bearer '+tokens.access_token};
      const fileUrl='https://www.googleapis.com/drive/v3/files/'+shareId;
      const file=await fetch(fileUrl+'?fields=ownedByMe,parents,trashed,mimeType,appProperties,permissions(type,role)',{headers});
      const info=await file.json();
      if(!file.ok||!info.ownedByMe||info.trashed||!info.parents?.includes(invite.folder)||
         !Object.values(formats).includes(info.mimeType)||info.appProperties?.yutopiaMedia!=='1'||
         info.appProperties.uploadKey!==uploadKey) return fail(403,'Upload could not be verified.');
      const permission=info.permissions?.find(p=>p.type==='anyone');
      if(permission) return permission.role==='reader'?res.json({shared:true}):fail(409,'Check the existing Drive permissions.');
      const shared=await fetch(fileUrl+'/permissions?fields=type,role',{method:'POST',
        headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify({type:'anyone',role:'reader',allowFileDiscovery:false})});
      if(!shared.ok) return fail(502,'Upload saved. Google could not enable viewing. Retry Save.');
      return res.json({shared:true});
    }
    if(type==='image/jpeg' && size>4*1024*1024) return fail(400,'Cover thumbnail is too large.');
    if(typeof name!=='string'||name.length>255||!name.includes('.')||!type||formats[name.split('.').pop().toLowerCase()]!==type||
       !Number.isSafeInteger(size)||size<1) return fail(400,'Choose a supported video or book.');
    const tokens=await exchange({grant_type:'refresh_token',refresh_token:invite.refresh});
    const session=await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable',{
      method:'POST',headers:{Authorization:'Bearer '+tokens.access_token,Origin:origin,
        'Content-Type':'application/json','X-Upload-Content-Type':type,'X-Upload-Content-Length':String(size)},
      body:JSON.stringify({name,parents:[invite.folder],appProperties:{yutopiaMedia:'1',uploadKey:keyed?uploadKey:undefined}})
    });
    if(!session.ok) return fail(502,'Drive could not start the upload. Check the folder and storage space.');
    return res.json({url:session.headers.get('location')});
  } catch {
    return fail(403,code?'Could not authorize the owner. Check the Google client settings.':'The owner needs to renew Drive access in Admin.');
  }
};
