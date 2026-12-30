// Read only public shelf PDFs. Never send owner credentials or accept arbitrary URLs.
const chunk=1024*1024;
module.exports=async (req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  const {id,offset='0'}=req.query;
  if(req.method!=='GET'||typeof id!=='string'||!/^[\w-]{10,160}$/.test(id)||
    typeof offset!=='string'||!/^\d{1,10}$/.test(offset)||Number(offset)%chunk) return res.status(400).end();
  try {
    const response=await fetch('https://yutopia-api.sakshampanwar-dream.workers.dev/picks',
      {signal:AbortSignal.timeout(9000)});
    if(!response.ok) return res.status(502).end();
    const rows=await response.json();
    if(!rows.some(x=>x.kind==='Book' && (x.note?.endsWith('[YUTOPIA Drive:'+id+']') ||
      x.title?.endsWith(' [D:'+id+']') ||
      x.file_url?.startsWith('https://drive.google.com/file/d/'+id+'/')))) return res.status(404).end();
    const start=Number(offset);
    const file=await fetch('https://drive.usercontent.google.com/download?export=download&confirm=t&id='+id,
      {headers:{Range:'bytes='+start+'-'+(start+chunk-1)},signal:AbortSignal.timeout(18000)});
    const range=file.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
    const size=Number(range?.[3]);
    if(file.status!==206||!range||Number(range[1])!==start||
      Number(range[2])!==Math.min(size,start+chunk)-1||
      !/^application\/(pdf|octet-stream)\b/i.test(file.headers.get('content-type')||'')) {
      await file.body?.cancel();
      return res.status(404).end();
    }
    const bytes=Buffer.from(await file.arrayBuffer());
    if(bytes.length!==Math.min(size-start,chunk)||(!start&&bytes.toString('ascii',0,5)!=='%PDF-'))
      return res.status(422).end();
    res.setHeader('Content-Type','application/octet-stream');
    res.setHeader('X-PDF-Size',String(size));
    res.status(200).end(bytes);
  } catch {res.status(502).end()}
};
