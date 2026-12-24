import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
test('打包白名单忽略缓存和额外文件，产物可重现且不含测试资料',t=>{
  assert.ok(fs.existsSync('scripts/package.py'),'需要可复现的打包入口')
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'release-fixture-'))
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}))
  const id='hakimi-scrapbook'
  fs.mkdirSync(path.join(tmp,'scripts'))
  fs.copyFileSync('scripts/package.py',path.join(tmp,'scripts/package.py'))
  fs.copyFileSync('package.json',path.join(tmp,'package.json'))
  const target=path.join(tmp,'extensions',id)
  fs.cpSync(path.join('extensions',id),target,{recursive:true})
  fs.writeFileSync(path.join(target,'local-only.md'),'not part of this release')
  fs.mkdirSync(path.join(target,'.hakimi-cache'))
  fs.writeFileSync(path.join(target,'.hakimi-cache','book.json'),'fictional')
  const py=(...args)=>execFileSync(process.platform==='win32'?'python':'python3',args,{cwd:tmp,encoding:'utf8',windowsHide:true})
  py('scripts/package.py')
  const file=fs.readdirSync(path.join(tmp,'dist')).find(p=>p.endsWith('.zip'))
  const zip=path.join(tmp,'dist',file)
  const bytes=fs.readFileSync(zip)
  assert.ok(bytes.length>1000)
  const names=py('-m','zipfile','-l',zip)
  const dir=path.join(tmp,'unpacked')
  py('-m','zipfile','-e',zip,dir)
  const meta=JSON.parse(fs.readFileSync(path.join(dir,'extension.json')))
  assert.equal(meta.version,'0.2.2')
  assert.equal(file,id+'-v'+meta.version+'.zip')
  assert.deepEqual(meta.capabilities,['filesystem'])
  const smoke=execFileSync(process.execPath,['--input-type=module','-e',
    "import app,{demoHTML} from './unpacked/index.mjs';console.log(app.version,app.actions.panel.run().html.includes('留着给你'),demoHTML().includes('看看后来'))"],
    {cwd:tmp,encoding:'utf8',windowsHide:true})
  assert.equal(smoke.trim(),meta.version+' true true')
  assert.match(names,/extension.json/)
  assert.match(names,/panel.html/)
  assert.doesNotMatch(names,/local-only|book.json|cache|scripts|test\//)
  py('scripts/package.py')
  assert.deepEqual(fs.readFileSync(zip),bytes)
})
