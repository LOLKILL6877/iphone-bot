// Replaces app.py: answers the page's /api/* calls on the phone itself.
(()=>{
const real=window.fetch.bind(window),PX="https://wfbot.lol123456789kill.workers.dev",V2=PX+"/v2",V1=PX+"/v1";
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}};
const write=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}};
const cfg={platform:"pc",crossplay:true,interval:60,statuses:["ingame"],webhook:"",watchlist:[],rivens:[],frames:[],arcanes:[],...read("cfg",{})};
let seen=read("seen",{}),alerts=read("alerts",[]),wake=()=>{};
const live={},cache={},status={last_cycle:null,errors:null};
const save=()=>write("cfg",cfg),sleep=ms=>new Promise(r=>setTimeout(r,ms)),uid=()=>Math.random().toString(16).slice(2,10);
const fail=(m,c=400)=>{throw Object.assign(new Error(m),{code:c})};
const WHO={ingame:["ingame"],online:["ingame","online"],any:["ingame","online","offline"]};

let queue=Promise.resolve(),last=0; // one request at a time, 0.4s apart
function get(path,params,base=V2){
  const job=queue.then(async()=>{
    for(let n=0;n<4;n++){
      await sleep(Math.max(0,last+400-Date.now()));last=Date.now();
      const q=params?"?"+new URLSearchParams(params):"";
      const r=await Promise.race([real(base+path+q,{headers:{Accept:"application/json",Language:"en",Platform:cfg.platform,Crossplay:String(cfg.crossplay)}}),
        new Promise((_,no)=>setTimeout(()=>no(new Error("warframe.market did not answer in time")),base===V1?10000:20000))]);
      if(r.status===429){await sleep(1000*(+r.headers.get("Retry-After")||5*(n+1)));continue}
      if(!r.ok)throw new Error("warframe.market returned "+r.status);
      return r.json();
    }
    throw new Error("Rate limited by warframe.market, will retry");
  });
  queue=job.catch(()=>{});return job;
}
const whisper=(s,n,p,k)=>`/w ${s} Hi! I want to buy: "${n}"${k==="riven"?" riven":""} for ${p} platinum. (warframe.market)`;

async function check(w,sts){
  const d=(await get(`/orders/item/${w.slug}/top`,w.rank!=null?{rank:w.rank}:null)).data||{};
  const rows=(d.sell||[]).map(o=>{const u=o.user||{};return{price:o.platinum,qty:o.quantity??1,id:o.id,visible:o.visible,
    seller:u.ingameName??u.ingame_name??u.slug??"?",status:u.status||""}})
    .filter(r=>r.price!=null&&r.visible!==false&&(!r.status||sts.includes(r.status))).sort((a,b)=>a.price-b.price);
  return{rows,cheapest:rows[0]||null,deals:rows.filter(r=>r.price<=w.max_price&&r.qty>=(w.min_qty??1))};
}
let rivenDown=0;
async function rivenRows(r,sts){
  if(Date.now()<rivenDown&&r.watching)throw new Error("Riven search is paused for a few minutes after failing");
  try{return await rivenRowsRaw(r,sts)}catch(e){if(r.watching)rivenDown=Date.now()+600000;throw e}
}
async function rivenRowsRaw(r,sts){
  const p={type:"riven",weapon_url_name:r.slug,sort_by:"price_asc",polarity:"any"};
  if(r.stats.length)p.positive_stats=r.stats.join(",");
  if(r.neg!=="any")p.negative_stats=r.neg;
  if(r.direct)p.buyout_policy="direct";
  const a=(await get("/auctions/search",p,V1)).payload?.auctions||[];
  return a.map(x=>{const o=x.owner||{},it=x.item||{};
    const attrs=(it.attributes||[]).map(t=>(t.positive?"+":"-")+String(t.url_name||"").replace(/_/g," ").replace(/\b\w/g,c=>c.toUpperCase())+" "+t.value).join(", ");
    return{price:x.buyout_price||x.starting_price,qty:1,id:x.id,seller:o.ingame_name||"?",status:o.status||"",closed:x.closed||x.visible===false,
      title:`${r.name} ${it.name||""}`.trim(),detail:`${attrs} · ${it.re_rolls||0} rolls · MR${it.mastery_level??"?"}`}})
    .filter(x=>x.price!=null&&!x.closed&&(!x.status||sts.includes(x.status))).sort((a,b)=>a.price-b.price);
}

