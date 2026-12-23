// Real extension worker, isolated roots, synthetic QQ fixtures. Never start the live bridge.
import {pathToFileURL} from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import assert from 'node:assert/strict'
if(!process.argv[2]) throw Error('Provide the AGY extension host source directory')
const entry=path.resolve(process.argv[2],'src/extensions-loader.js')
const {createExtensionManager}=await import(pathToFileURL(entry))
const id='hakimi-scrapbook'
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'host-smoke-'))
const dest=path.join(tmp,'extensions',id)
const stateDir=path.join(tmp,'state')
fs.mkdirSync(stateDir)
// An optional earlier package exercises an in-place upgrade using synthetic data.
fs.cpSync(process.argv[3]?path.resolve(process.argv[3]):path.resolve('extensions',id),dest,{recursive:true})
const open=()=>createExtensionManager({extensionsDir:path.dirname(dest),stateDir,quotaSyncFn:async()=>null})
let manager=open()
const command={sessionKey:'qq:private:55005',kind:'private',id:55005,userId:55005,isOwner:true}
const wake={sessionKey:command.sessionKey,reason:'private',recentUserText:'听歌',unreadCount:1,isOwnerSession:true}
const after={sessionKey:command.sessionKey,triggerUserId:'55005',triggerIsOwner:true,messages:['《空港》收进册子，贴个清晨。批注：弦乐还有回声']}
async function action(name,payload={}) {
  const r=await manager.runAction(id,name,payload)
  assert.ok(r.ok,r.error)
  return r.result
}
const active=setInterval(()=>{},2000)
try {
  await manager.init()
  const ext=manager.list().find(e=>e.id===id)
  assert.ok(ext && !ext.loadFailed,'must load with the real worker')
  const html=(await action('panel')).html
  assert.ok(html && Buffer.byteLength(html)<512*1024)
  assert.equal((await action('view')).bound,false)
  await manager.testCommand(id,'/私藏 开启',{sessionKey:command.sessionKey,userId:'0'})
  await manager.runHook('onBeforeWake',wake)
  assert.equal((await action('view')).bound,false)
  const c=await manager.runCommand('/私藏 开启',command)
  assert.ok(c.handled && c.reply)
  await manager.runHook('onBeforeWake',wake)
  await manager.runHook('onAfterReply',after)
  const saved=await action('view')
  assert.equal(saved.pages.length,1)
  assert.equal(saved.pages[0].notes[0].text,'弦乐还有回声')
  assert.ok(fs.existsSync(path.join(stateDir,'plugin-sandbox-home',id,'book.json')))
  await manager.runHook('onBeforeWake',wake)
  await manager.runHook('onAfterReply',{...after,messages:['《飞花》收进册子，贴个春天。']})
  await manager.runHook('onAfterReply',{...after,messages:['批注：像笛子合奏。']})
  const split=await action('view')
  assert.deepEqual(split.pages.map(p=>p.notes[0]?.text),['弦乐还有回声','像笛子合奏。'])
  const undone=await action('change',{op:'undo',rev:split.rev})
  assert.equal(undone.pages.length,1)
  await action('change',{op:'recall',rev:undone.rev,value:true})
  const query={...wake,recentUserText:'翻翻私藏 清晨'}
  const h=await manager.runHook('onBeforeWake',query)
  assert.match(h.extraPrompts[0].text,/空港/)
  assert.doesNotMatch(h.extraPrompts[0].text,/弦乐/)
  const group=await manager.runHook('onBeforeWake',{...query,sessionKey:'qq:group:55005'})
  assert.equal(group.extraPrompts.length,0)
  const activeBook=await action('view')
  assert.equal(activeBook.problem,false)
  await manager.close()
  fs.renameSync(dest,path.join(tmp,'old'))
  fs.cpSync(path.resolve('extensions',id),dest,{recursive:true})
  manager=open()
  await manager.init()
  const resumed=await action('view')
  assert.equal(resumed.pages[0].title,'空港')
  assert.equal(resumed.recall,true)
  assert.deepEqual(resumed,activeBook)
  await manager.runHook('onBeforeWake',wake)
  await manager.runHook('onAfterReply',after)
  assert.deepEqual(await action('view'),resumed,'the first capture must stay deduplicated after replacement')
  const before=await action('change',{op:'add',rev:resumed.rev,title:'渡轮'})
  const name='previous'
  const {ticket}=await action('preview',{name})
  const restored=await action('change',{op:'recover',name,ticket})
  assert.equal(restored.pages.length,1)
  assert.equal(restored.enabled,false)
  assert.equal(restored.recall,false)
  await manager.runCommand('/私藏 开启',command)
  await manager.runHook('onBeforeWake',wake)
  assert.equal((await action('view')).enabled,true)
  assert.equal((await action('preview',{name})).count,before.pages.length)
  await manager.runCommand('/私藏 暂停',command)
  assert.equal((await action('view')).enabled,false)
  // Reproduce a failed promotion followed by damage, entirely in the fixture.
  const dir=path.join(stateDir,'plugin-sandbox-home',id)
  const file=name=>path.join(dir,name+'.json')
  const pending=fs.readFileSync(file('previous'))
  fs.writeFileSync(file('rollback'),pending)
  fs.writeFileSync(file('book'),'{')
  const check=await action('preview',{name})
  assert.equal(check.pending,true)
  assert.deepEqual(fs.readFileSync(file('rollback')),pending)
  const repaired=await action('change',{op:'recover',name,ticket:check.ticket})
  assert.equal(repaired.enabled,false)
  assert.equal(repaired.recall,false)
  assert.equal(repaired.pages.length,1)
  assert.deepEqual(fs.readFileSync(file('interrupted')),pending)
  assert.equal(fs.readFileSync(file('damaged'),'utf8'),'{')
  console.log('PASS · isolated host, panel, enrollment, capture, recall, scope, replacement, restore, re-enable, pause, interrupted recovery')
} finally {
  clearInterval(active)
  await manager.close()
  if(path.dirname(tmp)===path.resolve(os.tmpdir()) && path.basename(tmp).startsWith('host-smoke-')) {
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:100})
  }
}
