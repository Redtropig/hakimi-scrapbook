import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
const {apply}=await import('../extensions/hakimi-scrapbook/book.mjs').catch(e=>{
  if(e.code!=='ERR_MODULE_NOT_FOUND') throw e
  return {}
})
function album() {
  assert.equal(typeof apply,'function','需要可独立验证的书页操作')
  const b={schema:1,seen:[],pages:[],undo:null,enabled:true,recall:true,
    grant:{id:randomUUID(),at:1,active:true,verifiedQuote:{id:randomUUID(),since:1}}}
  let clock=10
  const act=(op,d={},author)=>apply(b,{op,...d},++clock,author)
  const cat=(op,d)=>apply(b,{op,...d},++clock,'cat',true)
  cat('add',{title:'夜行',note:'有点长'})
  const id=b.pages[0].id
  return {b,act,cat,id,get:()=>b.pages[0]}
}
test('前后两句来源清楚，改字不增笔，手工整理不能伪造猫猫署名',()=>{
  const {b,act,cat,id,get}=album()
  const first=get().notes[0]
  assert.equal(first.by,'cat')
  assert.equal(first.verifiedQuote,b.grant.verifiedQuote.id)
  assert.equal(get().period,b.grant.id)
  act('note',{id,note:'手写',by:'cat',delivered:true,verifiedQuote:b.grant.verifiedQuote.id})
  cat('rethink',{id,note:'现在正好'})
  const [,mine,later]=get().notes
  assert.ok(first.id && mine.id!==first.id)
  assert.equal(mine.by,'owner')
  assert.equal(mine.quote,undefined)
  assert.equal(mine.verifiedQuote,undefined)
  assert.equal(later.type,'rethink')
  assert.equal(later.replyTo,first.id)
  cat('rethink',{id,note:'再改一下'})
  assert.equal(get().notes.at(-1).replyTo,undefined)
  act('linkNote',{id,index:3,replyTo:first.id})
  assert.equal(get().notes.at(-1).replyTo,first.id)
  assert.throws(()=>act('linkNote',{id,index:2,replyTo:mine.id}))
  act('correct',{id,index:0,note:'有点慢'})
  assert.equal(get().notes.length,4)
  assert.equal(get().notes[0].at,first.at)
  assert.ok(get().notes[0].edited)
  assert.equal(get().notes[0].verifiedQuote,undefined)
  act('undo')
  assert.equal(get().notes[0].text,'有点长')
  assert.equal(get().notes[0].verifiedQuote,undefined)
})
test('旧手记不猜作者，缺证据的改口独立显示，手写可指明回应哪一条',()=>{
  const {act,cat,id,get}=album()
  get().notes=[{text:'旧内容',at:1}]
  cat('rethink',{id,note:'改口'})
  assert.equal(get().notes[0].by,undefined)
  assert.equal(get().notes[1].replyTo,undefined)
  act('note',{id,note:'我也听了',replyTo:get().notes[1].id})
  assert.equal(get().notes[2].replyTo,get().notes[1].id)
  assert.throws(()=>act('note',{id,note:'错页',replyTo:randomUUID()}))
})
test('回赠与收起折角只改赠出页并同时撤销，拒绝重复、自赠、缺页和抽屉',()=>{
  const {act,b,cat,get,id}=album()
  act('add',{title:'雨棚'})
  const to=b.pages[1].id
  const gift={id:to,fromId:id,reason:'都是雨声'}
  cat('fold',{id:to,scene:'收工'})
  cat('gift',gift)
  assert.equal(get().gifts,undefined)
  assert.equal(b.pages[1].fold,undefined)
  assert.ok(b.pages[1].offered)
  assert.equal(b.pages[1].gifts[0].from,id)
  assert.throws(()=>cat('gift',gift))
  act('undo')
  assert.equal(b.pages[1].fold.scene,'收工')
  assert.ok(!b.pages[1].gifts?.length && !b.pages[1].offered)
  for(const fromId of [to,randomUUID()]) assert.throws(()=>act('gift',{...gift,fromId}))
  act('archive',{id})
  assert.throws(()=>cat('gift',gift))
  act('restore',{id})
  act('gift',gift)
  assert.equal(b.pages[1].gifts[0].by,'owner')
  act('unlink',gift)
  assert.equal(b.pages[1].gifts.length,0)
})
test('排除优先，撤销和恢复不能自动恢复旧评与主动分享资格',()=>{
  const {act,cat,id,get}=album()
  assert.throws(()=>cat('offer',{id}))
  cat('fold',{id,scene:'随缘'})
  act('access',{id,access:'local'})
  assert.equal(get().fold,undefined)
  assert.throws(()=>cat('fold',{id,scene:'随缘'}))
  act('undo')
  assert.equal(get().access,'local')
  act('access',{id,access:'active',scene:'随缘'})
  assert.equal(get().fold.by,'owner')
  act('archive',{id})
  act('restore',{id})
  assert.equal(get().access,'local')
  assert.ok(!get().fold && !get().notes[0].verifiedQuote)
  assert.throws(()=>cat('fold',{id,scene:'天气'}))
})
test('解除关联前两端作品身份不可变更，已递出的作品也不能换名',()=>{
  const {b,act,cat,get,id}=album()
  act('add',{title:'夜雨'})
  const to=b.pages[1].id
  act('gift',{id:to,fromId:id})
  for(const change of [{title:'北风'},{version:'现场版'},{source:'NCM:42'}])
    for(const target of [to,id]) assert.throws(()=>act('edit',{id:target,...change}),/关联|另建/)
  act('unlink',{id:to,fromId:id})
  act('edit',{id,title:'北风'})
  assert.equal(get().access,'local')
  act('access',{id,access:'topic'})
  cat('rethink',{id,note:'再想想看'})
  assert.equal(get().notes.length,2)
  assert.equal(get().notes[1].replyTo,undefined)
  cat('fold',{id,scene:'随缘'})
  cat('offer',{id})
  assert.throws(()=>act('edit',{id,title:'春日'}),/递出|另建/)
})