const byName=(a,b)=>a.name.localeCompare(b.name);
async function list(kind){
  if(cache[kind])return cache[kind];
  if(kind==="frames"){
    const items=await list("items"),tagged=items.some(i=>i.tags.length);
    const weapons=tagged?[]:(await list("weapons")).map(w=>w.name.toLowerCase());
    return cache[kind]=items.filter(i=>i.name.endsWith(" Set")&&(tagged?i.tags.includes("warframe"):i.name.endsWith(" Prime Set")&&!weapons.includes(i.name.slice(0,-4).toLowerCase())))
      .map(i=>{const n=i.name.slice(0,-4);return{name:n,slug:n.toLowerCase().replace(/ /g,"_")}}).sort(byName);
  }
  if(kind==="arcanes"){
    const items=await list("items");let f=items.filter(i=>i.tags.includes("arcane_enhancement"));if(!f.length)f=items.filter(i=>i.tags.some(t=>t.includes("arcane")&&t!=="arcane_helmet"));
    if(!f.length)f=items.filter(i=>i.name.startsWith("Arcane "));
    return cache[kind]=f.sort(byName);
  }
  const path={items:"/items",weapons:"/riven/weapons",stats:"/riven/attributes"}[kind];
  return cache[kind]=((await get(path)).data||[]).map(i=>({slug:i.slug||"",tags:i.tags||[],max_rank:i.maxRank,name:i.i18n?.en?.name||i.slug}));
}
const norm=t=>t.toLowerCase().replace(/[^a-z0-9 ]/g,"");
const pairs=s=>Array.from({length:Math.max(s.length-1,0)},(_,i)=>s.slice(i,i+2));
const sim=(a,b)=>{const x=pairs(a),y=pairs(b);let h=0;const n=x.length+y.length;for(const p of x){const i=y.indexOf(p);if(i>=0){h++;y.splice(i,1)}}return n?2*h/n:0};
function find(l,q){
  q=norm(q);if(!q)return{items:[],fuzzy:false};
  const ex=l.filter(i=>norm(i.name).includes(q));
  if(ex.length)return{items:ex.sort((a,b)=>norm(b.name).startsWith(q)-norm(a.name).startsWith(q)||byName(a,b)).slice(0,8),fuzzy:false};
  return{items:l.map(i=>[Math.max(...[norm(i.name),...norm(i.name).split(" ")].map(w=>sim(q,w))),i]).filter(s=>s[0]>=.45).sort((a,b)=>b[0]-a[0]).slice(0,6).map(s=>s[1]),fuzzy:true};
}
const parts=async name=>(await list("items")).filter(i=>i.name.startsWith(name+" "));

async function discord(text){
  if(!cfg.webhook)return"No Discord link saved yet.";
  try{const r=await real(cfg.webhook,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({content:text.slice(0,1900)})});
    return r.ok?null:"Discord rejected the message: "+r.status}catch(e){return"Discord failed: "+e.message}
}
const notes=()=>window.Capacitor?.Plugins?.LocalNotifications;
async function notify(title,body){
  try{
    if(notes())return await notes().schedule({notifications:[{id:Math.floor(Math.random()*2e9),title,body}]});
    if(window.Notification&&Notification.permission==="granted"){
      const reg=await navigator.serviceWorker?.getRegistration();
      reg?await reg.showNotification(title,{body,icon:"icon-192.png"}):new Notification(title,{body});
    }
  }catch{}
}

