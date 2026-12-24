import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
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
test('两千页和一百五十条恰好可读写，再多一条也不替换原册和备份',t=>{
  const {open,dir}=setup(t)
  const s=open()
  const b=s.write(s.bind(key).rev,d=>{
    for(let i=0;i<2000;i++) d.pages.push({id:randomUUID(),created:1,lastRead:0,archived:false,kind:'音乐',
      title:'夜曲'+i,version:'',author:'',source:'',tags:[],notes:[]})
    d.pages[0].notes=Array.from({length:150},()=>({at:1,text:'雨天'}))
  })
  const images=()=>['book','previous'].map(x=>fs.readFileSync(path.join(dir,x+'.json')))
  const before=images()
  assert.equal(s.read().pages.length,2000)
  assert.equal(s.read().pages[0].notes.length,150)
  assert.throws(()=>s.write(b.rev,d=>d.pages[0].notes.push({at:2,text:'晴天'})))
  assert.throws(()=>s.write(b.rev,d=>d.pages.push({...d.pages[0],id:randomUUID()})))
  assert.deepEqual(images(),before)
})
test('第二版能保存有来源的文字，损坏的署名、回指和关系不能写入',async t=>{
  const {apply}=await import('../extensions/hakimi-scrapbook/book.mjs')
  const s=setup(t).open(), initial=s.bind(key)
  const b=s.write(initial.rev,d=>apply(d,{op:'add',title:'夜路',note:'灯亮了'},200,'cat'))
  assert.equal(s.read().pages[0].notes[0].by,'cat')
  for(const breakIt of [
    p=>p.notes[0].by='guest',p=>p.notes.push(p.notes[0]),p=>p.fold={scene:'未核实'},
    p=>p.notes[0].replyTo=p.notes[0].id,p=>p.gifts=[{from:p.id,reason:'',at:100,by:'cat'}],
    p=>p.access='maybe',p=>p.notes[0].quote='made-up'
  ]) assert.throws(()=>s.write(b.rev,d=>breakIt(d.pages[0])))
  assert.equal(s.read().rev,b.rev)
})
test('核验授权不能混用旧标记，手工、编辑或无来源批注不得携带新标记',async t=>{
  const {apply}=await import('../extensions/hakimi-scrapbook/book.mjs')
  const s=setup(t).open(), initial=s.bind(key)
  const b=s.write(initial.rev,d=>{
    d.schema=2
    d.recall=true
    d.grant={id:randomUUID(),active:true,at:1,verifiedQuote:{id:randomUUID(),since:2}}
    apply(d,{op:'add',title:'琴声',note:'窗外'},3,'cat',true)
  })
  for(const corrupt of [
    g=>{g.verifiedQuote.id='bad'},
    g=>{g.verifiedQuote.since=0},
    g=>{g.quote=randomUUID();g.since=3},
    (g,n)=>{n.verifiedQuote='bad'},
    (g,n)=>{n.verifiedQuote=g.verifiedQuote.id;n.by='owner'},
    (g,n)=>{n.verifiedQuote=g.verifiedQuote.id;n.edited=true},
    (g,n)=>{n.verifiedQuote=g.verifiedQuote.id;n.quote=randomUUID()},
    (g,n)=>{n.verifiedQuote=g.verifiedQuote.id;delete n.id;delete n.by;delete n.type}
  ]) assert.throws(()=>s.write(b.rev,d=>corrupt(d.grant,d.pages[0].notes[0])),/册页损坏/)
  assert.deepEqual(s.read(),b)
})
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
  const retry=open().preview('previous')
  assert.notEqual(retry.ticket,before.ticket)
  assert.throws(()=>open().restore('previous',before.ticket),/预览/)
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'previous.json'))).rev,saved.rev)
  assert.equal(open().restore('previous',retry.ticket).enabled,false)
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
test('普通修改可以赋值为假，暂存版本失配时拒绝自动切换和写入，预览不改文件',t=>{
  const {s,dir,current}=threeVersions(t)
  const next=s.write(current.rev,b=>b.enabled=false)
  assert.equal(s.read().enabled,false)
  const previous=path.join(dir,'previous.json')
  const contents=fs.readFileSync(previous)
  // Ordinary writes now also stage the prior revision. Use an older, unrelated
  // snapshot here, not a byte-for-byte copy of the legitimate rollback target.
  const pending=path.join(dir,'rollback.json')
  fs.copyFileSync(path.join(dir,'snapshot.json'),pending)
  const bytes=fs.readFileSync(pending)
  for(const op of [()=>s.bind(key),()=>s.backup(next.rev),()=>s.write(next.rev,b=>{b.enabled=true})]) {
    assert.throws(op,/恢复中的备份/)
  }
  const info=s.preview('previous')
  assert.equal(info.staged,false)
  assert.equal(info.canIsolate,true)
  assert.deepEqual(fs.readFileSync(pending),bytes)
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
  assert.notEqual(open().preview('previous').ticket,before.ticket)
  const prev=()=>JSON.parse(fs.readFileSync(path.join(dir,'previous.json'),'utf8')).rev
  assert.equal(prev(),current.rev)
  open().write(enabled.rev,b=>{b.recall=true})
  assert.equal(prev(),enabled.rev)
})
test('普通写入已提交但备份轮换中断，重开后能预览并恢复',t=>{
  const {s,dir,open,current,saved}=threeVersions(t)
  const fault=failRename(t,dir,'previous')
  assert.throws(()=>s.write(current.rev,b=>{b.recall=true}))
  fault.mock.restore()
  assert.equal(open().read().recall,true)
  const backup=open().preview('previous')
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'previous.json'))).rev,saved.rev)
  assert.equal(backup.at,current.updated)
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
      // Recovery after loss of the primary must not let an unscoped legacy
      // switch resurrect permissions. A normal edit still has to commit.
      assert.throws(()=>open().write(enabled.rev,x=>{ x.recall=true }))
      const next=open().write(enabled.rev,x=>{ x.dismissed=true })
      assert.notEqual(enabled.rev,next.rev)
      assert.equal(open().read().dismissed,true)
      assert.equal(open().read().recall,false)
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
test('正常轮换、不可读原册和非普通文件均不可单独隔离',t=>{
  for(const which of ['none','previous','book','invalidBook','directory']) {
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
    if(which==='previous'||which==='book') {
      assert.equal(s.hasDamagedStage(),false)
      assert.deepEqual(read('rollback'),read(which))
    }
  }
})
test('旧版、异册和同版本不同内容的暂存副本可单独隔离，原册与备份逐字节不变',t=>{
  for(const kind of ['old','foreign','diverged']) {
    const {s,open,file,read,current}=brokenStage(t)
    const copy=kind==='foreign' ? setup(t).open().bind('qq:private:22002') : {...current,recall:!current.recall}
    const stage=kind==='old' ? read('snapshot') : Buffer.from(JSON.stringify(copy))
    fs.writeFileSync(file('rollback'),stage)
    const originals=()=>['book','previous','snapshot'].map(read)
    const before=originals()
    assert.equal(s.hasDamagedStage(),true)
    assert.throws(()=>s.write(current.rev,b=>{b.enabled=false}),/恢复中的备份/)
    const {ticket}=s.preview('current')
    assert.deepEqual(read('rollback'),stage)
    assert.deepEqual(originals(),before)
    assert.deepEqual(open().isolate(ticket),current)
    assert.deepEqual(originals(),before)
    assert.deepEqual(read('interrupted'),stage)
    assert.equal(fs.existsSync(file('rollback')),false)
    assert.equal(s.hasDamagedStage(),false)
    assert.equal(s.write(current.rev,b=>{b.enabled=false}).enabled,false)
    assert.deepEqual(read('interrupted'),stage)
  }
})
test('异册暂存文件只能保全，恢复仅取指定的同册备份',t=>{
  for(const name of ['previous','snapshot']) {
    const foreign=JSON.stringify(setup(t).open().bind('qq:private:22002'))
    const {s,read,file,current}=brokenStage(t,Buffer.from(foreign))
    const original=read('book')
    const source=JSON.parse(read(name))
    source.pages.push({id:source.rev,kind:'影片',title:'渡口',tags:[],notes:[],author:'',version:'',
      source:'',created:1,lastRead:1,archived:false})
    fs.writeFileSync(file(name),foreign)
    assert.throws(()=>s.preview(name),/跨册/)
    fs.writeFileSync(file(name),JSON.stringify(source))
    const preview=s.preview(name)
    assert.equal(preview.count,1)
    assert.equal(preview.canIsolate,true)
    assert.equal(preview.staged,false)
    const b=s.restore(name,preview.ticket)
    assert.deepEqual(b.pages,source.pages)
    assert.equal(b.binding,current.binding)
    assert.equal(b.enabled,false)
    assert.equal(b.recall,false)
    assert.deepEqual(read('previous'),original)
    assert.equal(read('interrupted').toString(),foreign)
  }
})
test('失配副本在预览后发生变化或变回健康版本，旧确认不能隔离或恢复',t=>{
  for(const replacement of ['changed','healthy']) {
    const {s,read,file,current}=brokenStage(t)
    fs.copyFileSync(file('snapshot'),file('rollback'))
    const keep=s.preview('current'), restore=s.preview('previous')
    const next=replacement==='healthy'?current:{...current,enabled:false}
    fs.writeFileSync(file('rollback'),JSON.stringify(next))
    const images=()=>['book','previous','snapshot','rollback'].map(read)
    const before=images()
    assert.throws(()=>s.isolate(keep.ticket))
    assert.throws(()=>s.restore('previous',restore.ticket),/预览/)
    assert.deepEqual(images(),before)
    assert.equal(fs.existsSync(file('interrupted')),false)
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
    if(target==='previous') {
      assert.deepEqual(read('previous'),prior)
      assert.deepEqual(read('rollback'),original)
      open().bind(key)
    }
    assert.deepEqual(read('previous'),original)
    assert.equal(fs.existsSync(file('rollback')),false)
  }
})

