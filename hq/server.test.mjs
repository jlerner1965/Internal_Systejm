import test from 'node:test';
import assert from 'node:assert/strict';
import {openDB,save,list,makeServer} from './server.mjs';
test('creates isolated records, rejects invalid input, edits without duplication',()=>{
  const db=openDB(':memory:');
  assert.equal(list(db).length,0);
  assert.throws(()=>save(db,{kind:'unknown',title:'Test'}));
  assert.throws(()=>save(db,{kind:'artifact',title:' '}));
  const a=save(db,{kind:'artifact',title:'Municipal rate study',towns:'Longmont',reference:'https://example.org'});
  assert.equal(list(db)[0].title,a.title);
  save(db,{kind:'artifact',title:'Revised study',towns:'Longmont'},a.id);
  assert.equal(list(db).length,1);
  assert.equal(list(db)[0].title,'Revised study');
  assert.throws(()=>save(db,{kind:'sponsor',title:'Example'},99));
  db.close();
});
test('blocks cross-origin changes; accepts local requests',async()=>{
  const db=openDB(':memory:');
  const server=makeServer(db,'http://127.0.0.1:4179');
  await new Promise(resolve=>server.listen(4179,'127.0.0.1',resolve));
  const address='http://127.0.0.1:4179';
  try{
    const request=async(origin)=>fetch(address+'/api/records',{method:'POST',headers:{host:'127.0.0.1:4179',origin,'content-type':'application/json'},body:JSON.stringify({kind:'decision',title:'Keep design stable'})});
    assert.equal((await request('https://untrusted.example')).status,403);
    assert.equal((await request('http://127.0.0.1:4179')).status,201);
    assert.equal(list(db).length,1);
  }finally{await new Promise(resolve=>server.close(resolve));db.close();}
});
