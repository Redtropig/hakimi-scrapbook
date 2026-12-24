import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { fingerprint, storage } from '../extensions/hakimi-scrapbook/storage.mjs'
const api=await import('../extensions/hakimi-scrapbook/plugin.mjs').catch(e=>{
  if(e.code!=='ERR_MODULE_NOT_FOUND') throw e
  return {}
})

const key='qq:private:11001'
const owner={sessionKey:key,isOwner:true,userId:11001,kind:'private'}
const awake={sessionKey:key,isOwnerSession:true,recentUserText:'听歌',reason:'private'}
const sent={sessionKey:key,triggerIsOwner:true,triggerUserId:'11001'}
function app(t) {
  assert.equal(typeof api.createPlugin,'function','必须提供插件入口')
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'scrapbook-hooks-'))
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
  const home=path.join(temp,'plugin-sandbox-home')
  fs.mkdirSync(home)
  let time=Date.now()
  const p=api.createPlugin(home,()=>time)
  const view=()=>p.actions.view.run({})
  const action=(op,data={})=>p.actions.change.run({payload:{op,rev:view().rev,...data}})
  const start=(opts={})=>p.commands['/私藏']({...owner,args:'开启',...opts})
  const wake=(q,more={})=>{
    p.hooks.onMessage({...owner,text:q,rawText:q,...more})
    return p.hooks.onBeforeWake({...awake,unreadCount:1,recentUserText:q,...more})
  }
  // Simulate an earlier installation with the original, narrow recall grant.
  function legacy() {
    const db=storage(home)
    db.write(view().rev,b=>{b.recall=true; if(b.schema===2) b.legacy=true})
  }
  const send=(s,more={})=>p.hooks.onAfterReply({...sent,messages:[s],...more})
  function enable() { start(); wake('你好') }
  function chat(q,r) { const hint=wake(q); send(r); return hint }
  const dir=path.join(home,'hakimi-scrapbook')
  return {legacy,view,action,start,wake,send,enable,chat,p,dir,advance:ms=>{time+=ms}}
}
const demo={title:'松涛',author:'晚风',version:'录音室版',kind:'音乐',tags:['海边'],note:'我喜欢开场的短笛。'}
test('仅主人 QQ 私聊可绑定，需要明确指令及后续主人唤醒双重确认',t=>{
  const a=app(t)
  a.wake('听歌')
  assert.equal(a.view().bound,false)
  for(const opts of [{kind:'group'},{sessionKey:'private:11001'},{userId:0},{isOwner:false},{sessionKey:'wechat:private:11001'}]){
    a.start(opts)
    a.wake('好')
    assert.equal(a.view().bound,false)
  }
  a.start()
  a.wake('好',{isOwnerSession:false})
  assert.equal(a.view().bound,false)
  a.enable()
  assert.equal(a.view().bound,true)
  assert.equal(a.view().recall,false)
  a.start({sessionKey:'qq:private:22002',userId:22002})
  a.wake('看歌',{sessionKey:'qq:private:22002'})
  assert.deepEqual(a.wake('抽一页',{sessionKey:'qq:private:22002'}),{})
})
test('只有主人唤醒后可接收匹配的回复，超时、复用和错误来源不写入',t=>{
  const a=app(t);a.enable()
  for(const x of [{triggerIsOwner:false},{triggerIsOwner:undefined},{triggerUserId:'55005'},{sessionKey:'qq:group:11001'}]){
    a.wake('听歌');a.send('《潮汐》收进册子',x)
  }
  a.wake('看电影');a.advance(601000);a.send('《变奏》收进册子')
  assert.equal(a.view().pages.length,0)
  a.chat('要听《潮汐》吗','收进册子，贴个散步')
  a.send('《别的》收本子里')
  assert.deepEqual(a.view().pages.map(p=>p.title),['潮汐'])
  assert.deepEqual(a.view().pages[0].tags,['散步'])
  a.wake('听歌')
  a.wake('你好',{isOwnerSession:false})
  a.send('《错过》收本子里')
  assert.equal(a.view().pages.length,1)
})
test('追加不覆盖初见，重放去重，归档、撤销、编辑均能恢复',t=>{
  const a=app(t);a.enable()
  a.chat('听歌','《风铃》收进册子，贴个轻快。批注：第一句真巧')
  a.chat('听歌','《风铃》收进册子，贴个轻快。批注：第一句真巧')
  a.chat('再听《风铃》','给这页添一句：结尾也很巧')
  const [item]=a.view().pages
  assert.deepEqual(item.notes.map(n=>n.text),['第一句真巧','结尾也很巧'])
  a.chat('《风铃》','先压箱底')
  assert.ok(a.view().pages[0].archived)
  a.action('undo')
  assert.equal(a.view().pages[0].archived,false)
  a.action('edit',{id:item.id,title:'铃铛',source:'https://music.163.com/song?id=24',tags:[]})
  assert.equal(a.view().pages[0].source,'NCM:24')
  a.action('undo')
  assert.equal(a.view().pages[0].title,'风铃')
})
test('卡片回忆需独立授权，只带一个标题，不带批注、来源、作者或归档页',t=>{
  const a=app(t);a.enable()
  a.action('add',demo)
  assert.doesNotMatch(JSON.stringify(a.wake('翻翻私藏 海边')),/松涛/)
  a.legacy()
  const peek=a.wake('翻翻私藏 海边')
  assert.match(peek.extraPrompt,/松涛/)
  assert.doesNotMatch(peek.extraPrompt,/短笛|晚风/)
  for(const x of [{sessionKey:'qq:group:11001'},{sessionKey:'bili-roam'},{isOwnerSession:false},{sessionKey:'qq:private:99009'}]){
    assert.deepEqual(a.wake('翻翻私藏 海边',x),{})
  }
  a.action('archive',{id:a.view().pages[0].id})
  assert.doesNotMatch(JSON.stringify(a.wake('翻翻私藏 海边')),/松涛/)
  assert.equal(a.action('draw').selected,undefined)
})
test('两版冲突不自动写，下一次普通唤醒才提示，二选一能精确落笔',t=>{
  const a=app(t);a.enable();a.legacy()
  a.action('add',demo)
  a.action('add',{...demo,version:'现场版',note:''})
  a.chat('最近又听到《松涛》','给这页添一句：喜欢这个间奏')
  assert.equal(a.view().pages.flatMap(p=>p.notes).length,1)
  const h=a.wake('刚才的呢')
  assert.match(h.extraPrompt,/现场版/)
  a.send('后者')
  assert.equal(a.view().pages.find(p=>p.version==='现场版').notes[0].text,'喜欢这个间奏')
})
test('备份可预览，恢复须确认，暂停时拒绝写入，重新开启不自动恢复回忆',t=>{
  const a=app(t);a.enable()
  a.action('add',demo)
  a.legacy()
  a.action('backup')
  const peek=a.p.actions.preview.run({payload:{name:'snapshot'}})
  a.action('add',{title:'牧歌'})
  assert.throws(()=>a.action('recover',{name:'snapshot',ticket:peek.ticket}))
  const fresh=a.p.actions.preview.run({payload:{name:'snapshot'}})
  a.action('recover',{name:'snapshot',ticket:fresh.ticket})
  a.chat('听歌','《别处》收本子里')
  assert.equal(a.view().enabled,false)
  a.enable()
  assert.equal(a.view().pages.length,1)
  assert.equal(a.view().recall,false)
})
test('页面身份冲突或危险链接不能偷偷改掉原卡片',t=>{
  const a=app(t);a.enable()
  a.action('add',demo)
  const id=a.view().pages[0].id
  assert.throws(()=>a.action('edit',{id,source:'file:///tmp/note'}))
  assert.throws(()=>a.action('add',demo))
  assert.throws(()=>a.action('add',{title:'<svg onload="bad">'}))
  assert.throws(()=>a.action('edit',{id,title:'其他',rev:'old'}))
  assert.equal(a.view().pages[0].title,'松涛')
})

