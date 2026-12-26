'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 8788);
const ACCESS_KEY = process.env.ACCESS_KEY || '';
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || 'http://localhost:8788';
const MAX_BODY = 64 * 1024;
const TTL = 8 * 60 * 60 * 1000;
const sessions = new Map();
const loginAttempts = [];
const sends = [];
const files = {
  '/': ['index.html','text/html; charset=utf-8'],
  '/app.js': ['app.js','application/javascript; charset=utf-8'],
  '/style.css': ['style.css','text/css; charset=utf-8']
};
class InputError extends Error {}
const assert = (ok, message) => { if (!ok) throw new InputError(message); };
const obj = v => v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max, label, required=false) => {
  assert(typeof v === 'string' && v.length <= max, label + ': maximal ' + max + ' Zeichen.');
  assert(!required || v.trim(), label + ' darf nicht leer sein.');
  return v;
};
const optionalText = (v, max, label) => str(v ?? '', max, label);
function httpsUrl(value, label) {
  const s = optionalText(value, 2048, label);
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch { throw new InputError(label + ': ungültige URL.'); }
  assert(u.protocol === 'https:' && !u.username && !u.password, label + ': nur HTTPS-URLs ohne Zugangsdaten.');
  return u.href;
}
function color(value) {
  assert(typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value), 'Ungültige Akzentfarbe.');
  return parseInt(value.slice(1),16);
}
function webhookUrl(value) {
  const raw = str(value, 300, 'Webhook-Link', true).trim();
  const match = /^https:\/\/discord\.com\/api\/(?:v10\/)?webhooks\/(\d{17,20})\/([A-Za-z0-9_-]{20,150})\/?$/.exec(raw);
  assert(match, 'Bitte einen gültigen Discord-Webhook-Link einfügen (discord.com/api/webhooks/…).');
  return 'https://discord.com/api/v10/webhooks/' + match[1] + '/' + match[2];
}
function compileMessage(d) {
  assert(obj(d), 'Ungültige Nachricht.');
  const payload = {allowed_mentions:{parse:[], replied_user:false}};
  if (d.type === 'plain') {
    payload.content = str(d.content, 2000, 'Nachricht', true);
  } else if (d.type === 'embed') {
    const title = optionalText(d.title,256,'Titel'), description = optionalText(d.description,4096,'Beschreibung');
    const footer = optionalText(d.footer,2048,'Fußzeile'), author = optionalText(d.author,256,'Autor');
    const url = httpsUrl(d.url,'Titellink'), image = httpsUrl(d.image,'Bild'), thumbnail = httpsUrl(d.thumbnail,'Thumbnail');
    const fields = d.fields ?? [];
    assert(Array.isArray(fields) && fields.length <= 25, 'Maximal 25 Felder.');
    const embed = {color:color(d.color)};
    if (title) embed.title=title;
    if (description) embed.description=description;
    if (footer) embed.footer={text:footer};
    if (author) embed.author={name:author};
    if (url) { assert(title.trim(),'Für einen Titellink ist ein Titel erforderlich.'); embed.url=url; }
    if (image) embed.image={url:image};
    if (thumbnail) embed.thumbnail={url:thumbnail};
    let total=title.length+description.length+footer.length+author.length;
    if (fields.length) embed.fields=fields.map(f=>{
      assert(obj(f),'Ungültiges Feld.');
      const name=str(f.name,256,'Feldname',true), value=str(f.value,1024,'Feldwert',true);
      total += name.length+value.length;
      return {name,value,inline:f.inline===true};
    });
    assert(total <= 6000,'Embed-Text insgesamt maximal 6000 Zeichen.');
    assert(title.trim() || description.trim() || footer.trim() || author.trim() || image || thumbnail || fields.length,'Das Embed ist leer.');
    const content=optionalText(d.content,2000,'Begleittext');
    if(content) payload.content=content;
    payload.embeds=[embed];
  } else if (d.type === 'container') {
    const blocks=d.blocks;
    assert(Array.isArray(blocks) && blocks.length>=1 && blocks.length<=10,'1–10 Blöcke pro Container.');
    let total=0, meaningful=false;
    const components=blocks.map(b=>{
      assert(obj(b),'Ungültiger Block.');
      if(b.kind==='text'){
        const content=str(b.text,4000,'Textblock',true); total+=content.length; meaningful=true;
        return {type:10,content};
      }
      if(b.kind==='separator') return {type:14,divider:b.divider!==false,spacing:b.large===true?2:1};
      if(b.kind==='image'){
        const url=httpsUrl(b.url,'Bildlink');
        assert(url,'Bildlink fehlt.'); meaningful=true;
        const description=optionalText(b.description,1024,'Alternativtext');
        return {type:12,items:[{media:{url},...(description?{description}:{})}]};
      }
      throw new InputError('Unbekannter Block.');
    });
    assert(meaningful,'Mindestens ein Text- oder Bildblock ist erforderlich.');
    assert(total<=4000,'Container-Text insgesamt maximal 4000 Zeichen.');
    payload.flags=32768;
    payload.components=[{type:17,accent_color:color(d.color),components}];
  } else throw new InputError('Unbekannter Nachrichtentyp.');
  return payload;
}
function equal(a,b) { return crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest()); }
function token() { return crypto.randomBytes(32).toString('base64url'); }
function security(res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  if (PUBLIC_ORIGIN.startsWith('https:')) res.setHeader('Strict-Transport-Security','max-age=31536000');
}
function json(res,status,body) { res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify(body)); }
function cookie(res,id,age) { 
  const secure = PUBLIC_ORIGIN.startsWith('https:');
  res.setHeader('Set-Cookie',(secure?'__Host-miw':'miw')+'='+id+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age+(secure?'; Secure':''));
}
function sessionId(req) {
  const name=PUBLIC_ORIGIN.startsWith('https:')?'__Host-miw':'miw';
  const m=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='));
  return m?.slice(name.length+1) || '';
}
function getSession(req) {
  const id=sessionId(req), s=sessions.get(id);
  if(!s || s.expires<Date.now()) { sessions.delete(id); return null; }
  return s;
}
async function readJson(req) {
  assert((req.headers['content-type']||'').split(';')[0].trim()==='application/json','JSON erforderlich.');
  const parts=[]; let size=0;
  for await (const chunk of req) {
    size+=chunk.length;
    if(size>MAX_BODY) throw new InputError('Anfrage zu groß.');
    parts.push(chunk);
  }
  let data;
  try { data=JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new InputError('Ungültiges JSON.'); }
  assert(obj(data),'Ungültige Anfrage.');
  return data;
}
function rate(list,max,windowMs) {
  const now=Date.now();
  while(list.length && list[0]<now-windowMs) list.shift();
  if(list.length>=max) return false;
  list.push(now); return true;
}
async function discord(url, options={}) {
  // A fixed Discord origin and redirect rejection prevent arbitrary server-side requests.
  return fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(10000),headers:{'User-Agent':'Me-is-Weebhook/1.0',...options.headers}});
}
function remoteError(res,status) {
  if(status===401||status===404) return json(res,422,{error:'Discord-Webhook ungültig, gelöscht oder nicht erreichbar.'});
  if(status===429) return json(res,429,{error:'Discord-Limit erreicht. Bitte kurz warten.'});
  if(status===400) return json(res,422,{error:'Discord hat die Nachricht abgelehnt. Bitte Inhalt und Blocktypen prüfen.'});
  if(status===403) return json(res,422,{error:'Discord verweigert den Zugriff auf diesen Webhook.'});
  return json(res,502,{error:'Discord meldet einen Fehler. Bitte später prüfen.'});
}
async function handler(req,res) {
  security(res);
  try {
    const route=req.url?.split('?')[0];
    if(req.method==='GET' && files[route]){
      const [file,mime]=files[route]; res.writeHead(200,{'Content-Type':mime}); return res.end(fs.readFileSync(path.join(__dirname,'public',file)));
    }
    if(req.method==='GET' && route==='/health') return json(res,200,{ok:true});
    const s=getSession(req);
    if(req.method==='GET' && route==='/api/session') return json(res,200,s?{authenticated:true,name:s.name,csrf:s.csrf}:{authenticated:false});
    if(req.method!=='POST' || !['/api/login','/api/logout','/api/send'].includes(route)) return json(res,404,{error:'Nicht gefunden.'});
    if(req.headers.origin!==PUBLIC_ORIGIN) return json(res,403,{error:'Ungültiger Ursprung. PUBLIC_ORIGIN prüfen.'});
    if(route==='/api/login'){
      if(!rate(loginAttempts,30,10*60000)) return json(res,429,{error:'Zu viele Anmeldungen. Bitte in einigen Minuten erneut versuchen.'});
      const data=await readJson(req);
      if(typeof data.key!=='string'||data.key.length>512||!equal(data.key,ACCESS_KEY)) return json(res,401,{error:'Zugangscode falsch.'});
      const url=webhookUrl(data.webhook);
      let result;
      try { result=await discord(url); } catch { return json(res,502,{error:'Discord konnte nicht erreicht werden.'}); }
      if(!result.ok) return remoteError(res,result.status);
      const info=await result.json();
      if(info.type!==1) return json(res,422,{error:'Nur eingehende Discord-Webhooks werden unterstützt.'});
      if(sessions.size>=500) return json(res,503,{error:'Zu viele aktive Sitzungen.'});
      sessions.delete(sessionId(req));
      const id=token(), csrf=token(), name=typeof info.name==='string'?info.name.slice(0,80):'Webhook';
      sessions.set(id,{url,name,csrf,expires:Date.now()+TTL,sends:[],busy:false});
      cookie(res,id,TTL/1000); return json(res,200,{authenticated:true,name,csrf});
    }
    if(!s) return json(res,401,{error:'Bitte erneut anmelden.'});
    if(typeof req.headers['x-csrf-token']!=='string'||!equal(req.headers['x-csrf-token'],s.csrf)) return json(res,403,{error:'Ungültige Sitzung.'});
    if(route==='/api/logout'){sessions.delete(sessionId(req));cookie(res,'',0);return json(res,200,{ok:true});}
    if(s.busy) return json(res,429,{error:'Ein Versand läuft bereits.'});
    const data=await readJson(req), payload=compileMessage(data);
    if(s.busy || !rate(s.sends,8,60000)||!rate(sends,60,60000)) return json(res,429,{error:'Versandlimit erreicht. Bitte kurz warten.'});
    s.busy=true;
    try {
      let result;
      try {
        result=await discord(s.url+'?wait=true&with_components=true',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      } catch { return json(res,502,{error:'Keine sichere Versandbestätigung. Prüfe Discord vor einem erneuten Versuch.'}); }
      if(!result.ok) return remoteError(res,result.status);
      const m=await result.json().catch(()=>null);
      return json(res,200,{ok:true,id:typeof m?.id==='string'?m.id:null});
    } finally {s.busy=false;}
  } catch(e) {
    return json(res,e instanceof InputError?400:500,{error:e instanceof InputError?e.message:'Interner Fehler. Bitte später erneut versuchen.'});
  }
}
function start() {
  let origin;
  try { origin=new URL(PUBLIC_ORIGIN); } catch { throw new Error('PUBLIC_ORIGIN ungültig'); }
  if(origin.origin!==PUBLIC_ORIGIN || !(origin.protocol==='https:' || origin.protocol==='http:' && ['localhost','127.0.0.1'].includes(origin.hostname))) throw new Error('PUBLIC_ORIGIN muss eine HTTPS-Origin oder lokale HTTP-Origin ohne Pfad sein.');
  if(ACCESS_KEY.length<24) throw new Error('ACCESS_KEY muss mindestens 24 Zeichen lang sein.');
  const timer=setInterval(()=>{for(const [id,s] of sessions) if(s.expires<Date.now()) sessions.delete(id);},60000);timer.unref();
  const server=http.createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:8192},handler);
  server.listen(PORT,'0.0.0.0',()=>console.log('Me-is-Weebhook listening on port '+PORT));
}
if(require.main===module) start();
module.exports={compileMessage,webhookUrl,handler,start};
