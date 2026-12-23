import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
const mod=await import('../extensions/hakimi-scrapbook/storage.mjs').catch(e=>{
  if(e.code!=='ERR_MODULE_NOT_FOUND') throw e
  return {}
})

function setup(t) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'scrapbook-test-'))
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
  const home=path.join(temp,'plugin-sandbox-home')
  fs.mkdirSync(home)
  assert.equal(typeof mod.storage,'function','必须实现本地存储')
  const open=()=>mod.storage(home)
  return {open,dir:path.join(home,'hakimi-scrapbook'),temp,home}
}
const key='qq:private:11001'
test('重开沙箱后按绑定读取，数据文件不附带会话标识或原始事件',t=>{
  const {open,dir}=setup(t)
  const store=open()
  assert.equal(store.read(),null)
  store.bind(key)
  assert.ok(open().belongs(key))
  assert.ok(!open().belongs(key+'2'))
  assert.throws(()=>open().bind(key+'2'))
  assert.equal(fs.readFileSync(path.join(dir,'book.json'),'utf8').includes('11001'),false)
})
test('冲突写入、旧面板提交和未知版本不覆盖原册',t=>{
  const {open,dir}=setup(t)
  const store=open()
  const initial=store.bind(key)
  store.write(initial.rev,b=>{b.recall=true})
  assert.throws(()=>open().write(initial.rev,b=>{b.recall=false}))
  assert.equal(store.read().recall,true)
  fs.writeFileSync(path.join(dir,'book.json'),'{"schema":99}')
  assert.throws(()=>store.read())
  assert.throws(()=>store.bind(key))
  assert.equal(fs.readFileSync(path.join(dir,'book.json'),'utf8'),'{"schema":99}')
})
test('损坏时不得覆写，先预览，再显式从本机快照恢复',t=>{
  const {open,dir}=setup(t)
  const s=open()
  const b=s.bind(key)
  s.backup(b.rev)
  const changed=s.write(b.rev,d=>{d.recall=true})
  assert.ok(changed.recall)
  const file=path.join(dir,'book.json')
  fs.writeFileSync(file,'{')
  assert.throws(()=>s.write(changed.rev,()=>{}))
  assert.throws(()=>s.restore('snapshot','stale'))
  assert.equal(fs.readFileSync(file,'utf8'),'{')
  const peek=s.preview('snapshot')
  assert.equal(peek.count,0)
  assert.equal(s.restore('snapshot',peek.ticket).recall,false)
  assert.ok(s.belongs(key))
  assert.throws(()=>s.restore('snapshot',peek.ticket))
  assert.throws(()=>s.preview('../book'))
})
test('拒绝链接目录、意外主目录及错误的数据结构',t=>{
  const {open,dir,temp}=setup(t)
  assert.throws(()=>mod.storage(temp).bind(key))
  const target=path.join(temp,'other')
  fs.mkdirSync(target)
  fs.symlinkSync(target,dir,'junction')
  assert.throws(()=>open().bind(key))
  assert.deepEqual(fs.readdirSync(target),[])
})
test('损坏和缺失的册子不触发隐式初始化，旧备份不串册',t=>{
  const {open,dir}=setup(t)
  const s=open()
  const b=s.bind(key)
  s.backup(b.rev)
  assert.throws(()=>s.write(b.rev,d=>d.pages.push({id:'fake'})))
  assert.equal(s.read().pages.length,0)
  fs.unlinkSync(path.join(dir,'book.json'))
  assert.throws(()=>s.bind('qq:private:22002'))
})
