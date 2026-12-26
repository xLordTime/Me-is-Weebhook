'use strict';
const $=id=>document.getElementById(id);
let csrf='', type='plain', name='Webhook', fields=[], blocks=[], pending=false, generation=0;
const el=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n;};
const value=id=>$(id).value;
const setStatus=(id,message,ok=false)=>{$(id).textContent=message;$(id).classList.toggle('success',ok);};
async function api(url, data) {
  const options=data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(data)};
  const res=await fetch(url,options), result=await res.json();
  if(!res.ok){const e=new Error(result.error||'Anfrage fehlgeschlagen.');e.status=res.status;throw e;}return result;
}
function showSession(s){
  generation++;
  csrf=s.csrf||''; name=s.name||'Webhook';
  $('login').hidden=!!s.authenticated;$('editor').hidden=!s.authenticated;$('account').hidden=!s.authenticated;
  $('account-name').textContent=name;$('preview-name').textContent=name;
  if(s.authenticated)renderPreview();
}
$('login-form').addEventListener('submit',async e=>{
  e.preventDefault();$('connect').disabled=true;setStatus('login-status','Verbinde mit Discord …',true);
  try{const s=await api('/api/login',{key:value('access-key'),webhook:value('webhook-url')});$('login-form').reset();setStatus('login-status','');showSession(s);}
  catch(e){setStatus('login-status',e.message);}finally{$('connect').disabled=false;}
});
$('logout').addEventListener('click',async()=>{
  if(pending)return;
  try{await api('/api/logout',{});reset();showSession({});}catch(e){if(e.status===401){reset();showSession({});}else setStatus('send-status',e.message);}
});
function switchType(next){type=next;for(const t of ['plain','embed','container'])$(t+'-form').hidden=t!==type;
  document.querySelectorAll('[data-type]').forEach(b=>{b.classList.toggle('active',b.dataset.type===type);b.setAttribute('aria-pressed',String(b.dataset.type===type));});
  $('type-label').textContent=type[0].toUpperCase()+type.slice(1);setStatus('send-status','');renderPreview();}
