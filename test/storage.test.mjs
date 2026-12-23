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

function threeVersions(t) {
  const env=setup(t), s=env.open()
  const first=s.bind(key)
  s.backup(first.rev)
  const saved=s.write(first.rev,b=>{b.recall=true})
  const current=s.write(saved.rev,b=>{b.recall=false})
  return {...env,s,saved,current}
}
function failRename(t,dir,target) {
  const rename=fs.renameSync
  return t.mock.method(fs,'renameSync',(a,b)=>{
    if(b===path.join(dir,target+'.json')) throw new Error('simulated commit failure')
    return rename(a,b)
  })
}
test('恢复提交中断，重启后仍有原册与原恢复来源',t=>{
  const {s,dir,open,current,saved}=threeVersions(t)
  const before=s.preview('previous')
  const fault=failRename(t,dir,'book')
  assert.throws(()=>s.restore('previous',before.ticket))
  fault.mock.restore()
  assert.equal(open().read().rev,current.rev)
  assert.equal(open().preview('previous').ticket,before.ticket)
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'previous.json'))).rev,saved.rev)
  assert.equal(open().restore('previous',before.ticket).enabled,false)
})
test('恢复提交后备份切换被打断，重新打开时仍能恢复回退版本',t=>{
  const {s,dir,open,current}=threeVersions(t)
  const ticket=s.preview('previous').ticket
  const fault=failRename(t,dir,'previous')
  assert.throws(()=>s.restore('previous',ticket),err=>{
    assert.match(err.message,/备份切换未完成/)
    assert.match(err.cause.message,/simulated commit failure/)
    return true
  })
  fault.mock.restore()
  assert.equal(open().read().enabled,false)
  open().bind(key)
  open().preview('previous')
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'previous.json'))).rev,current.rev)
})
test('从自动备份或快照恢复再启用，不消耗恢复前的版本',t=>{
  for(const name of ['snapshot','previous']){
    const {s,dir,open,current}=threeVersions(t)
    s.restore(name,s.preview(name).ticket)
    assert.throws(()=>s.bind(key+'1'))
    const b=open().bind(key)
    assert.equal(b.enabled,true)
    assert.equal(b.recall,false)
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'previous.json'))).rev,current.rev)
    assert.throws(()=>s.restore(name,'stale'))
    assert.equal(s.restore('previous',s.preview('previous').ticket).enabled,false)
  }
})
test('超容活动册可预览健康快照，恢复前检查变化并保全损坏文件',t=>{
  const {s,dir}=threeVersions(t)
  const file=path.join(dir,'book.json')
  fs.writeFileSync(file,'x'.repeat(4*1024*1024+71))
  assert.throws(()=>s.read(),/容量/)
  const before=s.preview('snapshot')
  fs.appendFileSync(file,'!')
  assert.throws(()=>s.restore('snapshot',before.ticket),/预览/)
  const data=fs.readFileSync(file)
  assert.equal(s.restore('snapshot',s.preview('snapshot').ticket).enabled,false)
  assert.deepEqual(fs.readFileSync(path.join(dir,'damaged.json')),data)
  assert.equal(s.read().recall,false)
  fs.writeFileSync(path.join(dir,'snapshot.json'),data)
  assert.throws(()=>s.preview('snapshot'),/容量/)
})
test('已有损坏副本不会被再次恢复覆盖，拒绝从非普通文件恢复',t=>{
  const {s,dir}=threeVersions(t)
  const file=path.join(dir,'book.json')
  const damaged=path.join(dir,'damaged.json')
  fs.writeFileSync(file,'{')
  fs.writeFileSync(damaged,'old')
  assert.throws(()=>s.restore('snapshot',s.preview('snapshot').ticket))
  assert.equal(fs.readFileSync(damaged,'utf8'),'old')
  assert.equal(fs.readFileSync(file,'utf8'),'{')
  fs.unlinkSync(file)
  fs.mkdirSync(file)
  assert.throws(()=>s.preview('snapshot'))
})
test('普通修改可以赋值为假，恢复流程遇到无关的暂存册拒绝覆盖',t=>{
  const {s,dir,current}=threeVersions(t)
  const next=s.write(current.rev,b=>b.enabled=false)
  assert.equal(s.read().enabled,false)
  const previous=path.join(dir,'previous.json')
  const contents=fs.readFileSync(previous)
  // Ordinary writes now also stage the prior revision. Use an older, unrelated
  // snapshot here, not a byte-for-byte copy of the legitimate rollback target.
  fs.copyFileSync(path.join(dir,'snapshot.json'),path.join(dir,'rollback.json'))
  assert.throws(()=>s.preview('previous'),/恢复中的备份/)
  assert.equal(s.read().rev,next.rev)
  assert.deepEqual(fs.readFileSync(previous),contents)
})

