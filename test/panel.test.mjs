import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

// Drive the packaged panel with a minimal DOM and a delayed, synthetic host.
const script=fs.readFileSync(new URL('../extensions/hakimi-scrapbook/panel.js',import.meta.url),'utf8')
const pages=[{id:'demo',archived:false,title:'𝑨',author:'甲',version:'',tags:[],kind:'音乐',
  source:'',notes:[{text:'初记',at:123}],created:123}]
const initial={rev:'one',bound:true,enabled:true,pages}
const updated={...initial,rev:'two',pages:[{...pages[0],title:'新标题'}]}
function element() {
  return {value:'',children:[],open:false,close(){this.open=false},showModal(){this.open=true},
    replaceChildren(...c){this.children=c},append(...a){this.children.push(...a)},setAttribute(){},
    querySelector(){return {}},reportValidity(){return true}}
}
async function panel() {
  const elements={}, $=k=>elements[k]??=element()
  $('empty').children=[element(),element()]
  const handlers={},out=[]
  const context={document:{getElementById:$,createElement:element,body:element()},
    window:{parent:{postMessage:m=>out.push(m)},addEventListener:(k,f)=>handlers[k]=f},
    ResizeObserver:class{observe(){}},setTimeout:()=>1,clearTimeout(){},
    FormData:class extends Map{constructor(){
      const controls=$('fields').children.map(el=>el.children[0]).filter(input=>input?.name)
      super(controls.map(input=>[input.name,input.value]))
    }}}
  vm.runInNewContext(script,context)
  async function deliver(result,ok=true) {
    const m=out.shift()
    handlers.message({source:context.window.parent,data:{type:'hakimi-ext-result',ok,result,reqId:m.reqId,error:'旧请求失败'}})
    await new Promise(r=>setImmediate(r))
  }
  await deliver(initial)
  return {$,deliver,out}
}

test('修改作品和改字都使用打开表单时的修订号',async()=>{
  for(const action of ['edit','correct']) {
    const {$,deliver,out}=await panel()
    $('refresh').onclick()
    if(action==='edit') $('edit').onclick()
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
    $('edit').onclick()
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
    $('fields').children.find(btn=>btn.textContent==='查看手动快照').onclick()
    $('close').onclick()
    if(open) $('edit').onclick()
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
  $('fields').children.find(btn=>btn.textContent==='查看手动快照').onclick()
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