test('在同一对话中刚翻出的页可接着写，超时或换话题不串页',t=>{
  const a=app(t);a.enable();a.action('add',demo);a.legacy()
  a.chat('翻翻私藏 海边','开头的笛子很好听')
  a.chat('这页有什么新感受','给这页添一句：中间的贝斯好低')
  assert.equal(a.view().pages[0].notes.length,2)
  a.advance(601000)
  a.chat('刚才那页','给这页添一句：可能是别的歌')
  assert.equal(a.view().pages[0].notes.length,2)
})
test('同一首歌的新版本没有明确指名时不改变旧页，含未公开提示的多条发言全部跳过',t=>{
  const a=app(t);a.enable()
  a.wake('听歌')
  a.send('',{messages:['这是个没有发过的小样','《云帆》收进册子']})
  assert.equal(a.view().pages.length,0)
  a.wake('听歌')
  a.send('',{messages:['《纸船》和《沙丘》','收进册子']})
  assert.equal(a.view().pages.length,0)
})
test('新版本的自述不会被本轮的原版提示覆盖，归档不经澄清泄露',t=>{
  const a=app(t);a.enable();a.action('add',demo);a.legacy()
  a.chat('《松涛》','《松涛》现场版，收进册子')
  assert.equal(a.view().pages.length,2)
  const id=a.view().pages.find(p=>p.version==='现场版').id
  a.action('archive',{id})
  a.chat('《松涛》','《松涛》补一笔：喜欢琶音')
  assert.doesNotMatch(JSON.stringify(a.wake('继续')),/现场版/)
})
test('从面板改正一条错字可撤销，不影响原有落笔时间',t=>{
  const a=app(t);a.enable()
  const item=a.action('add',demo).pages[0]
  const next=a.action('correct',{id:item.id,index:0,note:'开头的长笛。'})
  assert.equal(next.pages[0].notes[0].text,'开头的长笛。')
  assert.equal(next.pages[0].notes[0].at,item.notes[0].at)
  assert.equal(a.action('undo').pages[0].notes[0].text,demo.note)
})