test('恢复后普通保存中断不会消耗回退版，再次写入能正常轮换',t=>{
  const {s,dir,open,current}=threeVersions(t)
  s.restore('snapshot',s.preview('snapshot').ticket)
  const enabled=s.bind(key)
  const before=s.preview('previous')
  const fault=failRename(t,dir,'book')
  assert.throws(()=>s.write(enabled.rev,b=>{b.recall=true}),/simulated commit failure/)
  fault.mock.restore()
  assert.equal(open().read().rev,enabled.rev)
  assert.equal(open().preview('previous').ticket,before.ticket)
  const prev=()=>JSON.parse(fs.readFileSync(path.join(dir,'previous.json'),'utf8')).rev
  assert.equal(prev(),current.rev)
  open().write(enabled.rev,b=>{b.recall=true})
  assert.equal(prev(),enabled.rev)
})
test('普通写入已提交但备份轮换中断，重开后能预览并恢复',t=>{
  const {s,dir,open,current}=threeVersions(t)
  const fault=failRename(t,dir,'previous')
  assert.throws(()=>s.write(current.rev,b=>{b.recall=true}))
  fault.mock.restore()
  assert.equal(open().read().recall,true)
  const backup=open().preview('previous')
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'previous.json'))).rev,current.rev)
  assert.equal(open().restore('previous',backup.ticket).recall,false)
})
test('已有损坏副本必须移走原件，只复制时仍保留两份文件',t=>{
  const {s,dir}=threeVersions(t)
  const bad=path.join(dir,'damaged.json')
  const file=path.join(dir,'book.json')
  fs.writeFileSync(file,'broken')
  fs.writeFileSync(bad,'earlier')
  fs.copyFileSync(bad,path.join(dir,'saved'))
  const {ticket}=s.preview('snapshot')
  assert.throws(()=>s.restore('snapshot',ticket),/移走/)
  assert.equal(fs.readFileSync(file,'utf8'),'broken')
  assert.equal(fs.readFileSync(bad,'utf8'),'earlier')
  fs.renameSync(bad,path.join(dir,'moved'))
  assert.equal(s.restore('snapshot',ticket).enabled,false)
  assert.equal(fs.readFileSync(bad,'utf8'),'broken')
  assert.equal(fs.readFileSync(path.join(dir,'moved'),'utf8'),'earlier')
})
test('损坏原册回退也失败时保留两个原因，外层提示不含底层路径',t=>{
  const {s,dir}=threeVersions(t)
  fs.writeFileSync(path.join(dir,'book.json'),'{')
  const {ticket}=s.preview('snapshot')
  const rename=fs.renameSync
  const fault=t.mock.method(fs,'renameSync',(a,b)=>{
    if(b===path.join(dir,'book.json')) {
      const rollback=a.endsWith('damaged.json')
      throw Object.assign(new Error(rollback?'rollback path':'write path'),{code:rollback?'EBUSY':'ENOSPC'})
    }
    return rename(a,b)
  })
  assert.throws(()=>s.restore('snapshot',ticket),err=>{
    assert.match(err.message,/写入.*回退.*损坏副本/)
    assert.match(err.message,/空间不足.*占用/)
    assert.doesNotMatch(err.message,/path/)
    assert.deepEqual(err.errors.map(e=>e.message),['write path','rollback path'])
    return true
  })
  fault.mock.restore()
  assert.equal(fs.readFileSync(path.join(dir,'damaged.json'),'utf8'),'{')
  assert.equal(s.restore('snapshot',s.preview('snapshot').ticket).enabled,false)
})

