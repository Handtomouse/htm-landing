// In-memory offline suite. An existing automation runner can call run(page) on an empty page.
// No new profile, listener on a TCP port, exported files, persisted test data or mail transport.
const {createRequire}=require('node:module'),fs=require('node:fs'),A=require('node:assert/strict')
const {join}=require('node:path')
const exercise=require('./contact.recovery.cases.cjs')
const sizes=[[320,568],[390,340],[844,390],[1280,800]]
const files=['components/ContactModal.tsx','lib/contactSession.ts','lib/validation.ts','components/FooterCTAs.tsx','app/page.tsx']
function payload(src,base,globals){
 const use=createRequire(join(base,'package.json'))
 const ts=use('typescript'),babel=use('@babel/core')
 const umd=k=>fs.readFileSync(join(base,'node_modules',k,'umd',k+'.production.min.js'),'utf8')
 const mod=files.map(file=>{
  let source=src[file]
  const opts={target:ts.ScriptTarget.ES2022,esModuleInterop:true}
  if(source.includes('<style jsx')){
   const jsx=ts.transpileModule(source,{fileName:file,compilerOptions:{...opts,jsx:ts.JsxEmit.Preserve,module:ts.ModuleKind.ESNext}})
   source=babel.transformSync(jsx.outputText,{configFile:false,babelrc:false,filename:'contact.jsx',parserOpts:{plugins:['jsx']},plugins:[use('styled-jsx/babel')]}).code
  }
  const js=ts.transpileModule(source,{fileName:file,reportDiagnostics:true,compilerOptions:{...opts,jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS}})
  A.equal(js.diagnostics.length,0)
  return JSON.stringify('@/'+file.replace(/\.tsx?$/,''))+':function(require,exports,sessionStorage,navigator,fetch,setTimeout){\n'+js.outputText+'\n}'
 }).join(',\n')
 const disabled="window.fetch=window.open=()=>{throw Error('disabled in contact checks')}"
 const code=[disabled,umd('react'),umd('react-dom'),'const modules={'+mod+'};','const exercise='+exercise.toString()+';'].join(';\n')
 const css=globals.replace(/^@import 'tailwindcss';/,'').replace(/url\('data:[^']*'\)/g,'none')
 A.doesNotMatch(css,/@import|url\(|<\/style/i)
 return {css,code,sizes}
}
async function runCase(pack,width,height,awaitActivation=false){
 if(location.href!=='about:blank')throw Error('An empty, isolated test tab is required.')
 const key=crypto.getRandomValues(new Uint32Array(3)).join('-')
 const frame=document.createElement('iframe')
 frame.width=String(width)
 frame.height=String(height)
 frame.setAttribute('sandbox','allow-scripts')
 frame.style.cssText='border:none;position:absolute;left:0;top:0;width:'+width+'px;height:'+height+'px'
 const tag=JSON.stringify(key)
 const exerciseCode=';exercise(modules,'+JSON.stringify({width,height})+').then(value=>parent.postMessage({tag:'+tag+',value},"*"),e=>parent.postMessage({tag:'+tag+',error:String(e.stack||e).slice(0,650)},"*"));'
 // An opaque sandbox needs a browser gesture before it can move focus.
 const end=awaitActivation?';window.runContactChecks=()=>{'+exerciseCode+'}':exerciseCode
 const before='window.onerror=function(m,s,l){parent.postMessage({tag:'+tag+',error:String(m)+" line "+l},"*")};'
 const doc='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; form-action \'none\'; connect-src \'none\'; base-uri \'none\'"><style>'+pack.css+'</style><body><main id="test"></main><script>'+before+'</script><script>'+(pack.code+end).replace(/<\/script/gi,'<\\/script')+'</script>'
 return new Promise((resolve,reject)=>{
  const finish=(error,value)=>{clearTimeout(timer);window.removeEventListener('message',receive);frame.remove();if(error)reject(Error(error));else resolve(value)}
  const receive=e=>{if(e.source===frame.contentWindow&&e.data?.tag===key)finish(e.data.error,e.data.value)}
  const timer=setTimeout(()=>finish('Offline browser deadline '+width+'x'+height),28000)
  window.addEventListener('message',receive)
  frame.srcdoc=doc
  document.body.append(frame)
 })
}
function sourcePack(){
 const base=join(__dirname,'..')
 const read=f=>fs.readFileSync(join(base,f),'utf8')
 const src=Object.fromEntries(files.map(f=>[f,read(f)]))
 return payload(src,base,read('app/globals.css'))
}
async function run(page,pack=sourcePack()){
 A.equal(page.url(),'about:blank')
 const results=[]
 for(const [w,h] of pack.sizes){
  const ready=page.waitForFrame(f=>f.parentFrame()===page.mainFrame()&&f.url()==='about:srcdoc',{timeout:8000})
  const [result]=await Promise.all([
   page.evaluate(runCase,pack,w,h,true),
   ready.then(async frame=>{
    await frame.waitForFunction(()=>typeof window.runContactChecks==='function',{timeout:8000})
    await frame.evaluate(()=>{window.runContactChecks()})
   }),
  ])
  results.push(result)
 }
 for(const r of results){A.equal(r.requests,8);A.equal(r.checks.length,3)}
 return results
}
module.exports={run,runCase,payload}
