import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {fixture} from '../scripts/fixture.mjs'

// Drive the packaged panel with a minimal DOM and a delayed, synthetic host.
const script=fs.readFileSync(new URL('../extensions/hakimi-scrapbook/panel.js',import.meta.url),'utf8')
const pages=[{id:'demo',archived:false,title:'𝑨',author:'甲',version:'',tags:[],kind:'音乐',
  source:'',notes:[{text:'初记',at:123}],created:123}]
const initial={rev:'one',bound:true,enabled:true,pages}
const updated={...initial,rev:'two',pages:[{...pages[0],title:'新标题'}]}
function element() {
  return {value:'',children:[],open:false,close(){this.open=false},showModal(){this.open=true},
    replaceChildren(...c){this.children=c},append(...a){this.children.push(...a)},setAttribute(){},
    focus(){this.focused=true},querySelector(){return {}},reportValidity(){return true}}
}
const walk=e=>[e,...(e.children||[]).flatMap(walk)]
const button=(e,text)=>walk(e).find(x=>x.textContent===text)
function editForm($) { $('organize').onclick(); button($('fields'),'修改资料').onclick() }
async function panel(seed=initial) {
  const elements={}, $=k=>elements[k]??=element()
  $('empty').children=[element(),element()]
  const handlers={},out=[]
  const context={document:{getElementById:$,createElement:element,body:element()},
    window:{parent:{postMessage:m=>out.push(m)},addEventListener:(k,f)=>handlers[k]=f},
    ResizeObserver:class{observe(){}},setTimeout:()=>1,clearTimeout(){},
    FormData:class extends Map{constructor(){
      const controls=walk($('fields')).filter(input=>input?.name)
      super(controls.map(input=>[input.name,input.value]))
    }}}
  vm.runInNewContext(script,context)
  async function deliver(result,ok=true) {
    const m=out.shift()
    handlers.message({source:context.window.parent,data:{type:'hakimi-ext-result',ok,result,reqId:m.reqId,error:'旧请求失败'}})
    await new Promise(r=>setImmediate(r))
  }
  await deliver(seed)
  return {$,deliver,out}
}

