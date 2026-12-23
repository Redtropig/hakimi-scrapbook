import fs from 'node:fs'
import path from 'node:path'
import plugin from '../extensions/hakimi-scrapbook/index.mjs'

const dest=path.resolve('dist','preview.html')
fs.mkdirSync(path.dirname(dest),{recursive:true})
const st=fs.lstatSync(dest,{throwIfNoEntry:false})
if(fs.realpathSync(path.dirname(dest))!==path.dirname(dest) || st && (!st.isFile()||st.nlink!==1)) {
  throw new Error('Unexpected preview destination')
}
const {html}=plugin.actions.panel.run()
fs.writeFileSync(dest,html,'utf8')
console.log('Offline demo: dist/preview.html')
