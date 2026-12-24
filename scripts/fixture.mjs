// In-memory QQ adapter around isolated data. Never load the installed bridge.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createPlugin} from '../extensions/hakimi-scrapbook/plugin.mjs'

export function fixture(t,{receipts=false}={}) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'album-'))
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}))
  const home=path.join(temp,'plugin-sandbox-home')
  fs.mkdirSync(home)
  let time=Date.UTC(2026,0,1,12)
  const dir=path.join(home,'hakimi-scrapbook')
  const file=name=>path.join(dir,name+'.json')
  const owner={sessionKey:'qq:private:55005',userId:55005,isOwner:true,kind:'private'}
  const cmd=(args,c={})=>p.commands['/私藏']({...owner,args,...(receipts?{verifiedOwnerInput:true}:{}),...c}).reply
  const message=(text,c={})=>p.hooks.onMessage?.({...owner,text,rawText:text,...c})
  const before=(q='',c={})=>p.hooks.onBeforeWake({sessionKey:owner.sessionKey,isOwnerSession:true,
    reason:'private',recentUserText:q,unreadCount:q?1:0,...c})
  const wake=(q='',c={})=>before(q,receipts?{replyDeliveryAvailable:true,...c}:c).extraPrompt||''
  const delivered=(replyDelivery,messages,c={})=>p.hooks.onReplyDelivered({sessionKey:owner.sessionKey,
    replyDelivery,messages,...c})
  // Only ask/chat auto-pair a verified turn. Tests using before/delivered
  // directly still control the exact order and identity of every callback.
  let pending
  const ask=q=>{
    message(q)
    const result=before(q,receipts?{replyDeliveryAvailable:true}:{})
    pending=result.requestReplyDelivery
    return result.extraPrompt||''
  }
  const send=(s,c={})=>{
    const token=pending
    pending=undefined
    p.hooks.onAfterReply({sessionKey:owner.sessionKey,
      triggerIsOwner:true,triggerUserId:String(owner.userId),messages:[s],...c})
    if(receipts && token) delivered(token,[s],c)
  }
  const open=()=>createPlugin(home,()=>time)
  let p=open()
  const view=()=>p.actions.view.run({})
  const action=(op,d={})=>p.actions.change.run({payload:{op,rev:view().rev,...d}})
  const restore=name=>action('recover',{name,ticket:p.actions.preview.run({payload:{name}}).ticket})
  return {owner,home,file,view,action,cmd,send,message,ask,wake,restore,before,delivered,
    again:()=>{pending=undefined;p=open()}, advance:ms=>{time+=ms},
    enable:(mode='推荐')=>{cmd(mode);ask('今天好')},
    proactive:()=>wake('',{reason:'proactiveCheck'}),
    chat:(q,s)=>{const h=ask(q);send(s);return h}}
}