async function watcher(){
  for(;;){
    const errors=[],now=Date.now()/1000,sts=cfg.statuses;
    const tasks=[
      ...cfg.watchlist.map(w=>[w.slug+(w.rank!=null?"#"+w.rank:""),w.name+(w.rank!=null?` (rank ${w.rank})`:""),()=>check(w,sts)]),
      ...cfg.rivens.map(r=>["riven:"+r.id,r.name,async()=>{const rows=await rivenRows({...r,watching:true},sts);return{cheapest:rows[0]||null,deals:rows.filter(x=>x.price<=r.max_price)}},"riven"]),
      ...cfg.frames.map(f=>["frame:"+f.id,f.part_name,()=>check({slug:f.part_slug,max_price:f.max_price},sts)]),
      ...cfg.arcanes.map(x=>["arcane:"+x.id,`${x.name} (rank ${x.rank})`,()=>check(x,sts)])];
    for(const[key,name,fn,kind=""]of tasks){
      try{
        const{cheapest,deals}=await fn();live[key]={cheapest,deals,checked:now};
        for(const d of deals){
          const k=`${key}:${d.id}:${d.price}`;if(seen[k])continue;seen[k]=now;
          const title=d.title||name,msg=whisper(d.seller,title,d.price,kind);
          alerts.unshift({time:now,name:title,price:d.price,qty:d.qty,kind,seller:d.seller,whisper:msg,detail:d.detail||""});
          notify(`${title}: ${d.price}p`,"from "+d.seller);
          if(cfg.webhook){const err=await discord(`**${title}** for **${d.price}p** from ${d.seller}\n${d.detail||""}\n\`${msg}\``);if(err)errors.push(err)}
        }
      }catch(e){errors.push(`${name}: ${e.message}`)}
    }
    alerts=alerts.slice(0,30);
    seen=Object.fromEntries(Object.entries(seen).filter(([,t])=>now-t<86400));
    write("seen",seen);write("alerts",alerts);
    Object.assign(status,{last_cycle:Date.now()/1000,errors:errors.join("; ")||null});
    await new Promise(r=>{wake=r;setTimeout(r,1000*Math.max(cfg.interval,15))});
  }
}

