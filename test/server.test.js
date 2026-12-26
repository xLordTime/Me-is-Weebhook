'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
process.env.ACCESS_KEY='test-only-access-key-1234567890';
process.env.PUBLIC_ORIGIN='http://localhost:8788';
const {compileMessage,webhookUrl}=require('../server.js');
const fake='https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz1234567890';
test('validates Discord origin and strips no secrets into payload',()=>{
  assert.equal(webhookUrl(fake),fake.replace('/api/','/api/v10/'));
  for(const s of ['http://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz','https://discord.com.evil.example/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz',fake+'?x=1',fake+'#x',fake+'%2f'])assert.throws(()=>webhookUrl(s));
});
test('plain and mention safety',()=>{assert.deepEqual(compileMessage({type:'plain',content:'@everyone'}),{content:'@everyone',allowed_mentions:{parse:[],replied_user:false}});assert.throws(()=>compileMessage({type:'plain',content:'x'.repeat(2001)}));assert.throws(()=>compileMessage({type:'plain',content:' '}));});
test('embed with fields',()=>{const p=compileMessage({type:'embed',title:'Test',color:'#123456',description:'Hallo',fields:[{name:'a',value:'b',inline:true}]});assert.equal(p.embeds[0].color,0x123456);assert.equal(p.embeds[0].fields[0].inline,true);assert.throws(()=>compileMessage({type:'embed',color:'#123456',image:'http://example.com/a.png'}));});
test('real components v2 container',()=>{const p=compileMessage({type:'container',color:'#abcdef',blocks:[{kind:'text',text:'Hi'},{kind:'separator',divider:true},{kind:'image',url:'https://example.com/photo.png'}]});assert.equal(p.flags,32768);assert.equal(p.components[0].type,17);assert.deepEqual(p.components[0].components.map(c=>c.type),[10,14,12]);assert.equal(p.content,undefined);assert.equal(p.embeds,undefined);assert.throws(()=>compileMessage({type:'container',color:'#abcdef',blocks:[{kind:'separator'}]}));});
test('invalid inputs',()=>{for(const x of [null,{}, {type:'raw'}, {type:'embed',color:'#bad',title:'Test'}, {type:'container',color:'#ffffff',blocks:[{kind:'button'}]}]) assert.throws(()=>compileMessage(x));});

test('HTTP session, origin protection, CSRF, delivery and logout (mock Discord)',async()=>{
  // The fake token is never transmitted to Discord.
  const http=require('node:http');
  const previous=global.fetch;
  const {handler}=require('../server.js');
  const server=http.createServer(handler);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let sent;
  global.fetch=async (url,opts)=>{
    assert.ok(url.startsWith('https://discord.com/api/v10/webhooks/'));
    if(opts.method==='POST'){sent=JSON.parse(opts.body);assert.ok(url.endsWith('?wait=true&with_components=true'));return Response.json({id:'123'});}
    return Response.json({name:'Test Webhook',type:1});
  };
  const base='http://127.0.0.1:'+server.address().port;
  const req=(route,body,headers={})=>previous(base+route,body===undefined?{headers}:{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const origin={Origin:'http://localhost:8788'};
  try{
    assert.equal((await req('/api/send',{type:'plain',content:'no'},origin)).status,401);
    assert.equal((await req('/api/login',{key:'',webhook:fake})).status,403);
    const login=await req('/api/login',{key:process.env.ACCESS_KEY||'',webhook:fake},origin);
    assert.equal(login.status,200);
    const auth=await login.json(), cookie=login.headers.get('set-cookie').split(';')[0];
    assert.equal(auth.name,'Test Webhook');assert.equal(auth.url,undefined);
    assert.equal((await req('/api/send',{type:'plain',content:'Hi'},{...origin,Cookie:cookie})).status,403);
    const headers={...origin,Cookie:cookie,'X-CSRF-Token':auth.csrf};
    assert.equal((await req('/api/send',{type:'container',color:'#abcdef',blocks:[{kind:'text',text:'Hi'}]},headers)).status,200);
    assert.equal(sent.flags,32768);assert.deepEqual(sent.allowed_mentions.parse,[]);
    assert.equal((await req('/api/logout',{},headers)).status,200);
    assert.equal((await req('/api/send',{type:'plain',content:'Hi'},headers)).status,401);
  }finally{global.fetch=previous;await new Promise(resolve=>server.close(resolve));}
});
