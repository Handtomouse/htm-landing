'use strict'
// Run from the built site root. No HTTP server, form submission or mail app.
// Requires Chrome, puppeteer-core, a fresh scratch directory and an offline build.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const pp = require(process.env.PUPPETEER_CORE || 'puppeteer-core')
const addresses = require('./contact.emails.cjs')
const dist = path.resolve('.next')
assert(process.env.TMPDIR, 'Set TMPDIR to your private scratch directory')
const scratch = fs.mkdtempSync(path.join(process.env.TMPDIR, 'contact-'))
const origin = 'https://enquiry.invalid'
const email = 'mailto:hello@handtomouse.org'
const open = '[aria-label="Get in touch"]'
const send = '[role="dialog"] button[type="submit"]'
const status = '[role="dialog"] [role="status"]'
const data = { name: 'Zoë Test', email: 'visitor+test@example.invalid', subject: 'Café & design #1?',
  message: 'Could we talk about a new identity?\nOne more line.' }
const errors = [], attempts = []
const redirect = JSON.parse(fs.readFileSync(path.join(dist, 'routes-manifest.json'))).redirects.find(r => r.source === '/contact')
assert.equal(redirect.statusCode, 307)
assert.equal(redirect.destination, '/about#contact')
assert(!process.env.RESEND_API_KEY && !process.env.NOTIFICATION_EMAIL, 'Run without mail credentials')

// Only the built contact handler can call the stub. No forwarding to the provider.
let active = null
// Simulate a receipt recorded before a response was lost. Match both the
// real SDK header and serialized payload, including after a page reload.
const deliveries = new Map()
globalThis.fetch = async (url, init) => {
  const a = active
  if (!a || new URL(url).pathname !== '/emails' || init.method !== 'POST') {
    errors.push('Unexpected SDK request')
    throw Error('offline')
  }
  a.calls++
  const body = JSON.parse(init.body)
  a.key = new Headers(init.headers).get('Idempotency-Key')
  a.subject = body.subject
  a.recipient = [body.to].flat().join(',')
  a.reply = body.reply_to
  if (a.mode === 'timeout' || a.mode === 'accepted') {
    const previous = deliveries.get(a.key)
    if (previous && previous !== init.body) return Response.json({
      name: 'invalid_idempotent_request', statusCode: 409, message: 'different payload',
    }, { status: 409 })
    a.replay = !!previous
    deliveries.set(a.key, init.body)
    if (a.mode === 'timeout') await wait(8200)
    return Response.json({ id: 'fake-confirmed' })
  }
  return Response.json({ name: 'validation_error', statusCode: 403, message: 'declined fixture' }, { status: 403 })
}
process.env.RESEND_API_KEY = 'offline-fixture'
process.env.NOTIFICATION_EMAIL = 'sink@example.invalid'
const post = require(path.join(dist,'server/app/api/contact/route.js')).routeModule.userland.POST
delete process.env.RESEND_API_KEY

async function simulate(mode, body) {
  const a = { mode, calls: 0, consent: body.consent, draftId: body.draftId }
  attempts.push(a)
  if (['unreadable','negative','absent','stalled'].includes(mode)) {
    a.code = 200
    return { status: 200, text: {unreadable:'<html>', negative:'{"success":false}', absent:'{}'}[mode] }
  }
  assert.equal(active, null)
  active = a
  try {
    if (mode === 'unchecked') delete body.consent
    const req = new Request(origin+'/api/contact', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '192.0.2.'+attempts.length },
      body: JSON.stringify(body),
    })
    const reply = await post(req)
    a.code = reply.status
    return { status: reply.status, text: await reply.text() }
  } finally { active = null }
}

