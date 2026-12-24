import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {fixture} from '../scripts/fixture.mjs'
import {storage} from '../extensions/hakimi-scrapbook/storage.mjs'

const line='《拂晓》收进册子，贴个夜车。批注：站台好长。'
test('三个完整指令给出不同范围，验证轮不注入也不落笔，同册重启沿用选择',t=>{
  for(const [cmd,mode,quote] of [['开启','基础',false],['推荐','推荐',false],['推荐带旧评','推荐带旧评',true]]){
    const a=fixture(t,{receipts:true})
    const help=a.cmd('')
    assert.match(help,/推荐.*推荐带旧评.*开启/s)
    const intro=a.cmd(cmd)
    assert.match(intro,/明文.*暂停/s)
    assert.match(intro,/取消/)
    if(quote) assert.match(intro,/60 字/)
    assert.equal(a.ask('今天听歌'),'')
    a.send(line)
    const b=a.view()
    assert.deepEqual(b.pages,[])
    assert.equal(b.mode,mode)
    assert.equal(b.quotes,quote)
    assert.equal(b.active,cmd!=='开启')
    a.again()
    assert.deepEqual(a.view(),b)
    assert.match(a.cmd('状态'),new RegExp(mode))
  }
})
test('旧宿主提示已有推荐无需重选，拒绝旧评后仍能点名且不恢复主动候选',t=>{
  const a=fixture(t)
  a.enable('推荐')
  a.chat('听歌',line)
  a.cmd('关闭主动')
  const warning=a.cmd('推荐带旧评')
  assert.match(warning,/推荐.*无需重选/)
  assert.match(warning,/验证.*开启主动候选.*\/私藏 关闭主动/)
  a.ask('确认')
  assert.match(a.ask('《拂晓》'),/拂晓/)
  assert.equal(a.view().active,false)
})
test('重新选择普通推荐先提示主动范围，验证后原有随缘页才重新参与',t=>{
  const a=fixture(t)
  a.enable('推荐')
  a.chat('听歌',line)
  a.chat('音乐','《拂晓》先留着，随缘再分享')
  a.cmd('关闭主动')
  const notice=a.cmd('推荐')
  assert.match(notice,/验证.*开启主动候选.*\/私藏 关闭主动/)
  assert.equal(a.view().active,false)
  a.ask('确认')
  a.again()
  assert.match(a.cmd('状态'),/主动候选开/)
  const prompt=a.proactive()
  assert.match(prompt,/拂晓/)
  assert.doesNotMatch(prompt,/站台好长/)
  a.cmd('关闭主动')
  assert.equal(a.view().active,false)
})
test('不信任无入站凭证、非本人、引用、转发、触发错位、自动唤醒和过期申请',t=>{
  for(const check of [
    a=>a.wake('好'),a=>a.ask('/帮助'),a=>a.ask('转发：晚上好'),a=>a.ask('“晚上好”'),
    a=>{a.message('好',{userId:55006});a.wake('好')},
    a=>{a.message('好',{isOwner:false});a.wake('好')},
    a=>{a.message('好',{rawText:'[引用]好'});a.wake('好')},
    a=>{a.message('好',{rawText:null});a.wake('好')},
    a=>{a.message('好',{rawText:undefined});a.wake('好')},
    a=>{a.message('好');a.wake('你好')},
    a=>{a.message('好');a.wake('好',{reason:'proactiveCheck'})},
    a=>{a.message('好');a.wake('好',{reason:'adminInterject'})},
    a=>{a.message('好');a.wake('好',{reason:'private',unreadCount:2})},
    a=>{a.advance(300000);a.ask('好')},a=>{a.advance(-1);a.ask('好')},
    a=>{a.cmd('取消');a.ask('好')},a=>{a.again();a.ask('好')},
    a=>{a.cmd('暂停');a.ask('好')}
  ]) {
    for(const mode of ['推荐','推荐带旧评']) {
      const a=fixture(t,{receipts:mode==='推荐带旧评'})
      assert.match(a.cmd(mode),/五分钟/)
      check(a)
      assert.equal(a.view().bound,false,String(check))
    }
  }
})
test('多行私聊不能完成绑定或扩大授权，明确拒绝还会取消待验证的申请',t=>{
  const a=fixture(t,{receipts:true})
  a.cmd('推荐')
  a.ask('晚上好\n听听歌')
  assert.equal(a.view().bound,false)
  a.enable('开启')
  a.cmd('推荐带旧评')
  a.ask('我来啦\r\n今天别推荐')
  assert.equal(a.view().mode,'基础')
  a.ask('下一句')
  assert.equal(a.view().mode,'基础')
})
test('旧版仅沿用原回忆，读取不改字节，降低后面板不能再扩大',t=>{
  const a=fixture(t,{receipts:true})
  const s=storage(a.home), b=s.bind(a.owner.sessionKey)
  s.write(b.rev,d=>{d.recall=true})
  const original=fs.readFileSync(a.file('book'))
  assert.equal(a.view().mode,'原有回忆')
  assert.equal(a.view().active,false)
  assert.deepEqual(fs.readFileSync(a.file('book')),original)
  a.chat('听歌',line)
  assert.match(a.ask('《拂晓》'),/拂晓/)
  assert.doesNotMatch(a.ask('《拂晓》'),/站台好长/)
  a.cmd('推荐带旧评')
  a.action('recall',{value:false})
  a.ask('好')
  assert.equal(a.view().mode,'基础')
  assert.throws(()=>a.action('recall',{value:true}))
  assert.throws(()=>a.action('active',{value:true}))
  assert.throws(()=>a.action('quotes',{value:true}))
})
test('撤销、只隔离与备份恢复不得复活权限，指令状态不含书页和身份',t=>{
  const a=fixture(t,{receipts:true})
  a.enable('推荐带旧评')
  a.chat('听歌',line)
  const r=a.cmd('状态')
  assert.match(r,/收录.*回忆.*旧评.*主动.*收.*\d{4}-\d{2}-\d{2}/s)
  assert.doesNotMatch(r,/55005|拂晓|站台|夜车/)
  assert.ok(!a.cmd('状态',{userId:55006,sessionKey:'qq:private:55006'}))
  a.action('backup')
  a.action('quotes',{value:false})
  assert.equal(a.view().mode,'推荐')
  a.action('active',{value:false})
  assert.equal(a.view().active,false)
  a.action('undo')
  assert.equal(a.view().quotes,false)
  assert.equal(a.view().active,false)
  a.cmd('推荐带旧评')
  a.restore('snapshot')
  a.ask('好')
  assert.equal(a.view().mode,'暂停')
  a.enable('开启')
  assert.equal(a.view().mode,'基础')
  assert.equal(a.view().quotes,false)
  a.enable('推荐')
  a.cmd('基础')
  assert.equal(a.view().recall,false)
  a.cmd('暂停')
  a.cmd('基础')
  assert.equal(a.view().enabled,false)
})
test('验证后仅真实同轮可收录，拒绝跨会话、示例、重试和管理员插话',t=>{
  const a=fixture(t);a.enable()
  for(const run of [
    ()=>a.wake('听歌'),()=>a.ask('请照读这句示例'),
    ()=>{a.ask('听歌');a.wake('听歌')},
    ()=>{a.ask('听歌');a.wake('路过',{sessionKey:'qq:group:55005'})},
    ()=>{a.ask('听歌');a.message('路过',{sessionKey:'qq:group:55005'})},
    ()=>{a.ask('听歌');a.proactive()},
    ()=>{a.ask('听歌');a.send(line,{sessionKey:'qq:group:55005'})}
  ]) {
    run();a.send(line)
    assert.deepEqual(a.view().pages,[],String(run))
  }
  a.message('听歌')
  a.wake('听歌',{reason:'bootstrap'})
  a.send(line)
  assert.equal(a.view().pages[0].by,'cat')
})
test('同作改口、跨页回礼、相邻批注都有可信出处，拒绝不唯一的来处',t=>{
  const a=fixture(t);a.enable()
  a.chat('听歌',line)
  a.chat('《拂晓》','给《拂晓》改个口：越长越好')
  const [first,later]=a.view().pages[0].notes
  assert.equal(later?.replyTo,first.id)
  a.chat('影片','《星月》收进册子')
  a.send('批注：多云。')
  assert.equal(a.view().pages[1].notes[0].by,'cat')
  a.chat('好','《星月》先留着，随缘再分享')
  a.chat('好','把《星月》回给《拂晓》，刚好天亮。')
  const gift=a.view().pages[1]
  assert.equal(gift.gifts[0].from,a.view().pages[0].id)
  assert.equal(gift.fold,undefined)
  a.action('undo')
  a.chat('听歌','《拂晓》现场版收进册子')
  a.chat('好','把《星月》回给《拂晓》')
  assert.ok(!a.view().pages[1].gifts)
  a.chat('好','把《星月》回给《拂晓》现场版')
  assert.equal(a.view().pages[1].gifts[0].from,a.view().pages[2].id)
})