function interrupted(t,target='previous',damage='{') {
  const env=threeVersions(t), {s,dir,current}=env
  const fail=failRename(t,dir,target)
  assert.throws(()=>s.write(current.rev,b=>{ b.recall=true }))
  fail.mock.restore()
  const file=n=>path.join(dir,n+'.json')
  const pending=fs.readFileSync(file('rollback'))
  if(damage===null) fs.unlinkSync(file('book'))
  else fs.writeFileSync(file('book'),damage)
  return {...env,file,pending}
}

test('轮换中断后原册损坏或缺失，预览只读，确认后保全两份原件并可重新写入',t=>{
  for(const target of ['previous','book']) for(const damage of ['{',null,'x'.repeat(4*1024*1024+71)]) {
    for(const name of ['snapshot','previous']) {
      const {open,file,pending,current}=interrupted(t,target,damage)
      const source=fs.readFileSync(file(name))
      assert.throws(()=>open().bind(key))
      assert.throws(()=>open().write(current.rev,b=>{ b.recall=false }))
      const {ticket}=open().preview(name)
      assert.deepEqual(fs.readFileSync(file('rollback')),pending)
      assert.equal(fs.existsSync(file('interrupted')),false)
      assert.equal(fs.existsSync(file('damaged')),false)
      const b=open().restore(name,ticket)
      assert.equal(b.enabled,false)
      assert.equal(b.recall,false)
      assert.equal(b.binding,current.binding)
      assert.deepEqual(fs.readFileSync(file(name)),source)
      assert.throws(()=>open().restore(name,ticket))
      const enabled=open().bind(key)
      open().write(enabled.rev,x=>{ x.recall=true })
      assert.equal(open().read().recall,true)
      assert.equal(fs.existsSync(file('rollback')),false)
      assert.deepEqual(fs.readFileSync(file('interrupted')),pending)
      if(damage===null) assert.equal(fs.existsSync(file('damaged')),false)
      else assert.equal(fs.readFileSync(file('damaged'),'utf8'),damage)
    }
  }
})

test('预览凭据覆盖暂存册，禁止跨册或覆盖旧保全文件',t=>{
  const {s,file,pending}=interrupted(t)
  const {ticket}=s.preview('snapshot')
  fs.copyFileSync(file('previous'),file('rollback'))
  assert.throws(()=>s.restore('snapshot',ticket),/预览/)
  const other=setup(t).open().bind('qq:private:22002')
  fs.writeFileSync(file('rollback'),JSON.stringify(other))
  assert.throws(()=>s.preview('snapshot'),/跨册/)
  fs.writeFileSync(file('rollback'),pending)
  fs.writeFileSync(file('interrupted'),'earlier')
  assert.throws(()=>s.restore('snapshot',s.preview('snapshot').ticket),/移走/)
  assert.equal(fs.readFileSync(file('interrupted'),'utf8'),'earlier')
  assert.deepEqual(fs.readFileSync(file('rollback')),pending)
  assert.equal(fs.readFileSync(file('book'),'utf8'),'{')
  assert.equal(fs.existsSync(file('damaged')),false)
})

test('暂存册无法解析时只保全原始字节，写入失败可重新预览恢复',t=>{
  const {s,file}=interrupted(t)
  const broken=Buffer.from([0xff,0xfe,0x41])
  fs.writeFileSync(file('rollback'),broken)
  const {ticket}=s.preview('previous')
  const fail=failRename(t,path.dirname(file('book')),'book')
  assert.throws(()=>s.restore('previous',ticket))
  fail.mock.restore()
  assert.ok(fs.existsSync(file('book')) || fs.existsSync(file('damaged')))
  assert.ok(fs.existsSync(file('rollback')) || fs.existsSync(file('interrupted')))
  assert.equal(s.restore('previous',s.preview('previous').ticket).enabled,false)
  assert.deepEqual(fs.readFileSync(file('interrupted')),broken)
  assert.equal(fs.readFileSync(file('damaged'),'utf8'),'{')
})