const titleBubble='《海边的树》收进册子，贴个初夏。'
const noteBubble='批注：低音像脚下的潮声。'
test('只有损坏暂存册提示隔离，隔离不改书页、撤销或回忆，不接旧批注',t=>{
  const a=app(t);a.enable()
  a.legacy()
  a.chat('听歌',titleBubble)
  const original=a.view()
  assert.ok(!original.canIsolate)
  const file=path.join(a.dir,'rollback.json')
  fs.writeFileSync(file,'{')
  assert.equal(a.view().canIsolate,true)
  const peek=a.p.actions.preview.run({payload:{name:'current'}})
  assert.equal(peek.count,1)
  assert.throws(()=>a.action('isolate',{ticket:'bad'}))
  assert.equal(fs.readFileSync(file,'utf8'),'{')
  const result=a.action('isolate',{ticket:peek.ticket})
  assert.equal(result.rev,original.rev)
  assert.ok(result.enabled && result.recall && result.canUndo)
  a.send(noteBubble)
  assert.deepEqual(a.view(),original)
  assert.equal(a.action('undo').pages.length,0)
})
test('备份仍无法切换时放弃分条批注，恢复后不重放、不缓存聊天',t=>{
  const a=app(t);a.enable()
  const rename=fs.renameSync
  const fault=t.mock.method(fs,'renameSync',(src,dst)=>{
    if(dst===path.join(a.dir,'previous.json')) throw new Error('simulated busy disk')
    return rename(src,dst)
  })
  a.chat('听歌',titleBubble)
  a.send(noteBubble)
  fault.mock.restore()
  assert.equal(a.view().problem,true)
  a.p.actions.preview.run({payload:{name:'previous'}})
  a.send(noteBubble)
  assert.equal(a.view().pages[0].notes.length,0)
  for(const name of fs.readdirSync(a.dir)) {
    assert.doesNotMatch(fs.readFileSync(path.join(a.dir,name),'utf8'),/低音像脚下的潮声/)
  }
})
function splitAtFault(t,a,name='previous') {
  const rename=fs.renameSync
  const failure=t.mock.method(fs,'renameSync',(src,dst)=>{
    if(dst===path.join(a.dir,name+'.json')) throw new Error('simulated rename failure')
    rename(src,dst)
  })
  a.chat('听歌',titleBubble)
  failure.mock.restore()
  assert.ok(a.view().problem)
}
test('收藏已提交但备份切换暂时失败，仍可接紧邻的批注并整体撤销',t=>{
  for(const existing of [true,false]) {
    const a=app(t);a.enable()
    if(existing) a.action('add',{title:'海边的树',note:'初见'})
    const before=a.view().pages
    splitAtFault(t,a)
    assert.equal(a.view().pages.length,1)
    if(existing) a.p.actions.preview.run({payload:{name:'previous'}})
    a.advance(5000)
    a.send(noteBubble)
    a.send(noteBubble)
    const notes=a.view().pages[0].notes.map(n=>n.text)
    assert.deepEqual(notes,existing?['初见','低音像脚下的潮声。']:['低音像脚下的潮声。'])
    assert.deepEqual(a.action('undo').pages,before)
  }
})
test('备份故障不放宽五秒、身份、会话和版本限制，收藏未提交时不补记',t=>{
  const first=app(t);first.enable()
  first.action('add',{title:'海边的树'})
  splitAtFault(t,first,'book')
  first.send(noteBubble)
  assert.equal(first.view().pages[0].notes.length,0)
  for(const interrupt of [
    a=>a.advance(5001),a=>a.wake('新的话题'),a=>a.wake('路过',{sessionKey:'qq:group:22002',isOwnerSession:false}),
    a=>a.send(noteBubble,{triggerUserId:'22002'}),a=>a.send('嗯'),a=>a.action('pause')
  ]){
    const a=app(t);a.enable()
    splitAtFault(t,a)
    interrupt(a)
    a.send(noteBubble)
    assert.equal(a.view().pages[0].notes.length,0)
  }
})
test('同一次回调里的两条气泡能得到一页完整手记',t=>{
  const a=app(t);a.enable()
  a.wake('听歌')
  a.send('',{messages:[titleBubble,noteBubble]})
  const [item]=a.view().pages
  assert.deepEqual(item.notes.map(n=>n.text),['低音像脚下的潮声。'])
  assert.equal(a.action('undo').pages.length,0)
})
test('首条快返和后续气泡分开回调时，批注只接一次且保留原撤销边界',t=>{
  const a=app(t);a.enable()
  a.chat('听歌',titleBubble)
  a.advance(4800)
  a.send(noteBubble)
  a.send(noteBubble)
  const b=a.view()
  assert.equal(b.pages.length,1)
  assert.deepEqual(b.pages[0].notes.map(n=>n.text),['低音像脚下的潮声。'])
  assert.equal(a.action('undo').pages.length,0)
})
test('已有作品分气泡补记后，一次撤销还原此前的批注与心情签',t=>{
  const a=app(t);a.enable()
  const before=a.action('add',{title:'海边的树',note:'最早的感受',tags:['晨光']})
  a.chat('听歌',titleBubble)
  a.send(noteBubble)
  assert.equal(a.view().pages[0].notes.length,2)
  assert.deepEqual(a.action('undo').pages,before.pages)
})
test('超时、插话、换会话、错身份、页面改动或不安全的内容不能接到前页',t=>{
  const a=app(t);a.enable()
  for(const f of [
    ()=>a.advance(5001),()=>a.wake('再听一首'),()=>a.send('嗯嗯'),
    ()=>a.send(noteBubble,{sessionKey:'qq:group:11001'}),
    ()=>a.send(noteBubble,{triggerIsOwner:false}),()=>a.send(noteBubble,{triggerUserId:'22002'}),
    ()=>a.action('recall',{value:false}),()=>a.send('批注：未发布的录音'),
    ()=>a.send('批注：同学的邮箱 fake@example.invalid'),()=>a.send('批注：给《另一首》写的短评'),
    ()=>a.send('',{messages:[noteBubble,'转发一下']})
  ]) {
    a.advance(180000)
    a.chat('听歌',titleBubble)
    f()
    a.send(noteBubble)
    assert.equal(a.view().pages[0].notes.length,0)
  }
})
test('原始单条已有批注不能再接第二条，普通闲聊也不当作批注',t=>{
  const a=app(t);a.enable()
  a.chat('聊音乐',titleBubble+'批注：先留一句。')
  a.send(noteBubble)
  assert.deepEqual(a.view().pages[0].notes.map(n=>n.text),['先留一句。'])
})

