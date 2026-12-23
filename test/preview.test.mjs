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
  const [line]=await once(child.stdout,'data')
  const url=String(line).trim()
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/)
  function action(origin,action,payload={}) {
    return fetch(url+'/book',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({action,payload})})
  }
  const r=await fetch(url)
  assert.ok(r.ok)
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
