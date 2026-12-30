// Read the signed-out folder listing only. No owner token, file downloads or permission changes.
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const {id}=req.query;
  if(req.method!=='GET'||typeof id!=='string'||!/^[-\w]{10,160}$/.test(id)) return res.status(400).end();
  try {
    const response=await fetch('https://drive.google.com/embeddedfolderview?id='+id,
      {signal:AbortSignal.timeout(14000),redirect:'error'});
    if(!response.ok) throw Error();
    const html=await response.text();
    const videos=[];
    for(const link of html.matchAll(/<a\b[^>]*href="https:\/\/drive\.google\.com\/file\/d\/([\w-]+)\/view[^"]*"[^>]*>([\s\S]*?)<\/a>/g)) {
      const title=link[2].match(/class="[^"]*entry-title[^"]*"[^>]*>([^<]+)/)?.[1];
      if(!title||!(/\.(mp4|m4v|mov|webm|mkv|avi)$/i.test(title))) continue;
      const name=title.replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n)).replaceAll('&quot;','"')
        .replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
      videos.push({name,id:link[1]});
    }
    return res.json(videos);
  } catch {return res.status(422).json({error:'Could not open this folder. Check its viewer access.'})}
};