test('后续气泡里的拒绝记录提示与当前批次采用同一规则',t=>{
  const a=app(t);a.enable()
  a.chat('听歌',titleBubble)
  a.send('批注：不要保存这句话')
  assert.equal(a.view().pages[0].notes.length,0)
})

test('撤销只释放该次聊天操作，新唤醒可重试，无新唤醒的旧回调不能重放',t=>{
  const a=app(t);a.enable()
  const first='《夏风》收进册子。批注：尾奏'
  const add='给《夏风》添一句：前奏'
  a.chat('听歌',first)
  a.chat('听歌',first)
  assert.equal(a.view().pages[0].notes.length,1)
  a.chat('听歌',add)
  a.action('undo')
  a.send(add)
  a.chat('听歌',first)
  assert.equal(a.view().pages[0].notes.length,1)
  a.chat('听歌',add)
  assert.equal(a.view().pages[0].notes.length,2)
  a.chat('听歌',titleBubble)
  a.send(noteBubble)
  a.action('undo')
  a.send(titleBubble)
  a.send(noteBubble)
  assert.equal(a.view().pages.length,1)
  a.chat('听歌',titleBubble)
  a.send(noteBubble)
  assert.equal(a.view().pages[1].notes.length,1)
})
test('重名且版本不足以区分时放弃澄清，不用作者代替版本或猜选书页',t=>{
  for(const versions of [['',''],['现场版','现场版'],['Ａ版','a版']]){
    const a=app(t);a.enable()
    a.legacy()
    for(const [i,author] of ['暮春','知秋'].entries()) a.action('add',{title:'微光',author,version:versions[i]})
    a.chat('听《微光》','给这页添一句：尾奏很好听')
    assert.doesNotMatch(JSON.stringify(a.wake('刚才的呢')),/暮春|知秋|前者|后者/)
    a.send('前者')
    assert.deepEqual(a.view().pages.map(p=>p.notes.length),[0,0])
  }
})
test('单页缺版本时仅提供版本和占位词，不向模型透露作者、批注或来源',t=>{
  const a=app(t);a.enable()
  a.legacy()
  a.action('add',{title:'微光',author:'暮春',source:'NCM:1234'})
  a.action('add',{title:'微光',author:'知秋',version:'现场版'})
  for(const choice of ['前者','后者','后者']){
    a.chat('听《微光》','给这页添一句：尾奏很好听')
    const prompt=a.wake('刚才的呢').extraPrompt
    assert.match(prompt,/未标版本.*现场版/)
    assert.doesNotMatch(prompt,/暮春|知秋|尾奏|1234/)
    a.send(choice)
  }
  assert.deepEqual(a.view().pages.map(p=>p.notes.length),[1,1])
})
test('恢复提交后若轮换失败，恢复前的旧开启请求不能解除暂停',t=>{
  const a=app(t);a.enable();a.action('backup')
  a.action('add',demo)
  a.legacy()
  a.start()
  const name='snapshot'
  const {ticket}=a.p.actions.preview.run({payload:{name}})
  const rename=fs.renameSync
  const fault=t.mock.method(fs,'renameSync',(src,dest)=>{
    if(dest===path.join(a.dir,'previous.json')) throw new Error('internal path')
    return rename(src,dest)
  })
  assert.throws(()=>a.action('recover',{name,ticket}))
  fault.mock.restore()
  assert.equal(a.view().enabled,false)
  a.wake('你好')
  assert.equal(a.view().enabled,false)
  a.enable()
  assert.equal(a.view().enabled,true)
  assert.equal(a.view().recall,false)
  assert.equal(a.p.actions.preview.run({payload:{name:'previous'}}).count,1)
})
test('旧版无页面编号的去重记录在两分钟内生效，过期后允许再次批注',t=>{
  const a=app(t);a.enable()
  const line='《风铃》收进册子，贴个轻快。批注：前奏'
  a.chat('听歌',line)
  const f=path.join(a.dir,'book.json')
  const b=JSON.parse(fs.readFileSync(f))
  delete b.rollbackRev
  delete b.undo.chatKey
  b.seen[0].key=fingerprint(b,['add','风铃','','','前奏',['轻快']])
  fs.writeFileSync(f,JSON.stringify(b))
  a.advance(119999)
  a.chat('听歌',line)
  assert.equal(a.view().pages[0].notes.length,1)
  a.advance(1)
  a.chat('听歌',line)
  assert.equal(a.view().pages[0].notes.length,2)
})

