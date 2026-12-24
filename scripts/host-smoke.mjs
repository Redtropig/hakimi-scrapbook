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
const previous=process.argv.slice(3).find(arg=>!arg.startsWith('--'))
fs.cpSync(previous?path.resolve(previous):path.resolve('extensions',id),dest,{recursive:true})
const upgrading=JSON.parse(fs.readFileSync(path.join(dest,'extension.json'))).version.startsWith('0.1.')
let delivered,seq=0
const liveInput=()=>({replySource:{messageId:String(++seq),receivedAt:Date.now(),current:()=>true}})
const message=async(q,more={})=>{
  const {replySource}=liveInput()
  const result=await manager.runHook('onMessage',{...command,text:q,rawText:q,...more},{replySource})
  assert.equal(result.replies.length,0)
  const decision=await manager.runHook('onBeforeWake',{...wake,recentUserText:q},{replySource})
  delivered=decision.replyDelivery
  return decision
}
async function send(...messages){
  const receive=delivered
  delivered=null
  const before=receive && await action('view')
  for(const text of messages) await manager.runHook('onAfterReply',{...after,messages:[text]})
  if(receive){
    assert.deepEqual(await action('view'),before,'per-bubble hook must not consume a verified turn')
    await receive(messages)
  }
}
const open=(root=stateDir)=>createExtensionManager({extensionsDir:path.dirname(dest),stateDir:root,quotaSyncFn:async()=>null})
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
  if(!upgrading && process.argv.includes('--expect-delivery')){
    await manager.runCommand('/私藏 推荐带旧评',command)
    await message('无需改变')
    assert.equal((await action('view')).bound,false,'an echo cannot request enrollment')
  }
  const c=await manager.runCommand(upgrading?'/私藏 开启':'/私藏 推荐',command,liveInput())
  assert.ok(c.handled && c.reply)
  if(!upgrading) {
    await manager.runHook('onBeforeWake',wake)
    assert.equal((await action('view')).bound,false)
  }
  await message('验证一下')
  if(!upgrading) {
    await manager.runHook('onAfterReply',after)
    assert.equal((await action('view')).pages.length,0)
  }
  await message('听歌')
  await send(...after.messages)
  const saved=await action('view')
  assert.equal(saved.pages.length,1)
  assert.equal(saved.pages[0].notes[0].text,'弦乐还有回声')
  assert.ok(fs.existsSync(path.join(stateDir,'plugin-sandbox-home',id,'book.json')))
  await message('听歌')
  await send('《飞花》收进册子，贴个春天。','批注：像笛子合奏。')
  const split=await action('view')
  assert.deepEqual(split.pages.map(p=>p.notes[0]?.text),['弦乐还有回声','像笛子合奏。'])
  const undone=await action('change',{op:'undo',rev:split.rev})
  assert.equal(undone.pages.length,1)
  if(upgrading) await action('change',{op:'recall',rev:undone.rev,value:true})
  const query={...wake,recentUserText:'翻翻私藏 清晨'}
  const h=await message(query.recentUserText)
  assert.match(h.extraPrompts[0].text,/空港/)
  assert.doesNotMatch(h.extraPrompts[0].text,/弦乐/)
  const group=await manager.runHook('onBeforeWake',{...query,sessionKey:'qq:group:55005'})
  assert.equal(group.extraPrompts.length,0)
  const activeBook=await action('view')
  assert.equal(activeBook.problem,false)
  const originalFile=path.join(stateDir,'plugin-sandbox-home',id,'book.json')
  const baseline=fs.readFileSync(originalFile)
  await manager.close()
  fs.renameSync(dest,path.join(tmp,'old'))
  fs.cpSync(path.resolve('extensions',id),dest,{recursive:true})
  manager=open()
  await manager.init()
  const resumed=await action('view')
  assert.equal(resumed.pages[0].title,'空港')
  assert.equal(resumed.recall,true)
  assert.deepEqual(fs.readFileSync(originalFile),baseline,'loading an old album never writes to it')
  if(upgrading){
    assert.equal(resumed.rev,activeBook.rev)
    assert.equal(resumed.enabled,activeBook.enabled)
    assert.equal(resumed.mode,'原有回忆')
    assert.equal(resumed.active,false)
    assert.equal(resumed.quotes,false)
    const {range,...page}=resumed.pages[0]
    assert.equal(range,'legacy')
    assert.deepEqual(page,activeBook.pages[0])
  } else assert.deepEqual(resumed,activeBook)
  await message('听歌')
  await send(...after.messages)
  assert.deepEqual(await action('view'),resumed,'the first capture must stay deduplicated after replacement')
  // Keep the healthy book even if the staged backup is unreadable.
  const dir=path.join(stateDir,'plugin-sandbox-home',id)
  // Branch the fixture before fault injection. The intact upgrade and a
  // recovery from a damaged primary have different permission histories.
  const intact=path.join(tmp,'healthy')
  fs.cpSync(dir,path.join(intact,'plugin-sandbox-home',id),{recursive:true})
  const file=name=>path.join(dir,name+'.json')
  const broken=Buffer.from([0xff,0x7b])
  const original=fs.readFileSync(file('book'))
  fs.writeFileSync(file('rollback'),broken)
  assert.equal((await action('view')).canIsolate,true)
  const keep=await action('preview',{name:'current'})
  assert.equal(keep.count,1)
  assert.deepEqual(fs.readFileSync(file('rollback')),broken)
  await action('change',{op:'isolate',ticket:keep.ticket})
  assert.deepEqual(fs.readFileSync(file('book')),original)
  assert.deepEqual(fs.readFileSync(file('interrupted')),broken)
  assert.deepEqual(await action('view'),resumed)
  fs.renameSync(file('interrupted'),file('first-preserved'))
  // A readable copy with the same revision but different content must not rotate.
  const mismatch=Buffer.from(JSON.stringify({...JSON.parse(original),recall:false}))
  fs.writeFileSync(file('rollback'),mismatch)
  assert.equal((await action('view')).canIsolate,true)
  const isolation=await action('preview',{name:'current'})
  assert.deepEqual(fs.readFileSync(file('rollback')),mismatch)
  await action('change',{op:'isolate',ticket:isolation.ticket})
  assert.deepEqual(fs.readFileSync(file('interrupted')),mismatch)
  assert.deepEqual(fs.readFileSync(file('book')),original)
  assert.deepEqual(await action('view'),resumed)
  fs.renameSync(file('interrupted'),file('mismatch-preserved'))
  const before=await action('change',{op:'add',rev:resumed.rev,title:'渡轮'})
  const name='previous'
  fs.writeFileSync(file('rollback'),broken)
  const {ticket,canIsolate}=await action('preview',{name})
  assert.equal(canIsolate,true)
  const restored=await action('change',{op:'recover',name,ticket})
  assert.deepEqual(fs.readFileSync(file('interrupted')),broken)
  fs.renameSync(file('interrupted'),file('second-preserved'))
  assert.equal(restored.pages.length,1)
  assert.equal(restored.enabled,false)
  assert.equal(restored.recall,false)
  await manager.runCommand('/私藏 开启',command,liveInput())
  await message('验证')
  assert.equal((await action('view')).enabled,true)
  assert.equal((await action('preview',{name})).count,before.pages.length)
  await manager.runCommand('/私藏 暂停',command)
  assert.equal((await action('view')).enabled,false)
  // Reproduce a failed promotion followed by damage, entirely in the fixture.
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
  // Recreate a completed book write with a healthy previous revision still staged.
  await action('change',{op:'backup',rev:repaired.rev})
  const two=await action('change',{op:'add',rev:repaired.rev,title:'旅途'})
  const old=fs.readFileSync(file('previous'))
  await action('change',{op:'add',rev:two.rev,title:'灯塔'})
  fs.renameSync(file('previous'),file('rollback'))
  fs.writeFileSync(file('previous'),old)
  const images=()=>['book','previous','rollback','snapshot'].map(n=>fs.readFileSync(file(n)))
  const unchanged=images()
  const manual=await action('preview',{name:'snapshot'})
  assert.equal(manual.count,1)
  assert.equal(manual.staged,true)
  assert.deepEqual(images(),unchanged)
  const staged=await action('preview',{name})
  assert.equal(staged.count,2)
  assert.equal(staged.staged,true)
  assert.equal(staged.canIsolate,false)
  assert.deepEqual(images(),unchanged)
  const confirmed=await action('change',{op:'recover',name,ticket:staged.ticket})
  assert.equal(confirmed.pages.length,2)
  assert.equal(confirmed.enabled,false)
  assert.equal(confirmed.recall,false)
  assert.deepEqual(fs.readFileSync(file('previous')),unchanged[0])
  assert.deepEqual(fs.readFileSync(file('snapshot')),unchanged[3])
  assert.equal(fs.existsSync(file('rollback')),false)
  await manager.runCommand('/私藏 推荐',command,liveInput())
  await message('验证')
  const recovered=await action('view')
  assert.equal(recovered.mode,'推荐')
  if(upgrading) {
    // These older albums never had a separate journal. Following loss of the
    // primary there is no proof of that fact, so automatic selection must wait.
    assert.ok(recovered.rateWarning || recovered.warning)
    await message('听歌')
    await send('《微雨》收进册子')
    await message('先留一页')
    await send('《微雨》先留着，随缘再分享')
    assert.equal((await manager.runHook('onBeforeWake',{...wake,reason:'proactiveCheck',
      unreadCount:0,recentUserText:''})).extraPrompts.length,0)
  }
  // A second real extension exercises the host hook aggregator.
  await manager.close()
  const sample=path.join(tmp,'extensions','local-fixture')
  fs.mkdirSync(sample)
  fs.writeFileSync(path.join(sample,'extension.json'),JSON.stringify({id:'local-fixture',name:'演示',version:'1.0.0',api:1,module:'daily',capabilities:[]}))
  fs.writeFileSync(path.join(sample,'index.mjs'),"export default {id:'local-fixture',name:'演示',version:'1.0.0',module:'daily',hooks:{onBeforeWake(c){return c.reason==='proactiveCheck'?{extraPrompt:'鱼缸'.repeat(150)}:{}}}}")
  manager=open(intact)
  await manager.init()
  const permitsQuotes=typeof (await message('确认通知方式')).replyDelivery==='function'
  if(process.argv.includes('--expect-delivery')) assert.ok(permitsQuotes,'missing verified wake')
  const priorMode=await action('view')
  const enrollment=await manager.runCommand('/私藏 推荐带旧评',command,liveInput())
  if(!permitsQuotes) {
    assert.match(enrollment.reply,/逐轮回执.*私藏 推荐/)
    await message('确认')
    assert.deepEqual(await action('view'),priorMode,'unsupported requests must not change consent')
    await manager.runCommand('/私藏 推荐',command,liveInput())
  }
  await message('确认')
  assert.equal((await action('view')).quotes,permitsQuotes)
  await message('听歌')
  await send('《初雪》收进册子。批注：好像小猫')
  const named=await message('《初雪》')
  assert.match(named.extraPrompts[0].text,/初雪/)
  assert.equal(named.extraPrompts[0].text.includes('好像小猫'),permitsQuotes)
  await send('《初雪》先留着，随缘再分享')
  const opportunity={...wake,reason:'proactiveCheck',unreadCount:0,recentUserText:''}
  const {extraPrompts}=await manager.runHook('onBeforeWake',opportunity)
  assert.equal(extraPrompts.length,2,'both extensions supplied prompts')
  const candidate=extraPrompts.find(x=>x.text.includes('初雪'))?.text
  assert.ok(candidate && candidate.length<=55)
  assert.doesNotMatch(candidate,/好像小猫/)
  const profile=await import(pathToFileURL(path.resolve(process.argv[2],'src/prompt-profile.js')))
  // Simulate the final bridge guard, using the real profile selector and filter.
  function render(settings,parts,providerActive=false) {
    if(providerActive) return ''
    const joined=parts.map(p=>p.text).join('\n\n').slice(0,1200)
    return profile.isOnDemandPromptProfile(settings)?
      profile.filterExtensionExtraPromptOnDemand(joined,'',{wakeReason:'proactiveCheck'}):joined
  }
  assert.match(render('standard',extraPrompts),/初雪/)
  for(const setting of ['on_demand','thin_shell']){
    assert.equal(render(setting,[{text:candidate}]),candidate)
    assert.equal(render(setting,extraPrompts),'')
  }
  assert.equal(render('standard',extraPrompts,true),'')
  await manager.runHook('onAfterReply',{...after,messages:['之前留的《初雪》，现在想给你听']})
  assert.equal((await action('view')).pages.at(-1).fold.scene,'随缘')
  const next=await manager.runHook('onBeforeWake',opportunity)
  assert.ok(!next.extraPrompts.some(x=>x.text.includes('初雪')))
  // Older sandboxes enumerate arbitrary hook names without implementing them.
  await message('《初雪》')
  if(delivered || process.argv.includes('--expect-delivery')){
    assert.equal(typeof delivered,'function','expected a verified reply callback for this turn')
    const intro='给《初雪》改个口：刚才只听到了风声'
    const end='仔细听还有片树叶轻轻落下来。'
    const before=await action('view')
    for(const text of [intro,end]) await manager.runHook('onAfterReply',{...after,messages:[text]})
    assert.deepEqual(await action('view'),before)
    await delivered([intro+'，'+end])
    await delivered([intro+'，'+end])
    const updated=await action('view')
    assert.equal(updated.pages.at(-1).notes.length,2)
    assert.equal(updated.pages.at(-1).notes.at(-1).text,'刚才只听到了风声，'+end)
    console.log('PASS · opt-in receipt, legacy hooks suppressed, one complete review')
  } else console.log('SKIP · verified reply test: host returned no delivery callback for this turn')
  console.log('PASS · shared prompts, profiles, proactive cooldown')
  console.log('PASS · isolated host, panel, enrollment, capture, recall, scope, replacement, quarantine, restore, re-enable, pause, interrupted recovery, read-only preview')
} finally {
  clearInterval(active)
  await manager.close()
  if(path.dirname(tmp)===path.resolve(os.tmpdir()) && path.basename(tmp).startsWith('host-smoke-')) {
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:100})
  }
}
