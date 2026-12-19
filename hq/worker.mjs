import {page} from './ui.mjs';

const fields=['kind','title','town','town_key','status','priority','contact','email','monthly_cents','followup','renewal','next_action','source','notes'];
const statuses={site:['open','in-progress','done','archived'],sponsor:['prospect','contacted','discussion','proposal','active','declined','archived']};
const priorities=['high','normal','low'];
const security={
 'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow',
 'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
 'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
};
const response=(body,status,type)=>new Response(body,{status,headers:{...security,'Content-Type':type}});
const json=(body,status=200)=>response(JSON.stringify(body),status,'application/json; charset=utf-8');
class BadInput extends Error {}
function date(value){
 if(!value)return '';
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw new BadInput('Enter a valid date.');
 return value;
}
export function validate(v){
 if(!v||typeof v!=='object'||!Object.hasOwn(statuses,v.kind))throw new BadInput('Invalid record type.');
 const out={};
 for(const k of ['kind','title','town','status','priority','contact','email','followup','renewal','next_action','source','notes']){
  const x=v[k]??'';if(typeof x!=='string'||x.length>(k==='notes'?8000:1000))throw new BadInput('Invalid '+k);out[k]=x.trim();
 }
 if(!out.title)throw new BadInput('Enter a title or business name.');
 if(!statuses[out.kind].includes(out.status))throw new BadInput('Invalid status.');
 if(!priorities.includes(out.priority))throw new BadInput('Invalid priority.');
 out.town_key=out.town.toLowerCase().normalize('NFKC').replace(/[^a-z0-9]/g,'');
 out.monthly_cents=v.monthly_cents??0;
 if(!Number.isSafeInteger(out.monthly_cents)||out.monthly_cents<0||out.monthly_cents>100000000)throw new BadInput('Enter a valid monthly amount.');
 out.followup=date(out.followup);out.renewal=date(out.renewal);
 if(out.source){let u;try{u=new URL(out.source)}catch{}if(!u||!['https:','http:'].includes(u.protocol)||u.username||u.password)throw new BadInput('Use a valid HTTP or HTTPS source link.');}
 if(out.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email))throw new BadInput('Enter a valid email.');
 if(out.kind==='site'){out.contact='';out.email='';out.monthly_cents=0;out.followup='';out.renewal='';}
 if(out.kind==='sponsor'&&out.status==='active'&&(!out.town_key||!out.renewal))throw new BadInput('An active town sponsor needs a town and renewal date.');
 return out;
}
async function identity(req,env,ctx){
 // Workers without Static Assets are invoked directly by Access. Never trust a caller-supplied identity header.
 if(!env.HQ_ORIGIN||!env.HQ_ACCESS_AUD||!env.HQ_ALLOWED_EMAILS||!ctx?.access||ctx.access.aud!==env.HQ_ACCESS_AUD)return null;
 if(new URL(req.url).origin!==env.HQ_ORIGIN)return null;
 const email=(await ctx.access.getIdentity())?.email?.toLowerCase();
 return typeof email==='string'&&env.HQ_ALLOWED_EMAILS.split(',').map(x=>x.trim().toLowerCase()).includes(email)?email:null;
}
const sqlColumns=fields.join(',');
const values=fields.map(()=>'?').join(',');
const select='SELECT * FROM hq_items';
async function getAll(db){return (await db.prepare(select+' ORDER BY updated_at DESC,id').all()).results;}
async function readBody(req){
 const reader=req.body?.getReader();if(!reader)throw new BadInput('Missing body.');
 const decoder=new TextDecoder();let bytes=0,body='';
 try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>24000){await reader.cancel();throw new BadInput('Record too large.');}body+=decoder.decode(value,{stream:true});}return JSON.parse(body+decoder.decode());}catch(e){if(e instanceof BadInput)throw e;throw new BadInput('Invalid JSON.');}
}
export async function handle(req,env,ctx){
 let email;try{email=await identity(req,env,ctx)}catch{return json({error:'Access unavailable.'},403)}
 if(!email)return json({error:'Private HQ: authenticated access required.'},403);
 const url=new URL(req.url), path=url.pathname;
 try{
  if(req.method==='GET'&&path==='/')return response(page.html,200,'text/html; charset=utf-8');
  if(req.method==='GET'&&path==='/app.js')return response(page.js,200,'text/javascript; charset=utf-8');
  if(req.method==='GET'&&path==='/app.css')return response(page.css,200,'text/css; charset=utf-8');
  if(req.method==='GET'&&path==='/api/site-check'){
   const pages=await Promise.all([['Homepage','https://insidethetowns.com/'],['Sponsorship page','https://insidethetowns.com/advertise/'],['Sitemap','https://insidethetowns.com/sitemap.xml']].map(async([label,link])=>{
    try{const r=await fetch(link,{method:'HEAD',redirect:'follow',signal:AbortSignal.timeout(7000)});return{label,status:r.status,ok:r.ok};}catch{return{label,status:null,ok:false};}
   }));
   return json({checked_at:new Date().toISOString(),pages});
  }
  if(req.method==='GET'&&path==='/api/items')return json({items:await getAll(env.HQ_DB),history:(await env.HQ_DB.prepare('SELECT * FROM hq_history ORDER BY event_id DESC LIMIT 30').all()).results});
  if(req.method==='GET'&&path==='/api/export')return json({exported_at:new Date().toISOString(),items:await getAll(env.HQ_DB),history:(await env.HQ_DB.prepare('SELECT * FROM hq_history ORDER BY event_id').all()).results});
  const match=path.match(/^\/api\/items(?:\/([0-9a-f-]{36}))?$/);
  if(match&&((req.method==='POST'&&!match[1])||(req.method==='PUT'&&match[1]))){
   if(req.headers.get('origin')!==env.HQ_ORIGIN||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))return json({error:'Same-origin JSON required.'},403);
   const body=await readBody(req),data=validate(body),time=new Date().toISOString(),id=match[1]||crypto.randomUUID();
   const args=fields.map(k=>data[k]);
   if(match[1]){
    if(!Number.isSafeInteger(body.revision)||body.revision<1)throw new BadInput('Reload and try again.');
    const old=await env.HQ_DB.prepare(select+' WHERE id=?').bind(id).first();
    if(!old)return json({error:'Record not found.'},404);
    if(old.kind!==data.kind)throw new BadInput('Record type cannot change.');
    const r=await env.HQ_DB.prepare('UPDATE hq_items SET '+fields.map(k=>k+'=?').join(',')+', actor=?,updated_at=?,revision=revision+1 WHERE id=? AND revision=?').bind(...args,email,time,id,body.revision).run();
    if(!r.meta.changes)return json({error:'Another update was saved. Reload before editing.'},409);
   }else{
    await env.HQ_DB.prepare('INSERT INTO hq_items(id,'+sqlColumns+',actor,created_at,updated_at) VALUES (?,'+values+',?,?,?)').bind(id,...args,email,time,time).run();
   }
   return json(await env.HQ_DB.prepare(select+' WHERE id=?').bind(id).first(),match[1]?200:201);
  }
  return json({error:'Not found.'},404);
 }catch(e){
  if(e instanceof BadInput)return json({error:e.message},400);
  if(/UNIQUE constraint failed: hq_items.town_key/i.test(String(e)))return json({error:'There is already an active sponsor for that town. Review the active relationship first.'},409);
  return json({error:'HQ could not finish the request. Try again or check the database setup.'},500);
 }
}
export default {fetch:handle};