// A valid old-format book at the byte boundary. Use real notes, no padding fields.
function fullBook(t,modern=false) {
  const a=app(t);a.enable();a.action('add',demo)
  if(!modern) a.legacy()
  const f=path.join(a.dir,'book.json')
  const b=JSON.parse(fs.readFileSync(f))
  delete b.rollbackRev
  if(!modern){
    b.schema=1
    delete b.last
    delete b.fresh
    delete b.legacy
    delete b.pages[0].by
    b.pages[0].notes=b.pages[0].notes.map(({at,text})=>({at,text}))
  }
  for(let i=0;i<70;i++) {
    b.pages.push({...b.pages[0],id:randomUUID(),title:'练习曲'+i,
      notes:Array.from({length:120},()=>({at:b.updated,text:'弦'}))})
  }
  const max=4*1024*1024
  let left=max-Buffer.byteLength(JSON.stringify(b))
  for(const p of b.pages.slice(1)) for(const n of p.notes) {
    const add=Math.min(left,477)
    n.text='弦'.repeat(1+Math.floor(add/3))+'a'.repeat(add%3)
    left-=add
  }
  fs.writeFileSync(f,JSON.stringify(b))
  assert.equal(fs.statSync(f).size,max)
  assert.equal(a.view().pages.length,71)
  return a
}
test('旧册恰好四兆时允许在面板关闭回忆、暂停，也可由主人指令暂停',t=>{
  const a=fullBook(t)
  assert.equal(a.action('recall',{value:false}).recall,false)
  assert.equal(a.action('pause').enabled,false)
  a.enable()
  a.legacy()
  a.start({args:'暂停'})
  assert.equal(a.view().enabled,false)
  assert.equal(a.view().recall,false)
  assert.deepEqual(a.wake('翻翻私藏'),{})
  assert.equal(a.view().pages.length,71)
})
test('满册快照能恢复、回退和再次恢复，超限编辑不会动原册和回退版',t=>{
  const a=fullBook(t)
  const preview=name=>a.p.actions.preview.run({payload:{name}})
  const restore=name=>a.action('recover',{name,ticket:preview(name).ticket})
  a.action('backup')
  a.action('undo')
  const restored=restore('snapshot')
  assert.equal(restored.pages.length,71)
  assert.equal(restored.enabled,false)
  assert.equal(restored.recall,false)
  a.enable()
  const before=preview('previous')
  assert.equal(before.count,70)
  assert.throws(()=>a.action('add',{title:'额外的一曲'}),/容量/)
  assert.equal(preview('previous').ticket,before.ticket)
  assert.equal(restore('previous').pages.length,70)
  assert.equal(restore('previous').pages.length,71)
})
test('容量拒绝不会轮换旧备份或生成未完成的恢复文件',t=>{
  const a=fullBook(t)
  const preview=()=>a.p.actions.preview.run({payload:{name:'previous'}})
  const before=preview()
  assert.throws(()=>a.action('add',{title:'额外的一曲'}),/容量/)
  assert.equal(preview().ticket,before.ticket)
  assert.ok(!fs.existsSync(path.join(a.dir,'rollback.json')))
})
test('真正的磁盘故障不能伪报暂停成功，私聊不回传故障详情',t=>{
  const a=app(t);a.enable()
  a.legacy()
  const rename=fs.renameSync
  const fault=t.mock.method(fs,'renameSync',(src,dest)=>{
    if(dest===path.join(a.dir,'book.json')) throw new Error('private path')
    return rename(src,dest)
  })
  const outcome=a.start({args:'暂停'})
  fault.mock.restore()
  assert.match(outcome.reply,/未能确认暂停.*停用/)
  assert.doesNotMatch(outcome.reply,/private path/)
  assert.equal(a.view().enabled,true)
  a.start({args:'暂停'})
  assert.equal(a.view().enabled,false)
})
test('抽页允许已支持的来源编号，查询不进入正文，也不放宽正文限制',t=>{
  const a=app(t);a.enable()
  const source='NCM:'+'2'.repeat(10)
  const [p]=a.action('add',{title:'微光',source}).pages
  assert.equal(a.action('draw',{query:source}).selected,p.id)
  const rev=a.view().rev
  assert.equal(a.action('draw',{query:'无匹配的词'}).rev,rev)
  for(const query of [[],{},false,'a'.repeat(81)]) assert.throws(()=>a.action('draw',{query}))
  assert.throws(()=>a.action('add',{title:source}))
  assert.equal(a.view().pages[0].title,'微光')
})
test('基础册存满四兆后开启过推荐，仍能恢复最初的快照且保留限频',t=>{
  const a=fullBook(t,true)
  a.action('backup')
  a.action('undo')
  a.start({args:'推荐'})
  a.wake('同意')
  assert.equal(a.view().mode,'推荐')
  const f=path.join(a.dir,'rhythm.json')
  const baseline=fs.readFileSync(f)
  const ticket=a.p.actions.preview.run({payload:{name:'snapshot'}}).ticket
  const result=a.action('recover',{name:'snapshot',ticket})
  assert.equal(result.mode,'暂停')
  assert.equal(result.pages.length,71)
  assert.deepEqual(fs.readFileSync(f),baseline)
})