const price=v=>{const p=parseInt(v,10);if(!(p>0))fail("Enter a price above 0.");return p};
const added=()=>{save();wake();return{ok:true}};
async function route(method,path,q,b){
  const[,a,c,id]=path.split("/"); // ["", "api", ...] after trimming
  const seg=path.split("/").slice(2),[res,arg]=seg;
  if(res==="state")return{settings:{platform:cfg.platform,interval:cfg.interval,statuses:cfg.statuses},has_webhook:!!cfg.webhook,
    watchlist:cfg.watchlist,rivens:cfg.rivens,frames:cfg.frames,arcanes:cfg.arcanes,live,alerts,status,now:Date.now()/1000};
  if(res==="stats")return{items:[...await list("stats")].sort(byName)};
  if(res==="search"){const l=await list(arg);return q.get("all")?{items:[...l].sort(byName),fuzzy:false}:find(l,q.get("q")||"")}
  if(method==="DELETE"){
    const L={watch:"watchlist",riven:"rivens",frame:"frames",arcane:"arcanes"}[res],rk=q.get("rank");
    const key=res==="watch"?decodeURIComponent(arg)+(rk?"#"+rk:""):arg;
    cfg[L]=cfg[L].filter(x=>(res==="watch"?x.slug+(x.rank!=null?"#"+x.rank:""):x.id)!==key);
    delete live[res==="watch"?key:res+":"+key];save();return{ok:true};
  }
  if(res==="settings"){
    if(b.webhook!=null&&b.webhook!=="__keep__")cfg.webhook=b.webhook.trim();
    if(["pc","ps4","xbox","switch"].includes(b.platform)){if(b.platform!==cfg.platform)for(const k in cache)delete cache[k];cfg.platform=b.platform}
    if(b.statuses)cfg.statuses=b.statuses;
    cfg.interval=Math.max(parseInt(b.interval,10)||cfg.interval,15);return added();
  }
  if(res==="test"){const err=await discord("Test message from your Warframe Market watcher. It works!");if(err)fail(err);return{ok:true}}
  const sts=WHO[b.who]||WHO.online,riven=()=>({slug:b.slug||fail("Pick a weapon first."),name:b.name||b.slug,stats:(b.stats||[]).slice(0,3),neg:b.neg||"any",direct:!!b.direct});
  if(res==="riven"&&arg==="search"){
    const rows=await rivenRows(riven(),sts);if(b.sort==="desc")rows.reverse();
    return{results:rows.slice(0,40).map(x=>({...x,whisper:whisper(x.seller,x.title,x.price,"riven")})),total:rows.length};
  }
  if(res==="riven"){cfg.rivens.push({id:uid(),...riven(),direct:b.direct??true,max_price:price(b.max_price)});return added()}
  if(res==="watch"){
    const w={slug:b.slug||fail("Pick an item."),name:b.name||b.slug,max_price:price(b.max_price)};
    if(String(b.rank??"").trim()!=="")w.rank=parseInt(b.rank,10);
    cfg.watchlist=cfg.watchlist.filter(x=>!(x.slug===w.slug&&x.rank===w.rank)).concat(w);return added();
  }
  if(res==="arcane"&&arg==="search"){
    const top=(await list("arcanes")).find(x=>x.slug===b.slug)?.max_rank??5,results=[],missing=[];
    const ranks=(b.rank??"all")==="all"?Array.from({length:top+1},(_,i)=>i):[parseInt(b.rank,10)];
    for(const rank of ranks){const x=(await check({slug:b.slug,max_price:1e9,rank},sts)).rows[0];
      x?results.push({rank,price:x.price,seller:x.seller,status:x.status,whisper:whisper(x.seller,`${b.name} (rank ${rank})`,x.price)}):missing.push(rank)}
    results.sort((m,n)=>b.sort==="asc"?m.price-n.price:b.sort==="desc"?n.price-m.price:m.rank-n.rank);
    return{results,missing};
  }
  if(res==="arcane"){
    const rank=parseInt(b.rank,10);if(!(rank>=0&&rank<=5)||!b.slug)fail("Pick an arcane and a rank from 0 to 5.");
    const x={id:uid(),slug:b.slug,name:b.name||b.slug,rank,max_price:price(b.max_price)};
    cfg.arcanes=cfg.arcanes.filter(y=>!(y.slug===x.slug&&y.rank===rank)).concat(x);return added();
  }
  if(res==="frame"&&arg==="search"){
    let p=await parts(b.name);const isSet=i=>i.name.endsWith(" Set");
    if(b.show==="set")p=p.filter(isSet);if(b.show==="parts")p=p.filter(i=>!isSet(i));
    if(!p.length)fail("Couldn't find that warframe's items.",404);
    const results=[],missing=[];
    for(const it of p){const x=(await check({slug:it.slug,max_price:1e9},sts)).rows[0];
      x?results.push({name:it.name,slug:it.slug,price:x.price,seller:x.seller,status:x.status,whisper:whisper(x.seller,it.name,x.price)}):missing.push(it.name)}
    results.sort((m,n)=>b.sort==="desc"?n.price-m.price:m.price-n.price);
    const only=results.filter(r=>!isSet(r));
    return{results,missing,parts_total:only.length&&!missing.some(m=>!m.endsWith(" Set"))?only.reduce((s,r)=>s+r.price,0):null,set_price:results.find(isSet)?.price??null};
  }
  if(res==="frame"){
    const max_price=price(b.max_price),part=String(b.part||"Set").toLowerCase();
    const it=(await parts(b.name)).filter(i=>i.name.slice(b.name.length+1).toLowerCase().includes(part)).sort((m,n)=>m.name.length-n.name.length)[0];
    if(!it)fail("Couldn't find that part.",404);
    cfg.frames.push({id:uid(),name:b.name,part_slug:it.slug,part_name:it.name,max_price});return added();
  }
  fail("Unknown request",404);
}
window.fetch=async(url,opt={})=>{
  if(typeof url!=="string"||!url.startsWith("/api/"))return real(url,opt);
  const u=new URL(url,"http://local");let out,code=200;
  try{out=await route(opt.method||"GET",u.pathname,u.searchParams,opt.body?JSON.parse(opt.body):{})}
  catch(e){out={error:e.message};code=e.code||502}
  return new Response(JSON.stringify(out),{status:code});
};
const awake=()=>navigator.wakeLock?.request("screen").catch(()=>{});
document.addEventListener("visibilitychange",()=>{if(!document.hidden){awake();wake()}});
awake();watcher();
if(notes())notes().requestPermissions();
else if(window.Notification&&Notification.permission==="default") // iOS only allows this from a tap
  addEventListener("pointerdown",()=>Notification.requestPermission(),{once:true});
})();