test('确认前任一文件变化都需重新预览，拒绝不规则的暂存文件',t=>{
  for(const changed of ['book','previous','rollback']){
    const {file,s}=interrupted(t)
    const preview=s.preview('previous')
    assert.equal(preview.pending,true)
    fs.appendFileSync(file(changed),' ')
    assert.throws(()=>s.restore('previous',preview.ticket),/预览/)
    assert.equal(fs.existsSync(file('damaged')),false)
    assert.equal(fs.existsSync(file('interrupted')),false)
  }
  const {file,s}=interrupted(t)
  fs.renameSync(file('rollback'),file('saved'))
  fs.mkdirSync(file('rollback'))
  assert.throws(()=>s.preview('previous'),/存储位置异常/)
})

test('保全暂存册后意外退出，重试仍核对绑定，禁止把残存副本当空册',t=>{
  const {file,s}=interrupted(t,'previous',null)
  fs.renameSync(file('rollback'),file('interrupted'))
  const other=setup(t).open().bind('qq:private:22002')
  fs.writeFileSync(file('snapshot'),JSON.stringify(other))
  assert.throws(()=>s.preview('snapshot'),/跨册/)
  fs.renameSync(file('snapshot'),file('old'))
  fs.renameSync(file('previous'),file('before'))
  assert.throws(()=>s.bind(key),/缺失/)
  fs.renameSync(file('before'),file('previous'))
  assert.equal(s.restore('previous',s.preview('previous').ticket).enabled,false)
})

