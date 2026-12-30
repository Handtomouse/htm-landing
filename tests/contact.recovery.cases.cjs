// Runs inside a network-denied, opaque-origin iframe. No real storage or clipboard.
module.exports=async function exercise(modules,settings) {
 const {width,height}=settings
 const errors=[],log=[],requests=[],storage=new Map()
 let root,api,opener,blocked=false,copyDenied=false,copied='',mode='refused',delayResolve
 const check=(v,label)=>{if(!v)throw Error(label)}
 const wait=ms=>new Promise(r=>setTimeout(r,ms))
 const until=async(fn,label,limit=90)=>{
  for(let i=0;i<limit;i++){if(fn())return;await wait(15)}
  throw Error('Timed out: '+label)
 }
 const el=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)]
 const field=k=>el('#contact-'+k),send=()=>el('button[type=submit]'),consent=()=>el('input[type=checkbox]')
 const copy=()=>el('.draft-actions button'),status=()=>el('#contact-outcome')?.textContent||''
 const data={name:'Zoë Test',email:'visitor+one@example.invalid',subject:'An identity & website',message:'A small design project.\nPlease send details.'}
 const store={
  getItem:k=>{if(blocked)throw Error('read blocked');return storage.get(k)||null},
  setItem:(k,v)=>{check(k==='contactDraft','unexpected storage key');if(blocked)throw Error('write blocked');storage.set(k,v)},
  removeItem:k=>{if(blocked)throw Error('delete blocked');storage.delete(k)}
 }
 const nav={clipboard:{async writeText(s){if(copyDenied)throw Error('denied');copied=s}}}
 const fake=async(url,opts)=>{
  check(url==='/api/contact'&&opts.method==='POST'&&opts.redirect==='error','wrong transport')
  const body=JSON.parse(opts.body)
  check(body.consent===true&&body.email===data.email&&!('edited' in body)&&!('storageBlocked' in body),'payload')
  requests.push(body)
  if(mode==='hold')await new Promise(resolve=>{delayResolve=resolve})
  if(mode==='negative')return Response.json({success:false})
  if(mode==='bad')return new Response('unreadable')
  if(mode==='refused')return Response.json({error:'Your message didn’t send.'},{status:502})
  if(mode==='timeout')return Response.json({error:'unknown'},{status:504})
  if(mode==='stalled')return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(Error('deadline'))))
  return Response.json({success:true,message:'Thanks for reaching out!'})
 }
 const h=React.createElement
 function fresh(){
  const cache={}
  function local(k){
   if(k==='react')return React
   if(k==='react-dom')return ReactDOM
   if(k==='styled-jsx/style')return ({children})=>h('style',null,children)
   if(['next/script','@/components/TerminalTypewriter','@/components/BattleSystem'].includes(k))return ()=>null
   if(cache[k])return cache[k]
   check(Object.hasOwn(modules,k),'missing module '+k)
   const out=cache[k]={}
   modules[k](local,out,store,nav,fake,(fn,ms,...args)=>setTimeout(fn,ms===12000?80:ms,...args))
   return out
  }
  return local
 }
 window.addEventListener('error',e=>errors.push(e.message))
 window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)))
 window.addEventListener('securitypolicyviolation',e=>errors.push(e.violatedDirective))
 window.addEventListener('click',e=>{if(e.target.closest('a'))e.preventDefault()})
 window.addEventListener('submit',e=>{if(!e.defaultPrevented)errors.push('uncaught form submit');e.preventDefault()})
 async function navigate(reload=false){
  if(root)root.unmount()
  if(reload||!api)api=fresh()
  root=ReactDOM.createRoot(el('#test'))
  root.render(h(api('@/app/page').default))
  const key='a[aria-label="Get in touch"]'
  await until(()=>el(key),'Home trigger')
  opener=el(key)
  check(opener.getAttribute('href')==='mailto:hello@handtomouse.org','fallback address')
  await wait(30)
 }
 async function open(){
  opener.focus();opener.click()
  await until(()=>el('[role=dialog]'),'open')
  await wait(35)
  await Promise.all(el('.contact-panel').getAnimations().map(a=>a.finished))
  check(all('[role=dialog]').length===1,'modal count')
  check(el('[role=dialog]').contains(document.activeElement),'focus entered')
 }
 async function close(done=false){
  if(done)el('.contact-done').click()
  else document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
  await until(()=>!el('[role=dialog]'),'dismiss')
  check(document.activeElement===opener,'focus restored')
 }
 async function input(k,value){
  const x=field(k)
  check(!x.disabled,'editable '+k)
  x.focus()
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(x),'value').set.call(x,value)
  x.dispatchEvent(new Event('input',{bubbles:true}))
  await Promise.resolve()
  check(document.activeElement===x,'focus did not jump '+k)
 }
 async function fill(){
  for(const k of Object.keys(data))await input(k,data[k])
  check(!consent().checked&&send().disabled,'new consent')
  consent().click();await until(()=>!send().disabled,'send enabled',200)
 }
 async function reachable(x,what){
  check(!!x,'missing '+what)
  x.scrollIntoView({block:'center',behavior:'instant'})
  await wait(12)
  const r=x.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
  const minHeight=x.matches('a,button')?44:1
  // Translated fractional coordinates can round a 44px box to 43.99997px.
  check(r.width>0&&x.offsetHeight>=minHeight&&r.height+0.001>=minHeight&&r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1&&x.contains(hit),what+' not reachable '+JSON.stringify(r))
  const panel=el('.contact-panel')
  check(panel.scrollWidth<=panel.clientWidth+1,'horizontal overflow '+what)
 }
 async function submit(kind){
  mode=kind
  const n=requests.length
  check(!send().disabled,'submission blocked '+kind)
  for(let i=0;i<3;i++)el('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))
  await until(()=>requests.length===n+1,'one attempt '+kind)
  if(kind!=='hold')await until(()=>status()&&!send().textContent.includes('SENDING'),'outcome '+kind)
  await wait(28)
  check(requests.length===n+1,'triple submit '+kind)
 }
 function intact(){
  for(const k of Object.keys(data))check(field(k).value===data[k],'preserve '+k)
  check(!el('.contact-done')&&!status().includes('Thanks'),'false receipt')
  check(el('.draft-actions a').getAttribute('href').startsWith('mailto:hello@handtomouse.org?'),'fallback missing')
 }
 await until(()=>innerWidth===width&&innerHeight===height,'frame viewport '+width+'x'+height)
 await navigate();await open();await fill()
 await submit('refused');intact()
 check(!status().includes('second copy')&&status().includes('didn’t send'),'clear refusal')
 for(const k of ['negative','bad','timeout','stalled']){
  await submit(k);intact()
  check(status().includes('second copy')&&send().textContent==='TRY AGAIN','uncertain '+k)
 }
 log.push('refusal, negative 200, unreadable 200, 504, interrupted response')
 await input('message',data.message+' Updated')
 check(status().includes('new enquiry')&&send().textContent==='SEND EDITED MESSAGE','edited state')
 check(send().getAttribute('aria-describedby')==='contact-outcome','edited action description')
 await reachable(el('#contact-outcome'),'edited warning')
 await reachable(send(),'edited action')
 await input('message',data.message)
 check(send().textContent==='TRY AGAIN','undo')
 await input('subject','New brief')
 const first=requests[0]
 await navigate(true);await open()
 check(!consent().checked&&status().includes('new enquiry')&&requests.length===5,'restore after edit')
 check(field('subject').value==='New brief','retained edit')
 consent().click();await wait(10)
 if(send().disabled)check(send().textContent==='PLEASE WAIT…','early retry label')
 await until(()=>!send().disabled,'restored send enabled',200)
 check(requests.length===5,'no automatic retry at deadline')
 await submit('hold');await close()
 await open()
 check(send().disabled&&send().textContent.includes('SENDING'),'same-page shared form')
 await close()
 await navigate();await open()
 check(send().disabled&&send().textContent.includes('SENDING'),'remounted page locked')
 check(requests.at(-1).draftId===first.draftId,'same draft')
 delayResolve();await until(()=>el('.contact-done'),'receipt')
 await wait(45);await reachable(el('.contact-done'),'Done')
 check(!storage.has('contactDraft')&&status().includes('Thanks'),'success')
 await close(true)
 log.push('edit, undo, module restart, consent, reopen and remount during submission, Done')
 blocked=true
 await navigate(true);await open()
 check(!el('#contact-storage'),'empty notice')
 await fill();await until(()=>el('#contact-storage'),'blocked storage')
 check(send().getAttribute('aria-describedby')==='contact-storage','storage description')
 await reachable(el('#contact-storage'),'storage note')
 check(!el('.draft-actions a')&&all('.draft-actions button').length===1,'copy only')
 await reachable(copy(),'copy before leaving');copy().click();await wait(15)
 check(copied===[data.subject,'',data.message,'',data.name,data.email].join('\n'),'exact copy')
 await input('message',data.message+' More')
 copyDenied=true
 await reachable(copy(),'copy denied');copy().click()
 await until(()=>el('textarea[readonly]'),'manual copy')
 const manual=el('textarea[readonly]')
 check(document.activeElement===manual&&manual.selectionStart===0&&manual.selectionEnd===manual.value.length&&manual.value.endsWith(data.email),'manual selection')
 check(requests.length===6,'copy must not submit')
 await input('message',data.message);await submit('timeout');intact()
 check(all('#contact-storage').length===1&&all('.draft-actions button').length===1,'one warning and copy')
 await reachable(copy(),'copy after timeout')
 await reachable(el('.draft-actions a'),'mail fallback')
 await input('subject','Revision')
 await reachable(send(),'edited after storage denial')
 await submit('success')
 check(!el('#contact-storage')&&requests.length===8,'success without storage')
 await close(true);root.unmount()
 check(!performance.getEntriesByType('resource').some(r=>/^https?:/.test(r.name)),'external resource')
 check(!errors.length,'browser errors '+errors.join(', '))
 log.push('storage blocked, copy, manual selection, fallback hit tests, focus restored')
 return {viewport:width+'x'+height,requests:requests.length,checks:log}
}