function init() {
  const saved = window.fetch.bind(window)
  window.testMode = 'refused'
  window.testSubmits = 0
  // Never read or write a user's system clipboard, even on the success path.
  window.copies = []
  window.copyMode = 'ok'
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    async writeText(text) {
      if (window.copyMode === 'deny') throw new DOMException('Test denial', 'NotAllowedError')
      window.copies.push(text)
    },
  } })
  for (const method of ['getItem','setItem','removeItem']) {
    const real = Storage.prototype[method]
    Storage.prototype[method] = function (key, ...args) {
      if (window.blockDraft && key === 'contactDraft') throw new DOMException('Blocked for test', 'SecurityError')
      return real.call(this, key, ...args)
    }
  }
  window.fetch = async (url, opt) => {
    if (new URL(url?.url || url, location.href).pathname !== '/api/contact') return saved(url, opt)
    window.testSubmits++
    if (opt.method !== 'POST' || opt.redirect !== 'error') throw Error('Unexpected contact request')
    const reply = await window.testContact(window.testMode, JSON.parse(opt.body))
    if (window.testMode === 'stalled') {
      return { ok: true, json: () => new Promise((resolve, reject) => {
        opt.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), {once:true})
      }) }
    }
    return new Response(reply.text, { status: reply.status })
  }
  // A failed hydration must never open an email client during a test.
  document.addEventListener('click', ev => {
    if (ev.target.closest('a[href^="mailto:"]')) ev.preventDefault()
  }, true)
}

async function localOnly(session, {requestId, request}) {
  const u = new URL(request.url)
  const deny = () => session.send('Fetch.failRequest', {requestId, errorReason:'BlockedByClient'})
  if (request.method !== 'GET') {
    errors.push('network attempt: '+request.method)
    return deny()
  }
  if (u.origin !== origin) return deny()
  function respond(responseCode, headers, bytes) {
    const responseHeaders = Object.entries(headers).map(([name,value])=>({name,value}))
    return session.send('Fetch.fulfillRequest', {
      requestId, responseCode, responseHeaders, body: bytes?.toString('base64'),
    })
  }
  if (u.pathname === '/contact') return respond(redirect.statusCode, {Location:redirect.destination})
  const p = decodeURIComponent(u.pathname)
  if (p.includes('..')) return deny()
  let file
  if (p.startsWith('/_next/static/')) file = p.slice(7)
  else if (['/','/about'].includes(p)) {
    file = 'server/app' + (p === '/' ? '/index' : p) + (request.headers.RSC ? '.rsc' : '.html')
  } else return respond(204, {})
  const types = {'.html':'text/html; charset=utf-8','.rsc':'text/x-component','.js':'application/javascript','.css':'text/css','.woff2':'font/woff2'}
  return respond(200, {'Content-Type':types[path.extname(file)] || 'application/octet-stream'}, fs.readFileSync(path.join(dist,file)))
}

let page
async function start(browser, width, height) {
  page = await browser.newPage()
  page.setDefaultTimeout(11000)
  page.setDefaultNavigationTimeout(30000)
  page.on('pageerror', e => errors.push(String(e)))
  page.on('response', r => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) errors.push('external response') })
  await page.setViewport({width,height,deviceScaleFactor:1,isMobile:width<600,hasTouch:width<600})
  await page.setOfflineMode(true)
  // Fulfil directly from built files without waiting for paired network events.
  const session = await page.createCDPSession()
  session.on('Fetch.requestPaused', event => {
    localOnly(session,event).catch(err=>{
      errors.push(String(err))
      session.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'Failed'}).catch(()=>{})
    })
  })
  await session.send('Fetch.enable',{patterns:[{urlPattern:'*'}]})
  await page.exposeFunction('testContact',simulate)
  await page.evaluateOnNewDocument(init)
}
async function home(blocked=false) {
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>!!window.next?.version)
  await wait(450)
  if (blocked) await page.evaluate(()=>{ window.blockDraft=true })
  const link = await page.$eval(open,e=>e.getAttribute('href'))
  if (link !== null) assert.equal(link,email)
  await show()
}
async function show() {
  await page.focus(open)
  await page.keyboard.press('Enter')
  await page.waitForSelector('#contact-name')
  await wait(350)
}
async function close() {
  await page.keyboard.press('Escape')
  await wait(150)
  assert(await page.$eval(open, e=>document.activeElement===e))
}

async function fill() {
  await page.evaluate(d=>{
    for(const [k,v] of Object.entries(d)){
      const el = document.getElementById('contact-'+k)
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,v)
      el.dispatchEvent(new Event('input',{bubbles:true}))
    }
  },data)
  await wait(60)
  assert(await page.$eval(send,e=>e.disabled))
  await page.click('[role="dialog"] input[type=checkbox]')
  await page.waitForFunction(sel=>!document.querySelector(sel)?.disabled,{},send)
}

