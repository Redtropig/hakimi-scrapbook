import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import fs from 'node:fs'
test('演示只在回环地址运行，示例可修改，拒绝外部来源',async t=>{
  const script=fileURLToPath(new URL('../scripts/preview.mjs',import.meta.url))
  assert.ok(fs.existsSync(script),'缺少隔离试阅入口')
  const child=spawn(process.execPath,[script],{windowsHide:true,stdio:['pipe','pipe','inherit']})
  t.after(()=>child.stdin.end())
  const [line]=await Promise.race([once(child.stdout,'data'),once(child,'exit').then(code=>{
    throw Error('Preview exited before listening: '+code)
  })])
  const url=String(line).trim()
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/)
  function action(origin,action,payload={}) {
    return fetch(url+'/book',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({action,payload})})
  }
  const r=await fetch(url)
  assert.ok(r.ok)
  assert.match(await (await fetch(url+'/zoom')).text(),/zoom:2/)
  assert.match(await (await fetch(url+'/narrow')).text(),/360px/)
  assert.match(await (await fetch(url+'/medium')).text(),/768px/)
  const story=await (await fetch(url+'/offline')).text()
  assert.match(story,/雾港末班车/)
  assert.doesNotMatch(story,/postMessage|fetch\(/)
  assert.equal((await action('https://untrusted.invalid','view')).status,403)
  assert.equal((await action(url,'notAnAction')).status,400)
  const b=await (await action(url,'view')).json()
  assert.ok(b.pages.length>=3)
  const next=await (await action(url,'change',{op:'add',rev:b.rev,title:'月台'})).json()
  assert.equal(next.pages.length,b.pages.length+1)
})

test('离线版含完整样例和插画，不依赖本机服务或账号',async()=>{
  const {default:plugin}=await import('../extensions/hakimi-scrapbook/index.mjs')
  const {html}=plugin.actions.panel.run({})
  assert.ok(html.length<512*1024 && html.includes('小猫望着月光'))
  assert.doesNotMatch(html,/\b(?:src|href)=["'](?:https?:|\/\/)|\bfetch\s*\(/)
  assert.throws(()=>plugin.actions.view.run({}),/停止读写/)
})
test('独立虚构试阅没有宿主通信、存储和可写表单，只讲两页之间的故事',async()=>{
  const {demoHTML}=await import('../extensions/hakimi-scrapbook/index.mjs')
  assert.equal(typeof demoHTML,'function')
  const html=demoHTML()
  for(const copy of ['虚构试阅','雾港末班车','看看后来','十七号雨棚','从头看','/私藏 暂停']) assert.ok(html.includes(copy))
  assert.doesNotMatch(html,/postMessage|fetch\s*\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|clipboard|cookie|<form|<input|hakimi-ext-|https?:\/\/(?!www\.w3\.org\/2000\/svg)/i)
  assert.ok(Buffer.byteLength(html)<512*1024)
})
test('面板三幅内置插画不依赖网络，装配后不超宿主限制',async()=>{
  const {default:plugin}=await import('../extensions/hakimi-scrapbook/index.mjs')
  const {html}=plugin.actions.panel.run()
  for(const label of ['小猫望着月光','窗边听歌','深夜放映']) assert.ok(html.includes(label),label)
  assert.ok(Buffer.byteLength(html)<512*1024)
})