function brokenStage(t,bytes=Buffer.from([0xff,0x7b,0x00])) {
  const env=threeVersions(t)
  const file=n=>path.join(env.dir,n+'.json')
  const read=n=>fs.readFileSync(file(n))
  fs.writeFileSync(file('rollback'),bytes)
  return {...env,file,read,bytes}
}
test('健康原册旁的损坏暂存册只在确认恢复时移走，原册仍可回退',t=>{
  for(const bytes of [Buffer.from('{'),Buffer.from('{"schema":1}'),Buffer.alloc(4*1024*1024+71)]) {
    for(const name of ['snapshot','previous']) {
      const {s,open,file,read,current}=brokenStage(t,bytes)
      const original=read('book'), source=read(name)
      for(const op of [()=>s.bind(key),()=>s.backup(current.rev),()=>s.write(current.rev,b=>{b.enabled=false})]) {
        assert.throws(op)
      }
      const preview=open().preview(name)
      assert.equal(preview.pending,true)
      assert.equal(preview.canIsolate,true)
      assert.deepEqual(read('book'),original)
      assert.deepEqual(read('rollback'),bytes)
      assert.deepEqual(read(name),source)
      assert.equal(fs.existsSync(file('interrupted')),false)
      const b=open().restore(name,preview.ticket)
      assert.equal(b.enabled,false)
      assert.equal(b.recall,false)
      assert.equal(b.binding,current.binding)
      assert.deepEqual(read('interrupted'),bytes)
      assert.deepEqual(read('previous'),original)
      assert.equal(fs.existsSync(file('rollback')),false)
      assert.equal(fs.existsSync(file('damaged')),false)
      assert.throws(()=>s.restore(name,preview.ticket))
      const resumed=s.bind(key)
      assert.deepEqual(read('previous'),original)
      assert.ok(s.write(resumed.rev,x=>{x.recall=true}).recall)
      assert.deepEqual(read('interrupted'),bytes)
    }
  }
})
test('首次写入没有旧备份也能单独隔离，保留当前册的原始字节和开关',t=>{
  for(const first of [true,false]) {
    const {s,open,read,file,bytes}=brokenStage(t)
    if(first) for(const name of ['snapshot','previous']) fs.unlinkSync(file(name))
    const names=first?['book']:['book','previous','snapshot']
    const prior=names.map(read)
    const info=s.preview('current')
    assert.ok(info.ticket)
    assert.equal(info.count,0)
    assert.deepEqual(read('rollback'),bytes)
    assert.throws(()=>s.restore('current',info.ticket))
    assert.throws(()=>s.isolate('invalid'))
    const kept=open().isolate(info.ticket)
    assert.deepEqual(kept,JSON.parse(prior[0]))
    assert.deepEqual(names.map(read),prior)
    assert.deepEqual(read('interrupted'),bytes)
    assert.throws(()=>s.isolate(info.ticket))
    if(first) for(const name of ['snapshot','previous']) assert.equal(fs.existsSync(file(name)),false)
    assert.equal(s.write(kept.rev,b=>{b.enabled=false}).enabled,false)
  }
})
test('隔离和恢复的确认不能互换，文件变化、跨册或目标已占用时不覆盖',t=>{
  for(const op of ['isolate','restore']) for(const changed of ['book','rollback','interrupted','ticket','valid']) {
    const {s,read,file}=brokenStage(t)
    const keep=s.preview('current'), restore=s.preview('snapshot')
    if(changed==='book'||changed==='rollback') fs.appendFileSync(file(changed),' ')
    if(changed==='interrupted') fs.writeFileSync(file('interrupted'),'old')
    if(changed==='valid') fs.copyFileSync(file('previous'),file('rollback'))
    const before=['book','previous','rollback','snapshot'].map(read)
    if(op==='isolate') assert.throws(()=>s.isolate(changed==='ticket'?restore.ticket:keep.ticket))
    else assert.throws(()=>s.restore('snapshot',changed==='ticket'?keep.ticket:restore.ticket))
    assert.deepEqual(['book','previous','rollback','snapshot'].map(read),before)
    if(changed==='interrupted') assert.equal(read('interrupted').toString(),'old')
    else assert.equal(fs.existsSync(file('interrupted')),false)
  }
  const {s,file}=brokenStage(t)
  const foreign=setup(t).open().bind('qq:private:22002')
  fs.writeFileSync(file('snapshot'),JSON.stringify(foreign))
  assert.throws(()=>s.preview('snapshot'),/跨册/)
})
test('正常轮换、无关的有效暂存册、不可读原册和非普通文件均不可单独隔离',t=>{
  for(const which of ['none','previous','snapshot','invalidBook','directory']) {
    const {s,file,read}=brokenStage(t)
    if(which==='invalidBook') fs.writeFileSync(file('book'),'{')
    else if(which==='none'||which==='directory') {
      fs.unlinkSync(file('rollback'))
      if(which==='directory') fs.mkdirSync(file('rollback'))
    } else fs.copyFileSync(file(which),file('rollback'))
    assert.throws(()=>s.preview('current'))
    assert.throws(()=>s.isolate('invented'))
    assert.equal(fs.existsSync(file('interrupted')),false)
    if(which==='directory') assert.throws(()=>s.preview('snapshot'),/存储位置/)
    if(which==='previous'||which==='snapshot') assert.deepEqual(read('rollback'),read(which))
  }
})
test('隔离或恢复期间改名失败，原册、暂存原件和原回退版仍在',t=>{
  for(const target of ['interrupted','rollback','book','previous']) {
    const {s,dir,open,read,file,bytes}=brokenStage(t)
    const original=read('book'), prior=read('previous')
    const {ticket}=s.preview('snapshot')
    const fault=failRename(t,dir,target)
    assert.throws(()=>s.restore('snapshot',ticket))
    fault.mock.restore()
    assert.deepEqual(read('previous'),prior)
    assert.deepEqual(read(target==='interrupted'?'rollback':'interrupted'),bytes)
    if(target!=='previous') assert.deepEqual(read('book'),original)
    else assert.equal(open().read().enabled,false)
    const retry=open().preview('snapshot')
    if(target!=='previous') assert.equal(open().restore('snapshot',retry.ticket).enabled,false)
    assert.deepEqual(read('interrupted'),bytes)
    assert.deepEqual(read('previous'),original)
    assert.equal(fs.existsSync(file('rollback')),false)
  }
})
