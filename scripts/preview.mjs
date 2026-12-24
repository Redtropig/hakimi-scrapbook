// A loopback-only development fixture. Never copied to the extension package.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import template,{demoHTML} from '../extensions/hakimi-scrapbook/index.mjs'
import {createPlugin} from '../extensions/hakimi-scrapbook/plugin.mjs'

const root=fs.mkdtempSync(path.join(os.tmpdir(),'paper-tram-'))
const home=path.join(root,'plugin-sandbox-home')
fs.mkdirSync(home)
let time=Date.UTC(2026,2,6,12)
const app=createPlugin(home,()=>time)
const sessionKey='qq:private:11001'
const person={kind:'private',userId:11001,isOwner:true,sessionKey}
function chat(text,reply) {
  app.hooks.onMessage({...person,text,rawText:text})
  app.hooks.onBeforeWake({sessionKey,isOwnerSession:true,reason:'private',unreadCount:1,recentUserText:text})
  if(reply) app.hooks.onAfterReply({sessionKey,triggerUserId:'11001',triggerIsOwner:true,messages:[reply]})
}
app.commands['/私藏']({...person,args:'推荐'})
chat('试听')
const update=payload=>app.actions.change.run({payload:{...payload,rev:app.actions.view.run({}).rev}})
chat('听歌','《雾港末班车》现场版收进册子，贴个夜车、雨天。批注：站台声太长了，最后那声铃除外。')
const first=app.actions.view.run({}).pages[0]
update({op:'edit',id:first.id,kind:'音乐'})
time=Date.UTC(2026,3,12,12)
chat('《雾港末班车》现场版','给《雾港末班车》现场版改个口：站台上等得够久，铃响才像真的要出发。')
time=Date.UTC(2026,3,16,12)
chat('短片','《十七号雨棚》收进册子，贴个雨天、散步。批注：你那首停在车铃响，我挑这部接下车后的雨。')
update({op:'edit',id:app.actions.view.run({}).pages[1].id,kind:'影片'})
chat('说说短片','把《十七号雨棚》回给《雾港末班车》现场版')
update({op:'add',title:'白昼的背面',author:'小纸船',version:'钢琴独奏',kind:'音乐',tags:['散步','小雨'],note:'左手像雨滴，右手一直很安静。'})
update({op:'add',title:'远山邮局',author:'松木工作室',version:'手绘动画',kind:'影片',tags:['小雨','窗边'],note:'最后一封信原来寄给了春天。'})
update({op:'add',title:'电车在云里转弯',author:'晴岛乐团',version:'录音室版',kind:'音乐',tags:['夜车','窗边']})
time=Date.now()
const html=template.actions.panel.run().html
const shell='<!doctype html><html lang="zh-CN"><meta charset="utf-8">'+
  '<meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<title>猫猫的私藏册 · 合成演示</title>'+
  '<style>body{margin:0;background:#dce4eb}iframe{display:block;max-width:1040px;width:100%;margin:auto;border:none;height:760px}</style>'+
  '<iframe title="试阅" sandbox="allow-scripts"></iframe><script src="/frame.js"></script></html>'
const frame=String.raw`
const frame=document.querySelector('iframe')
window.addEventListener('message',async e=>{
  if(e.source!==frame.contentWindow) return
  const {type,reqId,action,payload,height}=e.data||{}
  if(type==='hakimi-ext-resize') frame.style.height=Math.min(1200,height)+'px'
  if(type!=='hakimi-ext-action') return
  const r=await fetch('/book',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,payload})})
  const data=await r.json()
  frame.contentWindow.postMessage({type:'hakimi-ext-result',ok:r.ok,reqId,result:data,error:data?.error},'*')
})
fetch('/panel').then(r=>r.text()).then(text=>{frame.srcdoc=text})
`
let url
const server=http.createServer(async(req,res)=>{
  function send(code,out,type='application/json'){
    res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
      'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff'})
    res.end(type==='application/json'?JSON.stringify(out):out)
  }
  if('http://'+req.headers.host!==url) return send(403,{})
  if(req.method==='GET') {
    if(req.url==='/') return send(200,shell,'text/html')
    if(req.url==='/frame.js') return send(200,frame,'text/javascript')
    if(req.url==='/offline') return send(200,demoHTML(),'text/html')
    if(req.url==='/zoom') return send(200,shell.replace('1040px','520px;zoom:2'),'text/html')
    if(req.url==='/medium') return send(200,shell.replace('1040px','768px'),'text/html')
    if(req.url==='/narrow') return send(200,shell.replace('1040px','360px'),'text/html')
    if(req.url==='/panel') return send(200,html,'text/html')
    return send(404,{})
  }
  if(req.method!=='POST'||req.url!=='/book'||req.headers.origin!==url||
     req.headers['content-type']!=='application/json') return send(403,{})
  try {
    let data=''
    req.setEncoding('utf8')
    for await(const s of req) {
      data+=s
      if(data.length>12000) return send(413,{})
    }
    const {action,payload}=JSON.parse(data)
    if(!['change','view','preview'].includes(action)) return send(400,{})
    send(200,app.actions[action].run({payload}))
  } catch(e) { send(400,{error:e.message}) }
})
server.listen(0,'127.0.0.1',()=>{
  url='http://127.0.0.1:'+server.address().port
  console.log(url)
})
function close(){
  server.close()
  process.stdin.pause()
}
process.stdin.on('data',s=>{ if(String(s).trim()==='stop') close() })
process.stdin.resume()
process.stdin.once('end',close)
process.once('SIGINT',close)
process.once('exit',()=>{
  if(path.dirname(root)===path.resolve(os.tmpdir()) && path.basename(root).startsWith('paper-tram-')) {
    fs.rmSync(root,{recursive:true,force:true})
  }
})
setTimeout(close,20*60000).unref()