// Model a failure immediately before or after the active book's commit point.
function healthyStage(t,target='previous') {
  const env=threeVersions(t), {s,dir,current}=env
  const file=n=>path.join(dir,n+'.json')
  const read=n=>fs.readFileSync(file(n))
  const images=()=>fs.readdirSync(dir).sort().map(n=>[n,fs.readFileSync(path.join(dir,n),'utf8')])
  const one=s.write(current.rev,b=>{
    b.pages.push({id:b.rev,kind:'音乐',title:'虚构片段',tags:[],notes:[],author:'',version:'',
      source:'',created:1,lastRead:1,archived:false})
  })
  const fault=failRename(t,dir,target)
  assert.throws(()=>s.write(one.rev,b=>{b.pages=[]}),/simulated commit failure|备份切换未完成/)
  fault.mock.restore()
  assert.equal(JSON.parse(read('rollback')).rev,one.rev)
  return {...env,file,read,images}
}
test('健康暂存册在提交前后均只读预览，重复查看和取消不切换任何副本',t=>{
  for(const target of ['previous','book']) {
    const {open,images}=healthyStage(t,target)
    const before=images()
    for(const name of ['previous','snapshot']) {
      const info=open().preview(name)
      assert.deepEqual(images(),before)
      assert.equal(info.count,Number(target==='previous' && name==='previous'))
      assert.equal(info.staged,target==='previous')
      assert.equal(info.canIsolate,false)
      assert.equal(info.pending,false)
      assert.deepEqual(open().preview(name),info)
      assert.deepEqual(images(),before)
    }
  }
})
test('手动快照缺失、损坏或属于另一册，预览失败也保留健康暂存册与旧备份',t=>{
  for(const target of ['previous','book']) for(const issue of ['missing','damaged','foreign']) {
    const {open,file,images}=healthyStage(t,target)
    if(issue==='missing') fs.unlinkSync(file('snapshot'))
    if(issue==='damaged') fs.writeFileSync(file('snapshot'),'{')
    if(issue==='foreign') fs.writeFileSync(file('snapshot'),JSON.stringify(setup(t).open().bind('qq:private:22002')))
    const before=images()
    assert.throws(()=>open().preview('snapshot'))
    assert.deepEqual(images(),before)
  }
})
test('确认后才切换健康暂存版，恢复所见来源，保留确认前的当前册',t=>{
  for(const target of ['previous','book']) for(const name of ['previous','snapshot']) {
    const {open,read,file,images}=healthyStage(t,target)
    const before=images(), original=read('book'), manual=read('snapshot')
    const info=open().preview(name)
    assert.throws(()=>open().restore(name==='previous'?'snapshot':'previous',info.ticket))
    assert.deepEqual(images(),before)
    const restored=open().restore(name,info.ticket)
    assert.equal(restored.pages.length,Number(target==='previous' && name==='previous'))
    assert.equal(restored.enabled,false)
    assert.equal(restored.recall,false)
    assert.deepEqual(read('previous'),original)
    assert.deepEqual(read('snapshot'),manual)
    assert.equal(fs.existsSync(file('interrupted')),false)
    assert.equal(fs.existsSync(file('rollback')),false)
    assert.throws(()=>open().restore(name,info.ticket))
  }
})
test('确认时重新核对暂存版、原册、旧自动备份和所选快照，拒绝过期确认',t=>{
  for(const name of ['previous','snapshot']) {
    for(const changed of ['book','rollback','previous',...(name==='snapshot'?['snapshot']:[])]) {
      const {open,file,images}=healthyStage(t)
      const {ticket}=open().preview(name)
      fs.appendFileSync(file(changed),' ')
      const before=images()
      assert.throws(()=>open().restore(name,ticket),/预览/)
      assert.deepEqual(images(),before)
    }
  }
})
test('没有旧自动备份时能直接查看暂存的上一版，正常写入仍可完成轮换',t=>{
  const {open,file,images,read}=healthyStage(t)
  fs.unlinkSync(file('previous'))
  const before=images(), prior=read('rollback')
  const info=open().preview('previous')
  assert.equal(info.count,1)
  assert.deepEqual(images(),before)
  const current=open().read()
  open().backup(current.rev)
  assert.deepEqual(read('previous'),prior)
  assert.equal(fs.existsSync(file('rollback')),false)
  assert.throws(()=>open().restore('previous',info.ticket),/预览/)
})
test('确认后切换失败可重试，提交原册失败仍能找回预览的上一版',t=>{
  for(const target of ['previous','rollback','book']) {
    const {open,dir,read,images}=healthyStage(t)
    const before=images(), original=read('book'), prior=read('rollback')
    const {ticket}=open().preview('previous')
    const fault=failRename(t,dir,target)
    assert.throws(()=>open().restore('previous',ticket))
    fault.mock.restore()
    assert.deepEqual(read('book'),original)
    if(target==='previous') assert.deepEqual(images(),before)
    else assert.deepEqual(read('previous'),prior)
    const retry=open().preview('previous')
    assert.equal(retry.count,1)
    assert.equal(open().restore('previous',retry.ticket).pages.length,1)
    assert.deepEqual(read('previous'),original)
  }
})