async function checkEmails() {
  await page.evaluate(({valid,invalid,initial})=>{
    const input = document.querySelector('#contact-email')
    const submit = document.querySelector('[role=dialog] button[type=submit]')
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
    for (const value of [...valid, ...invalid, initial]) {
      set.call(input,value)
      input.dispatchEvent(new Event('input',{bubbles:true}))
      const expected = !invalid.includes(value)
      if (submit.disabled === expected || (expected && !input.validity.valid)) {
        throw Error('Modal disagrees with the API on '+JSON.stringify(value))
      }
    }
  },{...addresses,initial:data.email})
  console.log('Address parity:', addresses.valid.length,'valid and',addresses.invalid.length,'invalid examples')
}

async function checkCopy() {
  const initial = await state()
  const before = attempts.length
  const button = status + ' button'
  const expected = [data.subject,'',data.message,'',data.name,data.email].join('\n')
  assert.equal(await page.$eval(button,b=>b.type),'button')
  await page.focus(button)
  await page.keyboard.press('Enter')
  await page.waitForFunction(sel=>document.querySelector(sel)?.innerText==='Copied',{},button)
  assert.deepEqual(await page.evaluate(()=>window.copies),[expected])
  assert.equal((await state()).sent,false)
  assert.deepEqual((await state()).stored,initial.stored)
  await page.focus('#contact-message')
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  assert.equal(await page.$eval(button,b=>b.innerText),'Copy draft')
  await page.evaluate(()=>{ window.copyMode='deny' })
  await page.click(button)
  const fallback = status+' textarea[readonly]'
  await page.waitForSelector(fallback)
  const manual = await page.$eval(fallback,e=>[e.value,document.activeElement===e,e.selectionStart,e.selectionEnd])
  const edited = [data.subject,'',(await state()).fields.message,'',data.name,data.email].join('\n')
  assert.deepEqual(manual,[edited,true,0,edited.length])
  assert.deepEqual(await page.evaluate(()=>window.copies),[expected])
  assert.equal(await page.$eval(button,b=>b.innerText),'Copy draft')
  assert.equal(attempts.length,before)
  assert.equal((await state()).stored.draftId,initial.stored.draftId)
  await page.evaluate(d=>{
    const el=document.querySelector('#contact-message')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,d.message)
    el.dispatchEvent(new Event('input',{bubbles:true}))
    window.copyMode='ok'
  },data)
  console.log('Copy uses current draft, clears on edit, denial selects manual text, no extra POST')
}

async function state() {
  return page.evaluate(keys=>{
    const q = sel=>document.querySelector(sel)
    const panel = q('[role=dialog]')?.firstElementChild
    const s = q('[role=dialog] [role=status]')
    const region = s?.getBoundingClientRect(), box = panel?.getBoundingClientRect()
    const visible = !!region && region.height>0 && region.top>=Math.max(0,box.top)-1 &&
      region.bottom<=Math.min(innerHeight,box.bottom)+1 && region.left>=-1 && region.right<=innerWidth+1
    return {
      fields: Object.fromEntries(keys.map(k=>[k,q('#contact-'+k)?.value])),
      stored: window.blockDraft ? 'blocked' : JSON.parse(sessionStorage.getItem('contactDraft')),
      checked:q('[role=dialog] input[type=checkbox]')?.checked,
      sent:q('[role=dialog] button[type=submit]')?.innerText.includes('SENT'),
      text:s?.innerText, focused:document.activeElement===s, visible,
      href:s?.querySelector('a')?.href, overflow:panel?.scrollWidth>panel?.clientWidth+1,
    }
  },Object.keys(data))
}

