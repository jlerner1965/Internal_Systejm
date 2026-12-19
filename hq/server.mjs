// Local-only adapter for checking the exact Worker handlers against SQLite.
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {handle} from './worker.mjs';

export function openDB(path){
 const sqlite=new DatabaseSync(path);
 sqlite.exec(readFileSync(new URL('./migrations/0001_hq.sql',import.meta.url),'utf8'));
 return {
  close:()=>sqlite.close(),
  prepare(sql){
   const stmt=sqlite.prepare(sql);
   function bound(args=[]){return {bind:(...xs)=>bound(xs),first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>({meta:stmt.run(...args)})}}
   return bound();
  }
 };
}
export const localOrigin='http://127.0.0.1:4179';
export const localAccess={access:{aud:'local-only',getIdentity:async()=>({email:'local@localhost.test'})}};
export const localEnv=db=>({HQ_DB:db,HQ_ORIGIN:localOrigin,HQ_ACCESS_AUD:'local-only',HQ_ALLOWED_EMAILS:'local@localhost.test'});
export function makeServer(db){
 return createServer(async(req,res)=>{
  if(req.headers.host!=='127.0.0.1:4179'){res.writeHead(403);return res.end('Local only');}
  try{
   const headers=new Headers();for(const [key,value] of Object.entries(req.headers)){if(value!=null)headers.set(key,Array.isArray(value)?value.join(','):value)}
   const init={method:req.method,headers};
   if(!['GET','HEAD'].includes(req.method)){let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>24000){res.writeHead(413);return res.end('Record too large');}chunks.push(chunk);}init.body=Buffer.concat(chunks);}
   const result=await handle(new Request(localOrigin+req.url,init),localEnv(db),localAccess);
   res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
  }catch{res.writeHead(500);res.end('Local server error');}
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 process.umask(0o077);
 const dir=join(homedir(),'.inside-the-towns-hq');mkdirSync(dir,{recursive:true,mode:0o700});
 makeServer(openDB(join(dir,'hq-v2.sqlite'))).listen(4179,'127.0.0.1',()=>console.log('HQ local preview: '+localOrigin));
}
