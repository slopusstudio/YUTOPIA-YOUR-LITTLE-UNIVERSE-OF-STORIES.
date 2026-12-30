// Share the site's origin without forwarding browser cookies to the Worker.
const endpoint='https://yutopia-api.sakshampanwar-dream.workers.dev/picks';
module.exports=async (req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const {id}=req.query;
  if(id!==undefined && (typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(id)))
    return res.status(400).end();
  if(!(id?['PATCH','DELETE']:['GET','POST']).includes(req.method))
    return res.status(405).end();
  if(req.method!=='GET' && req.headers.origin!=='https://yutopia-verse.vercel.app')
    return res.status(403).end();
  const options={method:req.method,signal:AbortSignal.timeout(15000)};
  if(['POST','PATCH'].includes(req.method)) {
    if(!req.body || typeof req.body!=='object'||Array.isArray(req.body)) return res.status(400).end();
    options.headers={'Content-Type':'application/json'};
    options.body=JSON.stringify(req.body);
  }
  try {
    const response=await fetch(endpoint+(id?'/'+id:''),options);
    if(response.status===204) return res.status(204).end();
    const body=await response.text();
    res.setHeader('Content-Type','application/json');
    res.status(response.status).end(body);
  } catch {
    res.status(502).json({error:'Could not reach the shared shelf.'});
  }
};
