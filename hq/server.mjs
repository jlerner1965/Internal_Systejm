import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';

const kinds = new Set(['artifact','decision','sponsor']);
export function openDB(path) {
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE IF NOT EXISTS records (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, towns TEXT NOT NULL DEFAULT \'\', status TEXT NOT NULL DEFAULT \'\', reference TEXT NOT NULL DEFAULT \'\', notes TEXT NOT NULL DEFAULT \'\', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)');
  return db;
}
function validate(value) {
  if (!value || typeof value !== 'object' || !kinds.has(value.kind)) throw Error('Choose a record type.');
  const result = {};
  for (const key of ['kind','title','towns','status','reference','notes']) {
    const text = value[key] ?? '';
    if (typeof text !== 'string' || text.length > (key === 'notes' ? 12000 : 1000)) throw Error('Invalid '+key);
    result[key] = text.trim();
  }
  if (!result.title) throw Error('Title is required.');
  return result;
}
export function save(db, value, id) {
  const r = validate(value), time = new Date().toISOString();
  if (id != null) {
    const changed = db.prepare('UPDATE records SET kind=?, title=?, towns=?, status=?, reference=?, notes=?, updated_at=? WHERE id=?').run(r.kind,r.title,r.towns,r.status,r.reference,r.notes,time,id);
    if (!changed.changes) throw Error('Record not found.');
    return db.prepare('SELECT * FROM records WHERE id=?').get(id);
  }
  const {lastInsertRowid}=db.prepare('INSERT INTO records (kind,title,towns,status,reference,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(r.kind,r.title,r.towns,r.status,r.reference,r.notes,time,time);
  return db.prepare('SELECT * FROM records WHERE id=?').get(lastInsertRowid);
}
export function list(db) {
  return db.prepare('SELECT * FROM records ORDER BY updated_at DESC,id DESC').all();
}
const html=()=>readFileSync(fileURLToPath(new URL('./index.html',import.meta.url)));
export function makeServer(db,origin='http://127.0.0.1:4179') {
  return createServer(async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
    try {
      if (req.headers.host !== new URL(origin).host) return json(403,{error:'Local access only.'});
      if (req.method==='GET' && req.url==='/') {res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(html());}
      if (req.method==='GET' && req.url==='/api/records') return json(200,list(db));
      const match=req.url.match(/^\/api\/records(?:\/(\d+))?$/);
      if (match && (req.method==='POST'||req.method==='PUT')) {
        if(req.headers.origin!==origin || !String(req.headers['content-type']).startsWith('application/json')) return json(403,{error:'Same-origin JSON required.'});
        if ((req.method==='PUT')!==Boolean(match[1])) return json(405,{error:'Invalid method.'});
        let body='',bytes=0; for await(const chunk of req){bytes+=chunk.length;if(bytes>30000)return json(413,{error:'Record too large.'});body+=chunk.toString();}
        return json(req.method==='POST'?201:200,save(db,JSON.parse(body),match[1]?Number(match[1]):undefined));
      }
      return json(404,{error:'Not found.'});
    } catch(e){return json(400,{error:e.message || 'Request failed.'});}
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const dir=join(homedir(),'.inside-the-towns-hq');
  mkdirSync(dir,{recursive:true,mode:0o700});
  process.umask(0o077);
  makeServer(openDB(join(dir,'hq.sqlite'))).listen(4179,'127.0.0.1',()=>console.log('Inside the Towns HQ: http://127.0.0.1:4179 (local only)'));
}