document.querySelectorAll('[data-type]').forEach(b=>b.onclick=()=>switchType(b.dataset.type));
function control(label,initial,update,opts={}){
  const l=el('label','',label), n=el(opts.area?'textarea':'input');if(opts.check){n.type='checkbox';n.checked=initial;n.onchange=()=>{update(n.checked);renderPreview();};l.prepend(n);return l;}
  if(!opts.area)n.type=opts.type||'text';else n.rows=opts.rows||3;
  n.value=initial||'';if(opts.max)n.maxLength=opts.max;n.oninput=()=>{update(n.value);renderPreview();};l.append(n);return l;
}
function action(txt,fn,disabled=false){const b=el('button','quiet',txt);b.type='button';b.disabled=disabled;b.onclick=fn;return b;}
function renderFields(){
  $('fields').replaceChildren();fields.forEach((f,i)=>{
    const box=el('div','field'), head=el('div','block-head'), cap=el('small','','Feld '+(i+1));head.append(cap,action('Entfernen',()=>{fields.splice(i,1);renderFields();renderPreview();}));box.append(head,control('Name',f.name,v=>f.name=v,{max:256}),control('Wert',f.value,v=>f.value=v,{area:true,max:1024}),control('Nebeneinander',f.inline,v=>f.inline=v,{check:true}));$('fields').append(box);
  });$('add-field').disabled=fields.length>=25;
}
$('add-field').onclick=()=>{if(fields.length<25)fields.push({name:'',value:'',inline:false});renderFields();renderPreview();};
function addBlock(kind){if(blocks.length>=10)return;blocks.push(kind==='text'?{kind,text:''}:kind==='image'?{kind,url:'',description:''}:{kind,divider:true,large:false});renderBlocks();renderPreview();}
function renderBlocks(){
  $('blocks').replaceChildren();blocks.forEach((b,i)=>{
    const box=el('div','block'),head=el('div','block-head'), acts=el('div','actions');
    function move(delta){[blocks[i],blocks[i+delta]]=[blocks[i+delta],blocks[i]];renderBlocks();renderPreview();}
    acts.append(action('↑',()=>move(-1),i===0),action('↓',()=>move(1),i===blocks.length-1),action('×',()=>{blocks.splice(i,1);renderBlocks();renderPreview();}));
    head.append(el('small','',({text:'Text',separator:'Trenner',image:'Bild'})[b.kind]+' '+(i+1)),acts);box.append(head);
    if(b.kind==='text')box.append(control('Markdown-Text',b.text,v=>b.text=v,{area:true,rows:4,max:4000}));
    if(b.kind==='separator')box.append(control('Linie anzeigen',b.divider,v=>b.divider=v,{check:true}),control('Großer Abstand',b.large,v=>b.large=v,{check:true}));
    if(b.kind==='image')box.append(control('Bild-URL',b.url,v=>b.url=v,{type:'url'}),control('Alternativtext',b.description,v=>b.description=v,{max:1024}));
    $('blocks').append(box);
  });document.querySelectorAll('[data-add]').forEach(b=>b.disabled=blocks.length>=10);
}
document.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>addBlock(b.dataset.add));
function draft(){
  if(type==='plain')return {type,content:value('plain-content')};
  if(type==='container')return {type,color:value('container-color'),blocks};
  const d={type,fields};for(const k of ['content','author','color','title','url','description','image','thumbnail','footer'])d[k]=value('embed-'+k);return d;
}
$('load-images').onchange=renderPreview;
function safeImage(url,cls=''){
  try{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)return null;if(!$('load-images').checked)return el('div','muted','Bild (externe Vorschau deaktiviert)');const img=el('img',cls);img.referrerPolicy='no-referrer';img.alt='Medienvorschau';img.loading='lazy';img.src=u.href;return img;}catch{return null;}
}
function richText(text,cls='rich-text'){return el('div',cls,text);}
function renderPreview(){
  $('plain-counter').textContent=value('plain-content').length+' / 2000';
  if($('editor').hidden)return;
  const target=$('preview-content'),d=draft();target.replaceChildren();
  if(d.type==='plain'){target.append(d.content?richText(d.content,'preview-text'):el('div','placeholder','Deine Nachricht erscheint hier.'));return;}
  if(d.content)target.append(richText(d.content,'preview-text'));
  const r=el('div','rich');r.style.borderLeftColor=d.color;target.append(r);
  if(d.type==='embed'){
    const thumb=safeImage(d.thumbnail,'thumb');if(thumb)r.append(thumb);
    if(d.author)r.append(el('small','',d.author));
    if(d.title)r.append(el('h3','',d.title));
    if(d.description)r.append(richText(d.description));
    if(d.fields.length){const fs=el('div','pv-fields');for(const f of d.fields){const field=el('div','pv-field'+(f.inline?' inline':''));field.append(el('strong','',f.name),richText(f.value));fs.append(field);}r.append(fs);}
    const img=safeImage(d.image);if(img)r.append(img);
    if(d.footer)r.append(el('small','muted',d.footer));
  }else{
    for(const b of d.blocks){if(b.kind==='text')r.append(richText(b.text));if(b.kind==='separator'){const line=el('hr');if(!b.divider)line.classList.add('invisible');if(b.large)line.classList.add('large');r.append(line);}if(b.kind==='image'){const img=safeImage(b.url);if(img)r.append(img);}}
  }
  if(!r.childNodes.length)r.append(el('div','placeholder','Inhalt hinzufügen …'));
}
document.querySelectorAll('.form-area input,.form-area textarea').forEach(n=>n.addEventListener('input',renderPreview));
function reset(){document.querySelectorAll('.form-area input,.form-area textarea').forEach(n=>n.value=n.type==='color'?'#8b75f4':'');fields=[];blocks=[{kind:'text',text:''}];renderFields();renderBlocks();switchType('plain');}
$('reset').onclick=()=>{if(confirm('Entwurf wirklich zurücksetzen?'))reset();};
$('send').onclick=async()=>{
  if(pending)return;pending=true;$('send').disabled=true;$('logout').disabled=true;const g=generation;
  setStatus('send-status','Wird an Discord gesendet …',true);
  try{const result=await api('/api/send',draft());if(g===generation)setStatus('send-status','Nachricht erfolgreich gesendet.'+(result.id?' · ID '+result.id:''),true);}
  catch(e){if(e.status===401){reset();showSession({});setStatus('login-status','Sitzung abgelaufen. Bitte erneut anmelden.');}else if(g===generation)setStatus('send-status',e.message);}
  finally{pending=false;$('send').disabled=false;$('logout').disabled=false;}
};
document.addEventListener('DOMContentLoaded',async()=>{reset();try{showSession(await api('/api/session'));}catch{setStatus('login-status','Server nicht erreichbar.');}});
