import test from 'node:test';
import assert from 'node:assert/strict';
import {handle,validate} from './worker.mjs';
import {openDB,localEnv,localAccess,localOrigin} from './server.mjs';
import {page} from './ui.mjs';
import vm from 'node:vm';
const site={kind:'site',title:'Verify sponsor page',status:'open',priority:'high',town:'Longmont',source:'https://insidethetowns.com/advertise/'};
const sponsor={kind:'sponsor',title:'Example business',status:'active',priority:'normal',town:'Longmont',monthly_cents:25000,renewal:'2027-01-01'};
const setup=()=>{const db=openDB(':memory:'),env=localEnv(db);const call=(path,method='GET',body,ctx=localAccess,origin=localOrigin,host=localOrigin)=>handle(new Request(host+path,{method,headers:{origin,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env,ctx);return{db,env,call}};
test('private endpoints deny unauthenticated or wrong-identity requests',async()=>{const {db,call}=setup();try{
 for(const path of ['/','/app.js','/app.css','/api/items','/api/export','/api/site-check'])assert.equal((await call(path,'GET',null,{})).status,403);
 assert.equal((await call('/api/items','GET',null,{access:{aud:'wrong',getIdentity:async()=>({email:'local@localhost.test'})}})).status,403);
 assert.equal((await call('/api/items','GET',null,{access:{aud:'local-only',getIdentity:async()=>({email:'wrong@localhost.test'})}})).status,403);
 assert.equal((await call('/','GET',null,localAccess,localOrigin,'https://wrong.example')).status,403);
 assert.equal((await call('/')).status,200);assert.equal((await call('/app.js')).status,200);
 }finally{db.close()}});
test('site improvement create, update, history, export and stale-edit conflict',async()=>{const {db,call}=setup();try{
 let r=await call('/api/items','POST',site);assert.equal(r.status,201);const item=await r.json();
 assert.equal(item.revision,1);
 r=await call('/api/items/'+item.id,'PUT',{...site,status:'done',revision:1});assert.equal(r.status,200);assert.equal((await r.json()).revision,2);
 assert.equal((await call('/api/items/'+item.id,'PUT',{...site,status:'open',revision:1})).status,409);
 assert.equal((await call('/api/items/'+item.id,'PUT',{...sponsor,revision:2})).status,400);
 const d=await (await call('/api/export')).json();assert.equal(d.items.length,1);assert.equal(d.items[0].status,'done');assert.equal(d.history.length,2);assert.equal(d.history[1].previous_status,'open');
 }finally{db.close()}});
test('one active sponsor per normalized town, archive frees the slot',async()=>{const {db,call}=setup();try{
 const a=await call('/api/items','POST',sponsor);assert.equal(a.status,201);const item=await a.json();
 assert.equal((await call('/api/items','POST',{...sponsor,title:'Another',town:' long-mont '})).status,409);
 assert.equal((await call('/api/items','POST',{...sponsor,status:'prospect',title:'Another'})).status,201);
 assert.equal((await call('/api/items/'+item.id,'PUT',{...sponsor,status:'archived',revision:1})).status,200);
 assert.equal((await call('/api/items','POST',{...sponsor,title:'Replacement'})).status,201);
 }finally{db.close()}});
test('validates active sponsor terms, dates, emails, URLs and cross-origin writes',async()=>{const {db,call}=setup();try{
 for(const input of [{...sponsor,town:''},{...sponsor,renewal:''},{...sponsor,renewal:'2027-02-30'},{...sponsor,monthly_cents:-1},{...sponsor,email:'bad'},{...site,source:'javascript:alert(1)'},{...site,kind:'artifact'}]) assert.throws(()=>validate(input));
 assert.equal((await call('/api/items','POST',site,localAccess,'https://untrusted.example')).status,403);
 assert.equal((await call('/api/items','POST',{...site,source:'javascript:alert(1)'})).status,400);
 assert.equal((await (await call('/api/items')).json()).items.length,0);
 }finally{db.close()}});
test('client script parses and uses external scripts for strict CSP',()=>{new vm.Script(page.js);assert.match(page.html,/src="\/app.js"/);assert.doesNotMatch(page.html,/<script>/);assert.match(page.html,/href="\/app.css"/)});
