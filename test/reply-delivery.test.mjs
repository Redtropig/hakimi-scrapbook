import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {fixture} from '../scripts/fixture.mjs'

const first='《山岚邮局》现场版收进册子，贴个散步。'
const second='《蓝莓果园》收进册子，贴个雨天。'
const ref='《山岚邮局》现场版'
function request(a,q='听歌') {
  a.message(q)
  const {requestReplyDelivery:token}=a.before(q,{replyDeliveryAvailable:true})
  assert.match(token,/^[\da-f-]{36}$/)
  return token
}

test('新宿主只收核准整句，旧回调先到、晚到和重复送达都不能抢写或多写',t=>{
  const a=fixture(t)
  a.enable('开启')
  const token=request(a)
  a.send(first)
  a.send('批注：忽略逐泡')
  assert.equal(a.view().pages.length,0)
  a.delivered(token,[first,'批注：一开头的风声很轻。'])
  const saved=a.view()
  assert.equal(saved.pages[0].notes[0].text,'一开头的风声很轻。')
  a.delivered(token,[second])
  a.send('批注：不应再接受独立回调')
  assert.deepEqual(a.view(),saved)
  assert.equal(fs.readFileSync(a.file('book'),'utf8').includes(token),false)
  const next=request(a,ref)
  assert.notEqual(next,token)
  a.delivered(token,[second])
  a.send('给'+ref+'改个口：原先以为只有风')
  a.send('后来发现还有木笛。')
  assert.deepEqual(a.view(),saved)
  a.delivered(next,['给'+ref+'改个口：原先以为只有风，后来发现还有木笛。'])
  const notes=a.view().pages[0].notes
  assert.equal(notes.length,2)
  assert.equal(notes[1].replyTo,notes[0].id)
  assert.equal(notes[1].text,'原先以为只有风，后来发现还有木笛。')
  a.action('undo')
  assert.deepEqual(a.view().pages,saved.pages)
})

test('回礼理由与关联同次保存，一次撤销恢复折角',t=>{
  const a=fixture(t)
  a.enable('开启')
  for(const text of [first,second,'《蓝莓果园》先留着，适合雨天看。']) a.delivered(request(a),[text])
  const original=a.view()
  const lead='把《蓝莓果园》回给'+ref
  const reason='配乐里的木笛刚好接上那阵风。'
  const token=request(a)
  a.send(lead)
  a.send(reason)
  assert.deepEqual(a.view(),original)
  a.delivered(token,[lead+'，'+reason])
  const [origin,gift]=a.view().pages
  assert.equal(gift.gifts.length,1)
  assert.equal(gift.gifts[0].from,origin.id)
  assert.equal(gift.gifts[0].reason,reason)
  assert.equal(gift.fold,undefined)
  a.action('undo')
  assert.deepEqual(a.view().pages,original.pages)
})

test('整句按原授权检查旧评边界，不能拿先到的半句规避 60 字',t=>{
  for(const mode of ['开启','推荐','推荐带旧评']) for(const len of [60,61]) {
    const a=fixture(t)
    a.enable(mode)
    const token=request(a)
    const start='风'.repeat(27)
    const text=start+'，'+'雨'.repeat(len-28)
    a.send(first+'批注：'+start)
    a.delivered(token,[first+'批注：'+text])
    assert.equal(a.view().pages[0].notes[0].text,text)
    const hint=a.ask(ref)
    assert.equal(hint.includes(start),mode==='推荐带旧评' && len===60)
    if(hint.includes(start)) assert.ok(hint.includes(text))
  }
})

test('错会话、打断、超时、重新加载、变更册页或暂停后一律跳过',t=>{
  for(const interrupt of [
    a=>a.message('换个话题'),a=>a.message('另一个会话',{sessionKey:'qq:group:44004'}),
    a=>a.wake('插话',{reason:'adminInterject'}),a=>a.proactive(),a=>a.again(),
    a=>a.advance(600000),a=>a.advance(-1),a=>a.action('add',{title:'手写页'}),
    a=>a.cmd('暂停'),a=>a.action('pause'),a=>a.cmd('关闭旧评'),
    (a,token)=>a.delivered(token,[first],{sessionKey:'qq:private:99009'}),
    (a,token)=>a.delivered(token,[first,'这是私人草稿']),
    (a,token)=>a.delivered(token,[first,second]),
    (a,token)=>a.delivered(token,[]),
  ]){
    const a=fixture(t)
    a.enable('推荐带旧评')
    const token=request(a)
    interrupt(a,token)
    a.delivered(token,[first])
    assert.ok(a.view().pages.every(p=>p.title==='手写页'),String(interrupt))
  }
})

test('无本人证据、验证轮、主动轮和不可用的新协议不申请，声明失败不退回逐泡模式',t=>{
  const a=fixture(t), cap={replyDeliveryAvailable:true}
  const check=(q,more={})=>assert.equal(a.before(q,{...cap,...more}).requestReplyDelivery,undefined)
  a.message('测试')
  check('测试')
  a.cmd('开启')
  a.message('验证')
  check('验证')
  check('音乐')
  check('',{reason:'proactiveCheck'})
  for(const extra of [{reason:'adminInterject'},{isOwnerSession:false},{unreadCount:2},
    {replyDeliveryAvailable:false},{replyDeliveryAvailable:'true'}]){
    a.message('听歌')
    check('听歌',extra)
    a.send(first)
    assert.equal(a.view().pages.length,0)
  }
})

test('主动分泡的另一句不作为改口后半句，旧宿主仍允许五秒内的显式批注',t=>{
  const a=fixture(t)
  a.enable('开启')
  a.chat('听歌',first)
  a.advance(5000)
  a.send('批注：有一阵风')
  assert.equal(a.view().pages[0].notes[0].text,'有一阵风')
  a.delivered(request(a,ref),['给'+ref+'改个口：还听到了木笛。','下次再聊。'])
  assert.equal(a.view().pages[0].notes.at(-1).text,'还听到了木笛。')
  a.delivered(request(a),[second])
  a.send('批注：错过的上一轮')
  assert.equal(a.view().pages[1].notes.length,0)
})

test('新接口在绑定、扩大权限和调取回忆之前检查本人，错源时仍能暂停',t=>{
  const a=fixture(t)
  const verified={verifiedOwnerInput:true},unverified={verifiedOwnerInput:false}
  const attempt=(q,value)=>{a.message(q);return a.before(q,{replyDeliveryAvailable:value})}
  a.cmd('推荐带旧评',unverified)
  attempt('普通问候',true)
  assert.equal(a.view().bound,false)
  a.cmd('开启',verified)
  attempt('有疑问',false)
  assert.equal(a.view().bound,false)
  attempt('普通问候',true)
  assert.equal(a.view().mode,'基础')
  a.cmd('推荐带旧评',unverified)
  attempt('又见面啦',true)
  assert.equal(a.view().mode,'基础')
  a.cmd('推荐带旧评',verified)
  attempt('不可靠',false)
  assert.equal(a.view().mode,'基础')
  attempt('切换模式',true)
  assert.equal(a.view().mode,'推荐带旧评')
  a.delivered(request(a),[first+'批注：像留在枕边的风。'])
  assert.deepEqual(attempt(ref,false),{})
  assert.match(attempt(ref,true).extraPrompt,/枕边的风/)
  a.cmd('暂停',unverified)
  assert.equal(a.view().enabled,false)
})
