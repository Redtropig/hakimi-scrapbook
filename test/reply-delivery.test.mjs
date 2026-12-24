import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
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

function verifyQuotes(a) {
  a.cmd('推荐带旧评',{verifiedOwnerInput:true})
  a.message('确认')
  assert.deepEqual(a.before('确认',{replyDeliveryAvailable:true}),{})
  assert.equal(a.view().mode,'推荐带旧评')
}
function named(a,q=ref) {
  a.message(q)
  return a.before(q,{replyDeliveryAvailable:true}).extraPrompt||''
}

test('授权前发起的逐泡短评迟到，可以留在本机但不能借用新授权',t=>{
  const a=fixture(t)
  a.enable('推荐')
  a.chat('听歌',first)
  a.ask(ref)
  const delayed='给'+ref+'添一句：远处有晚钟。'
  verifyQuotes(a)
  a.ask('下一轮私聊')
  a.send(delayed)
  assert.equal(a.view().pages[0].notes.at(-1).text,'远处有晚钟。')
  a.again()
  for(const hint of [a.ask(ref),named(a)]) {
    assert.match(hint,/山岚邮局/)
    assert.doesNotMatch(hint,/远处有晚钟|旧评/)
  }
  a.delivered(request(a,ref),['给这页添一句：新听到了笛声。'])
  assert.match(named(a),/新听到了笛声/)
})
test('旧宿主补记和改口始终只留本地，支持回执后也不追溯',t=>{
  for(const messages of [[first+'批注：有晚钟。'],[first,'批注：有晚钟。'],[first,'给'+ref+'改个口：有晚钟。']]) {
    const a=fixture(t)
    verifyQuotes(a)
    a.chat('听歌',messages[0])
    if(messages.length===2) {
      if(messages[1].startsWith('批注')) a.send(messages[1])
      else a.chat(ref,messages[1])
    }
    assert.equal(a.view().pages[0].notes.at(-1).text,'有晚钟。')
    a.again()
    assert.doesNotMatch(named(a),/有晚钟|旧评/)
  }
})
test('已核验的短评仍要求本轮主人有回执资格，旧宿主只能得到基础资料',t=>{
  const a=fixture(t)
  verifyQuotes(a)
  const token=request(a)
  a.delivered(token,[first+'批注：听见落雨。'])
  a.again()
  assert.match(named(a),/听见落雨/)
  const oldHost=a.ask(ref)
  assert.match(oldHost,/山岚邮局/)
  assert.doesNotMatch(oldHost,/听见落雨|旧评/)
  assert.ok(!fs.readFileSync(a.file('book'),'utf8').includes(token))
  a.message(ref)
  assert.deepEqual(a.before(ref,{replyDeliveryAvailable:false}),{})
  a.cmd('关闭旧评')
  verifyQuotes(a)
  assert.doesNotMatch(named(a),/听见落雨/)
})

test('升级时不改写旧册，旧格式授权标记不能证明短评来自已送达的那一轮',t=>{
  const a=fixture(t)
  a.enable('推荐')
  a.chat('听歌',first+'批注：旧时的铃声。')
  // 0.2.0 and 0.2.1 wrote identical markers for both kinds of notification.
  const path=a.file('book')
  const old=JSON.parse(fs.readFileSync(path))
  old.grant.quote=randomUUID()
  old.grant.since=old.grant.at
  old.pages[0].notes[0].quote=old.grant.quote
  const original=JSON.stringify(old)
  fs.writeFileSync(path,original)
  a.again()
  const view=a.view()
  assert.equal(view.mode,'推荐')
  assert.equal(view.quotes,false)
  assert.equal(view.active,true)
  assert.match(a.cmd('状态'),/重新验证/)
  assert.equal(view.pages[0].notes[0].text,'旧时的铃声。')
  assert.ok(!JSON.stringify(view).includes(old.grant.quote))
  const hint=named(a)
  assert.match(hint,/山岚邮局/)
  assert.doesNotMatch(hint,/旧时的铃声|旧评/)
  assert.equal(fs.readFileSync(path,'utf8'),original)
  a.delivered(request(a,ref),['给这页添一句：重验之前。'])
  assert.doesNotMatch(named(a),/重验之前/)
  a.cmd('关闭主动')
  verifyQuotes(a)
  assert.equal(a.view().active,false,'重验旧评不重开已关闭的主动候选')
  assert.doesNotMatch(named(a),/旧时的铃声|重验之前|旧评/)
  a.delivered(request(a,ref),['给这页改个口：现在像钟摆。'])
  const updated=named(a)
  assert.match(updated,/现在像钟摆/)
  assert.doesNotMatch(updated,/旧时的铃声/)
})

test('旧宿主说明回执要求，不会创建申请、替换现有选择或中断基本推荐',t=>{
  for(const mode of [null,'开启','推荐']) {
    const a=fixture(t)
    if(mode) a.enable(mode)
    const before=a.view()
    assert.match(a.cmd('推荐带旧评'),/逐轮回执.*私藏 推荐/)
    a.ask('确认')
    assert.deepEqual(a.view(),before)
    if(!mode) a.enable('推荐')
    a.chat('听歌',first+'批注：清晨的薄雾。')
    assert.equal(a.view().pages[0].notes[0].text,'清晨的薄雾。')
    const hint=a.ask(ref)
    if(mode!=='开启') assert.match(hint,/山岚邮局/)
    assert.doesNotMatch(hint,/清晨的薄雾/)
  }
})
test('带旧评申请与验证两轮都要有宿主凭据，不能在半途换用旧协议',t=>{
  for(const [command,wake] of [[{},true],[{verifiedOwnerInput:true},undefined],
    [{verifiedOwnerInput:false},true],[{verifiedOwnerInput:true},false]]) {
    const a=fixture(t)
    a.enable('推荐')
    const prior=a.view()
    a.cmd('推荐带旧评',command)
    a.message('确认')
    a.before('确认',wake===undefined?{}:{replyDeliveryAvailable:wake})
    assert.deepEqual(a.view(),prior)
  }
})
test('已核验的短评不向面板展示授权编号，编辑、撤销及备份恢复都不能复活被收回的旧评',t=>{
  const a=fixture(t)
  verifyQuotes(a)
  a.delivered(request(a),[first+'批注：檐下清风。'])
  const {grant}=JSON.parse(fs.readFileSync(a.file('book')))
  assert.ok(grant.verifiedQuote?.id)
  assert.ok(!JSON.stringify(a.view()).includes(grant.verifiedQuote.id))
  assert.match(named(a),/檐下清风/)
  a.action('backup')
  const {id}=a.view().pages[0]
  a.action('correct',{id,index:0,note:'手工更正'})
  a.action('undo')
  assert.equal(a.view().pages[0].notes[0].text,'檐下清风。')
  assert.doesNotMatch(named(a),/檐下清风/)
  a.restore('snapshot')
  assert.equal(a.view().mode,'暂停')
  verifyQuotes(a)
  a.action('access',{id,access:'topic'})
  assert.doesNotMatch(named(a),/檐下清风/)
})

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
    const a=fixture(t,{receipts:true})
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
    verifyQuotes(a)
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