function fullBeforeQuiet(t,modern) {
  const a=fullBook(t,modern)
  a.action('backup')
  a.action('undo')
  a.start({args:'推荐'})
  a.wake('同意')
  const file=name=>path.join(a.dir,name+'.json')
  fs.renameSync(file('previous'),file('rollback'))
  a.wake('今天别推荐')
  assert.equal(a.view().mode,'基础')
  const until=JSON.parse(fs.readFileSync(file('book'))).retryAfter
  assert.ok(until>0)
  const ticket=a.p.actions.preview.run({payload:{name:'snapshot'}}).ticket
  return {a,file,until,restore:()=>a.action('recover',{name:'snapshot',ticket})}
}
test('满册没有空位时只延长同册限频，保留七天的作品记录和回退版本',t=>{
  for(const modern of [false,true]) {
    const {file,until,restore}=fullBeforeQuiet(t,modern)
    const journal=JSON.parse(fs.readFileSync(file('rhythm')))
    journal.items=[{key:'a'.repeat(64),at:journal.at-86400000}]
    journal.until=journal.at
    fs.writeFileSync(file('rhythm'),JSON.stringify(journal))
    const before=fs.readFileSync(file('book'))
    const recovered=restore()
    assert.equal(recovered.mode,'暂停')
    assert.equal(recovered.pages.length,71)
    assert.ok(fs.statSync(file('book')).size<=4*1024*1024+70)
    assert.deepEqual(JSON.parse(fs.readFileSync(file('rhythm'))),{...journal,until})
    assert.deepEqual(fs.readFileSync(file('previous')),before)
  }
})
test('满册且静默无处可写时不替换原件，期限届满可用同一份预览恢复',t=>{
  const {a,file,restore}=fullBeforeQuiet(t,true)
  const journal=fs.readFileSync(file('rhythm'))
  const images=()=>['book','snapshot','previous'].map(n=>fs.readFileSync(file(n)))
  const before=images()
  const foreign={...JSON.parse(journal),book:'a'.repeat(64)}
  for(const content of ['{',JSON.stringify(foreign),null,journal]){
    if(content===null) fs.unlinkSync(file('rhythm'))
    else fs.writeFileSync(file('rhythm'),content)
    const rename=fs.renameSync
    const fault=t.mock.method(fs,'renameSync',(src,dest)=>{
      if(content===journal && dest===file('rhythm')) throw Error('write blocked')
      return rename(src,dest)
    })
    try { assert.throws(restore,/静默.*恢复/) }
    finally { fault.mock.restore() }
    if(content===null) assert.ok(!fs.existsSync(file('rhythm')))
    else assert.deepEqual(fs.readFileSync(file('rhythm')),Buffer.from(content))
    assert.deepEqual(images(),before)
    assert.ok(!fs.existsSync(file('rollback')))
  }
  a.advance(86400000)
  assert.equal(restore().mode,'暂停')
  assert.deepEqual(fs.readFileSync(file('rhythm')),journal)
})