async function attempt(mode, code, calls, blocked = false) {
  const before = attempts.length
  const prevUncertain = (await state()).stored?.mayHaveSent === true
  const prev = await page.evaluate(m=>{
    window.testMode=m
    const n=window.testSubmits
    if(m !== 'accepted') {
      const form=document.querySelector('[role=dialog] form')
      for(let i=0;i<3;i++) form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))
    }
    return n
  },mode)
  if(mode==='accepted') await page.click(send)
  await page.waitForFunction(n=>window.testSubmits>n,{},prev)
  await page.waitForSelector(status,{timeout:14500})
  await wait(450)
  const result = await state()
  const a = attempts[before]
  assert.equal(attempts.length-before,1,mode)
  assert.equal(await page.evaluate(()=>window.testSubmits),prev+1)
  assert.equal(a.consent,true)
  assert.match(a.draftId,/^[a-f0-9]{32}$/)
  assert.equal(a.calls,calls,mode)
  assert.equal(a.code,code,mode)
  if (calls) {
    assert.match(a.key,/^contact\/[a-f0-9]{64}$/)
    assert.equal(a.subject,'📬 Contact Form: '+data.subject)
    assert.equal(a.reply,data.email)
    assert.equal(a.recipient,'sink@example.invalid')
  }
  assert.ok(result.visible && !result.overflow && result.focused, JSON.stringify(result))
  if(mode==='accepted'){
    assert.ok(result.sent && !result.href && !result.stored)
    assert.equal(await page.$(status+' button'),null)
  } else {
    assert.ok(!result.sent && !/thanks|thank you/i.test(result.text), result.text)
    assert.deepEqual(result.fields,data)
    const uncertain = ['negative','unreadable','absent','timeout','stalled'].includes(mode) || prevUncertain
    assert.equal(result.text.includes('second copy'),uncertain)
    assert.equal(result.text.includes('Open email draft'),uncertain)
    if (uncertain) {
      assert.match(result.text,/already have your message/)
      assert.equal(await page.$eval(send,e=>e.innerText.trim()),'TRY AGAIN')
    }
    assert.deepEqual(result.stored,blocked ? 'blocked' :
      {...data, draftId:a.draftId, ...(uncertain ? {mayHaveSent:true} : {})})
    const fallback=new URL(result.href)
    assert.equal(fallback.protocol+fallback.pathname,email)
    assert.equal(fallback.searchParams.get('subject'),data.subject)
    assert.equal(fallback.searchParams.get('body'),[data.message,'',data.name,data.email].join('\r\n').replace(/(?<!\r)\n/g,'\r\n'))
  }
  console.log(page.viewport().width,mode,code,result.sent?'click => 1 POST, provider calls':'3 events => 1 POST, provider calls',calls,
    result.sent?'confirmed, draft removed':'draft intact, fallback matches, no thanks')
}
async function target(path) {
  await page.goto(origin+path,{waitUntil:'domcontentloaded'})
  await page.waitForSelector('#contact .about-mail')
  await wait(750)
  assert.equal(page.url(),origin+'/about#contact')
  const where = await page.evaluate(()=>{
    const a = document.querySelector('#contact .about-mail')
    const r = a.getBoundingClientRect()
    if (!a.contains(document.elementFromPoint(r.left + r.width/2, r.top + r.height/2))) throw Error('Hidden contact address')
    return [a.href.split('?')[0],document.querySelectorAll('#contact').length,r.top,r.bottom,innerHeight]
  })
  assert.equal(where[0],email)
  assert.equal(where[1],1)
  assert.ok(where[2]>=0 && where[3]<=where[4],JSON.stringify(where))
  console.log(page.viewport().width,path,'=> /about#contact, email visible',where.slice(2))
}
async function run() {
  const browser = await pp.launch({
    executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    pipe:true, headless:true, userDataDir:path.join(scratch,'profile'),
    args:['--no-first-run','--disable-background-networking','--no-default-browser-check','--disable-extensions',
      '--disable-sync','--disable-component-update','--disable-domain-reliability','--disable-crash-reporter',
      '--use-mock-keychain','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disk-cache-dir='+path.join(scratch,'cache')],
  })
  try {
    const isolated = await browser.newPage()
    try {
      await isolated.setOfflineMode(true)
      const checks = await require('./contact.recovery.cjs').run(isolated)
      console.log('PASS recovery, edits and blocked storage',checks.map(c=>c.viewport))
    } finally { await isolated.close() }
    await start(browser,390,844)
    await home()
    await fill()
    await checkEmails()
    await page.focus(send)
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Close contact form modal')
    // Check the reverse boundary using an actual held Shift key.
    await page.focus('[aria-label="Close contact form modal"]')
    await page.keyboard.down('Shift')
    await page.keyboard.press('Tab')
    await page.keyboard.up('Shift')
    assert(await page.$eval(send,e=>document.activeElement===e))
    await wait(1900)
    await attempt('refused',502,1)
    await checkCopy()
    await close()
    await show()
    assert.deepEqual((await state()).fields,data)
    await home()
    let restored = await state()
    assert.deepEqual(restored.fields,data)
    assert.equal(restored.checked,false)
    assert(await page.$eval(send,e=>e.disabled))
    console.log('Keyboard focus wraps, Escape returns focus. Reload restores text but requires consent again.')
    await page.click('[role=dialog] input[type=checkbox]')
    await wait(2000)
    await attempt('unchecked',400,0)
    await attempt('negative',200,0)
    await attempt('unreadable',200,0)
    await attempt('absent',200,0)
    await attempt('timeout',504,1)
    const late = attempts.at(-1)
    assert.equal(late.replay,false)
    await home()
    const retry = await state()
    assert.deepEqual(retry.fields,data)
    assert.equal(retry.checked,false)
    assert.equal(retry.stored.draftId,late.draftId)
    assert.equal(retry.stored.mayHaveSent,true)
    assert.ok(retry.visible && retry.focused && retry.text.includes('second copy'))
    assert.equal(await page.evaluate(()=>window.testSubmits),0)
    await page.click('[role=dialog] input[type=checkbox]')
    await wait(2000)
    await attempt('accepted',200,1)
    assert.equal(attempts.at(-1).key,late.key)
    assert.equal(attempts.at(-1).replay,true)
    assert.equal(deliveries.size,1)
    console.log('Timeout, reload, fresh consent and manual retry => same SDK key and body, 1 simulated delivery')
    // Stay open beyond the former three-second timer. Done cannot resubmit.
    await wait(3500)
    const receipt = await state()
    assert.ok(receipt.sent && receipt.visible && receipt.focused && !receipt.stored)
    const beforeDismiss = attempts.length
    await page.keyboard.press('Tab')
    assert.deepEqual(await page.evaluate(()=>{
      const b = document.activeElement
      const r = b.getBoundingClientRect()
      return [b.type, b.textContent.trim(), b === document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)]
    }), ['button','Done',true])
    await page.keyboard.press('Enter')
    await page.waitForFunction(()=>!document.querySelector('[role=dialog]'))
    assert(await page.$eval(open,e=>document.activeElement===e))
    await show()
    const fresh = await state()
    assert.ok(Object.values(fresh.fields).every(v=>!v) && !fresh.checked && !fresh.text && !fresh.stored)
    assert.equal(attempts.length,beforeDismiss)
    console.log('Confirmation stays visible until Done, focus returns and a fresh enquiry starts empty')
    await fill()
    await wait(2000)
    await attempt('refused',502,1)
    assert.notEqual(attempts.at(-1).key,late.key)
    console.log('New enquiry after success with identical text => different SDK key')
    await target('/contact')
    await page.close()
    await start(browser,1280,800)
    await home()
    await fill()
    await attempt('stalled',200,0)
    await attempt('refused',502,1)
    await target('/contact')
    await page.close()
    await start(browser,320,568)
    await home()
    await fill()
    await wait(2000)
    await attempt('refused',502,1)
    await target('/about#contact')
    await home(true)
    await fill()
    await wait(1900)
    await attempt('refused',502,1,true)
    const inMemory = attempts.at(-1).key
    await close()
    await show()
    assert.deepEqual((await state()).fields,data)
    await attempt('refused',502,1,true)
    assert.equal(attempts.at(-1).key,inMemory)
    await home(true)
    assert.ok(Object.values((await state()).fields).every(v=>!v))
    console.log('Storage blocked: draft survives close and reopen, lost on reload')
    assert.deepEqual(errors,[])
    console.log('PASS',attempts.length,'actions, 0 page errors, 0 external responses, no real submissions')
  } finally { await browser.close() }
}
run().catch(e=>{console.error(e, errors);process.exitCode=1})
