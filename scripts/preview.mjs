// A loopback-only development fixture. Never copied to the extension package.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import template from '../extensions/hakimi-scrapbook/index.mjs'
import {createPlugin} from '../extensions/hakimi-scrapbook/plugin.mjs'

const root=fs.mkdtempSync(path.join(os.tmpdir(),'paper-tram-'))
const home=path.join(root,'plugin-sandbox-home')
fs.mkdirSync(home)
let time=Date.UTC(2026,2,6,12)
const app=createPlugin(home,()=>time)
const sessionKey='qq:private:11001'
app.commands['/私藏']({kind:'private',userId:11001,isOwner:true,sessionKey,args:'开启'})
app.hooks.onMessage({sessionKey,userId:11001,isOwner:true,kind:'private',text:'试听',rawText:'试听'})
app.hooks.onBeforeWake({sessionKey,isOwnerSession:true,reason:'private',unreadCount:1,recentUserText:'试听'})
const update=payload=>app.actions.change.run({payload:{...payload,rev:app.actions.view.run({}).rev}})
const first=update({op:'add',title:'电车在云里转弯',kind:'音乐',author:'晴岛乐团',version:'录音室版',
  tags:['夜车','玻璃窗'],note:'前奏那两下像电车过弯。我想坐过站了。'})
time=Date.UTC(2026,3,12,12)
update({op:'note',id:first.pages[0].id,note:'摘下一边耳机，居然只剩下小提琴了。'})
update({op:'add',title:'夏天的信号灯',kind:'影片',author:'青柠放映室',version:'短片',tags:['傍晚','散步'],note:'路口那棵树也会等绿灯。'})
update({op:'add',title:'白昼的背面',author:'小纸船',version:'钢琴独奏',kind:'音乐',tags:['散步','小雨'],note:'旋律好像从伞边滑下来。'})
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