test('从设置查看模式时说明无需重选、重新验证的影响和关闭方法，不提交变更',async()=>{
  const {$,out}=await panel({...initial,recall:true,active:false,mode:'推荐'})
  $('prefs').onclick()
  button($('fields'),'在 QQ 里选择模式').onclick()
  const text=walk($('fields')).map(e=>e.textContent).join('')
  assert.match(text,/推荐.*无需重选/)
  assert.match(text,/验证.*开启主动候选.*\/私藏 关闭主动/)
  assert.equal(out.length,0)
})
test('修改作品和改字都使用打开表单时的修订号',async()=>{
  for(const action of ['edit','correct']) {
    const {$,deliver,out}=await panel()
    $('refresh').onclick()
    if(action==='edit') editForm($)
    else $('entries').children[0].children[1].onclick()
    await deliver(updated)
    $('confirm').onclick()
    assert.equal(out[0].payload.op,action)
    assert.equal(out[0].payload.rev,'one')
    await deliver(null,false)
    assert.ok($('popup').open)
    assert.equal($('error').textContent,'旧请求失败')
  }
})
test('过期的保存响应更新书架，不能关闭或污染新表单',async()=>{
  for(const ok of [true,false]) {
    const {$,deliver}=await panel()
    editForm($)
    $('confirm').onclick()
    $('close').onclick()
    $('note').onclick()
    await deliver(updated,ok)
    assert.ok($('popup').open)
    assert.equal($('title').textContent,ok?'新标题':'𝑨')
    assert.equal($('error').textContent,'')
  }
})
test('迟到的预览不能替换新弹窗，也不能重新打开已关闭的弹窗',async()=>{
  for(const open of [true,false]){
    const {$,deliver}=await panel()
    $('prefs').onclick()
    button($('fields'),'查看手动快照').onclick()
    $('close').onclick()
    if(open) editForm($)
    await deliver({at:123,count:1,ticket:'demo'})
    assert.equal($('popup').open,open)
    if(open) assert.equal($('dialogTitle').textContent,'修改这一页')
  }
})
test('原册损坏时也能预览健康快照，确认前提示单独保全中断副本',async()=>{
  const {$,out,deliver}=await panel()
  $('refresh').onclick()
  await deliver(null,false)
  $('prefs').onclick()
  button($('fields'),'查看手动快照').onclick()
  await deliver({at:123,count:1,ticket:'checked',pending:true})
  assert.ok($('fields').children.some(p=>p.textContent.includes('中断副本')))
  assert.equal(out.length,0)
  $('confirm').onclick()
  const request=out[0].payload
  assert.equal(request.op,'recover')
  assert.equal(request.name,'snapshot')
  assert.equal(request.ticket,'checked')
  await deliver({...initial,enabled:false})
  assert.match($('status').textContent,/暂停/)
})
test('隔离仅对损坏暂存册显示，支持取消，确认不恢复旧册或暂停收录',async()=>{
  const {$,out,deliver}=await panel()
  const option=()=>button($('fields'),'保留当前册，只隔离损坏副本')
  $('prefs').onclick()
  assert.equal(option(),undefined)
  $('close').onclick()
  $('refresh').onclick()
  await deliver({...initial,canIsolate:true})
  assert.match($('status').textContent,/隔离/)
  for(const cancel of [true,false]) {
    $('prefs').onclick()
    option().onclick()
    assert.equal(out[0].action,'preview')
    assert.equal(out[0].payload.name,'current')
    await deliver({at:123,count:1,ticket:'only-current'})
    assert.ok($('fields').children.some(p=>p.textContent.includes('开关')))
    assert.equal(out.length,0)
    if(cancel) $('close').onclick()
    else $('confirm').onclick()
  }
  assert.equal(out.length,1)
  assert.equal(out[0].payload.op,'isolate')
  assert.equal(out[0].payload.ticket,'only-current')
  await deliver(initial)
  assert.match($('status').textContent,/已隔离/)
  assert.doesNotMatch($('status').textContent,/已暂停/)
})
test('健康原册选择恢复旧备份时提示隔离和保留原册两种选择',async()=>{
  const {$,out,deliver}=await panel()
  $('prefs').onclick()
  button($('fields'),'查看上次写入前的备份').onclick()
  await deliver({at:123,count:2,ticket:'older',pending:true,canIsolate:true})
  const text=$('fields').children.map(e=>e.textContent).join('')
  assert.match(text,/保留当前册/)
  assert.match(text,/暂停/)
  assert.equal(out.length,0)
  $('confirm').onclick()
  assert.equal(out[0].payload.op,'recover')
  assert.equal(out[0].payload.name,'previous')
})
test('健康暂存版在确认前标明来源和备份切换，取消不会提交恢复',async()=>{
  for(const manual of [true,false]) {
    const {$,out,deliver}=await panel()
    $('prefs').onclick()
    const label=manual?'查看手动快照':'查看上次写入前的备份'
    button($('fields'),label).onclick()
    await deliver({at:123,count:1,ticket:'verified',staged:true})
    const text=$('fields').children.map(e=>e.textContent).join('')
    assert.match(text,manual?/手动快照/:/暂存的上一版/)
    assert.match(text,/确认.*切换/)
    assert.doesNotMatch(text,/隔离|损坏|interrupted/)
    $('close').onclick()
    assert.equal(out.length,0)
  }
})
test('面板可搜索兼容字符，未抽到作品时不给成功提示',async()=>{
  const {$,out,deliver}=await panel()
  $('search').value='a'
  $('search').oninput()
  assert.equal($('draw').disabled,false)
  $('draw').onclick()
  assert.equal(out[0].payload.query,'a')
  await deliver(initial)
  assert.doesNotMatch($('status').textContent,/已翻到/)
})
test('手记可回看旧评与双向回礼，隐藏抽屉内容，手工整理不会显示成猫猫',async()=>{
  const gallery=[{...pages[0],fold:{scene:'想笑',by:'owner'},notes:[
    {text:'最初',at:123,id:'old',by:'cat'},
    {text:'后来',at:145,id:'new',type:'rethink',by:'cat',replyTo:'old'},
    {text:'手写',at:156,by:'owner'},{text:'无署名',at:157}]},
    {...pages[0],id:'two',title:'纸船',gifts:[{from:'demo',at:789,by:'cat'}]},
    {...pages[0],id:'three',title:'隐去的页',archived:true,gifts:[{from:'demo',at:800,by:'cat'}]}]
  const {$}=await panel({...initial,pages:gallery})
  const entries=walk($('entries')).map(e=>e.textContent).join('')
  assert.match(entries,/初记.*猫猫.*改主意.*回看.*主人.*旧手记/)
  assert.match($('corner').textContent,/想笑/)
  assert.doesNotMatch(walk($('connections')).map(e=>e.textContent).join(''),/隐去的页/)
  walk($('connections')).find(e=>e.textContent?.includes('后来送给你')).onclick()
  assert.equal($('title').textContent,'纸船')
  assert.ok($('title').focused)
  assert.ok(walk($('connections')).some(e=>e.textContent?.includes('从这页想起')))
})
test('读取失败只给出修复路径，设置先可见暂停，禁止直接开回忆',async()=>{
  const {$,deliver}=await panel()
  $('prefs').onclick()
  assert.ok(button($('fields'),'暂停聊天收录'))
  assert.equal(button($('fields'),'开启聊天回忆'),undefined)
  $('close').onclick(); $('refresh').onclick()
  await deliver(null,false)
  assert.equal($('state').textContent,'读取失败')
  assert.equal($('trial').hidden,true)
  assert.equal($('new').disabled,true)
  $('prefs').onclick()
  assert.ok(button($('fields'),'查看手动快照'))
})
test('关联表单目标有版本，提交使用打开时版本，空目标不提交',async()=>{
  const seed={...initial,pages:[...pages,{...pages[0],id:'two',title:'纸船',version:'现场版'}]}
  const {$,out,deliver}=await panel(seed)
  $('refresh').onclick()
  $('organize').onclick()
  button($('fields'),'关联回礼').onclick()
  const select=walk($('fields')).find(e=>e.name==='fromId')
  assert.ok(walk(select).some(e=>e.textContent?.includes('现场版')))
  await deliver({...seed,rev:'two'})
  select.value=''
  $('confirm').onclick()
  assert.equal(out.length,0)
  select.value='two'
  $('confirm').onclick()
  assert.equal(out.length,1)
  assert.equal(out[0].payload.fromId,'two')
  assert.equal(out[0].payload.id,'demo')
  assert.equal(out[0].payload.rev,'one')
})
test('有回礼或递出历史时，编辑表单对标题、来源和版本显示只读',async()=>{
  for(const form of [
    {...pages[0],offered:{at:1,by:'cat',scene:'随缘'}},
    {...pages[0],gifts:[{from:'from',at:10,by:'owner'}]},
    pages[0]
  ]){
    const other={...pages[0],id:'from',title:'故事',gifts:form===pages[0]?[{from:'demo',at:2,by:'owner'}]:[]}
    const {$}=await panel({...initial,pages:[form,other]})
    editForm($)
    const controls=walk($('fields'))
    for(const field of ['title','version','source']) assert.equal(controls.find(e=>e.name===field).readOnly,true)
    assert.ok(controls.some(e=>e.textContent?.includes('另建一页')))
  }
})
function giftPair(t) {
  const a=fixture(t)
  a.enable()
  const from=a.action('add',{title:'纸船'}).pages[0]
  const gift=a.action('add',{title:'夜灯',version:'现场版'}).pages[1]
  a.action('gift',{id:gift.id,fromId:from.id,reason:'藏在角落的短句'})
  return {a,from,gift}
}
test('归档任一端后只在抽屉页整理时可解除，编辑不必放回书架或重开分享',async t=>{
  for(const side of ['from','gift']) {
    const {a,from,gift}=giftPair(t)
    const [hidden,visible]=side==='from'?[from,gift]:[gift,from]
    a.action('access',{id:hidden.id,access:'active',scene:'随缘'})
    a.action('archive',{id:hidden.id})
    const {$,out,deliver}=await panel(a.view())
    assert.equal($('title').textContent,visible.title)
    assert.equal($('connections').hidden,true)
    $('organize').onclick()
    assert.equal(button($('fields'),'解除关联'),undefined)
    assert.ok(!walk($('fields')).some(e=>e.textContent?.includes(hidden.title)))
    $('close').onclick()
    $('box').onclick()
    assert.equal($('title').textContent,hidden.title)
    assert.equal($('connections').hidden,true)
    $('organize').onclick()
    assert.ok(button($('fields'),'解除关联'))
    assert.ok(!walk($('fields')).some(e=>e.textContent?.includes('藏在角落')))
    walk($('fields')).find(e=>e.onclick && e.textContent.includes(visible.title)).onclick()
    const request=out[0].payload
    assert.equal(request.op,'unlink')
    assert.equal(request.id,gift.id)
    assert.equal(request.fromId,from.id)
    await deliver(a.action(request.op,request))
    assert.equal($('title').textContent,hidden.title)
    editForm($)
    const title=walk($('fields')).find(e=>e.name==='title')
    assert.ok(!title.readOnly)
    title.value='雾中'
    $('confirm').onclick()
    const edit=out[0].payload
    await deliver(a.action(edit.op,edit))
    const saved=a.view().pages.find(p=>p.id===hidden.id)
    assert.equal(saved.title,'雾中')
    assert.equal(saved.archived,true)
    assert.equal(saved.range,'local')
    assert.equal(saved.fold,undefined)
  }
})
test('两页都归档时可以区分双向回礼，只解除选中的方向',async t=>{
  const {a,from,gift}=giftPair(t)
  a.action('gift',{id:from.id,fromId:gift.id})
  for(const id of [from.id,gift.id]) a.action('archive',{id})
  const {$,out,deliver}=await panel(a.view())
  $('box').onclick()
  assert.equal($('connections').hidden,true)
  $('organize').onclick()
  const choices=walk($('fields')).filter(e=>e.onclick && e.textContent.includes('夜灯'))
  assert.equal(choices.length,2)
  assert.notEqual(choices[0].textContent,choices[1].textContent)
  choices.find(e=>e.textContent.includes('本页回给《夜灯》现场版')).onclick()
  const request=out[0].payload
  await deliver(a.action(request.op,request))
  const [one,two]=a.view().pages
  assert.equal(one.gifts.length,0)
  assert.equal(two.gifts[0].from,from.id)
  assert.ok(one.archived && two.archived)
})
test('抽屉解除操作仍使用整理时的修订号，过期请求保留关联',async t=>{
  const {a,from,gift}=giftPair(t)
  const seed=a.action('archive',{id:gift.id})
  const {$,out,deliver}=await panel(seed)
  $('box').onclick()
  $('refresh').onclick()
  $('organize').onclick()
  const remove=walk($('fields')).find(e=>e.onclick && e.textContent.includes(from.title))
  assert.ok(remove)
  await deliver(a.action('edit',{id:from.id,author:'小雨'}))
  remove.onclick()
  const request=out[0].payload
  assert.equal(request.rev,seed.rev)
  assert.throws(()=>a.action(request.op,request),/刷新/)
  await deliver(null,false)
  assert.ok($('popup').open)
  assert.equal(a.view().pages[1].gifts[0].from,from.id)
})
test('未授予主动资格时，选择范围不允许直接加入主动分享',async()=>{
  const {$}=await panel({...initial,mode:'推荐',recall:true,active:false})
  $('organize').onclick()
  button($('fields'),'选择这页的分享范围').onclick()
  assert.ok(!walk($('fields')).some(e=>e.value==='active'))
})
