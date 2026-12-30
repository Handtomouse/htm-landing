'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')
const next = require('next/server')

const input = {
  name: 'Zoë Test', email: 'visitor+test@example.invalid', subject: 'Design & web',
  message: 'A new identity for our café.', consent: true, elapsedMs: 2500,
}
const accepted = { data: { id: 'fake-acceptance' }, error: null }

// Compile the actual route and helpers once. Give each test fresh limiter state,
// a virtual deadline, an isolated environment and no real SDK or network access.
const compiled = new Map()
function fixture(deliver = () => accepted, hasKey = true) {
  const calls = []
  const timers = new Map()
  const process = { env: { NODE_ENV: 'production', NOTIFICATION_EMAIL: 'sink@example.invalid' } }
  if (hasKey) process.env.RESEND_API_KEY = 'fake'
  class Resend {
    emails = { send: async (payload, options) => {
      calls.push(payload)
      return deliver(payload, options)
    } }
  }

  function load(name) {
    if (name === 'next/server') return next
    if (name === 'node:crypto') return require(name)
    if (name === 'resend') return { Resend }
    assert.ok(['@/app/api/contact/route', '@/lib/env', '@/lib/validation'].includes(name), name)
    const file = resolve(__dirname, '..', name.slice(2) + '.ts')
    if (!compiled.has(file)) {
      compiled.set(file, ts.transpileModule(readFileSync(file, 'utf8'), {
        fileName: file,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText)
    }
    const exports = {}
    runInNewContext(compiled.get(file), {
      exports, require: load, process,
      setTimeout(fn, ms) { timers.set(fn, ms); return fn },
      clearTimeout(fn) { timers.delete(fn) },
    }, { filename: file })
    return exports
  }

  const { POST } = load('@/app/api/contact/route')
  async function post(body = input) {
    const req = new next.NextRequest('https://site.invalid/api/contact', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const response = await POST(req)
    const json = await response.json()
    assert.equal(timers.size, 0, 'deadline must be cleared')
    if (!response.ok) {
      assert.ok(json.error)
      assert.notEqual(json.success, true)
      assert.ok(!JSON.stringify(json).includes(input.email), 'error includes private data')
    }
    return { status: response.status, json }
  }
  return { calls, post, timers }
}

test('only boolean true is consent, and corrections do not spend the send quota', async () => {
  const { calls, post } = fixture()
  for (const consent of [undefined, false, null, 'true', 'false', 1, {}, []]) {
    const result = await post({ ...input, consent })
    assert.equal(result.status, 400, 'consent=' + JSON.stringify(consent))
    assert.match(result.json.error, /consent/i)
  }
  assert.equal(calls.length, 0)
  assert.equal((await post()).status, 200)
  assert.equal(calls.length, 1)
})

test('an acceptance ID confirms one message with the visitor as Reply-To', async () => {
  const { calls, post } = fixture()
  const { status, json } = await post()
  assert.equal(status, 200)
  assert.equal(json.success, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].to, 'sink@example.invalid')
  assert.equal(calls[0].replyTo, input.email)
  assert.equal(calls[0].subject, '📬 Contact Form: Design & web')
  assert.match(calls[0].html, /Design &amp; web/)
})

test('no provider configuration means no attempt and no thanks', async () => {
  const { calls, post } = fixture(undefined, false)
  assert.equal((await post()).status, 503)
  assert.equal(calls.length, 0)
})

for (const [name, deliver] of [
  ['refusal', () => ({ data: null, error: { statusCode: 403, message: input.email } })],
  ['provider outage', () => ({ data: null, error: { statusCode: 503 } })],
  ['contradictory receipt', () => ({ ...accepted, error: { statusCode: 400 } })],
  ['interrupted connection', () => { throw new Error(input.email) }],
  ['missing ID', () => ({ data: {} })],
  ['empty ID', () => ({ data: { id: '  ' } })],
  ['non-string ID', () => ({ data: { id: 42 } })],
]) {
  test(name + ' fails without replaying the request', async () => {
    const { calls, post } = fixture(deliver)
    assert.equal((await post()).status, 502)
    assert.equal(calls.length, 1)
  })
}

test('8 second timeout stays unconfirmed even if a receipt arrives later', async () => {
  let finish
  const { calls, post, timers } = fixture(() => new Promise(resolve => { finish = resolve }))
  const pending = post()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual([...timers.values()], [8000])
  const [expire] = timers.keys()
  expire()
  assert.equal((await pending).status, 504)
  finish(accepted)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls.length, 1)
})

test('spam guards and the three-attempt limit still apply', async () => {
  const { calls, post } = fixture()
  assert.equal((await post({ ...input, website: 'bot' })).status, 400)
  assert.equal((await post({ ...input, elapsedMs: 1999 })).status, 400)
  assert.equal(calls.length, 0)
  for (let i = 0; i < 3; i++) assert.equal((await post()).status, 200)
  assert.equal((await post()).status, 429)
  assert.equal(calls.length, 3)
})

const draft = { ...input, draftId: 'a'.repeat(32) }

test('a manual retry after late acceptance recovers the receipt, even on another worker', async () => {
  const receipts = new Map()
  const attempts = []
  let finish
  function deliver(payload, options) {
    const key = options?.idempotencyKey
    attempts.push(key)
    const previous = key && receipts.get(key)
    if (previous) {
      assert.equal(JSON.stringify(payload), previous)
      return accepted
    }
    receipts.set(key || attempts.length, JSON.stringify(payload))
    if (attempts.length === 1) return new Promise(resolve => { finish = resolve })
    return accepted
  }
  const first = fixture(deliver)
  const pending = first.post(draft)
  await new Promise(resolve => setImmediate(resolve))
  first.timers.keys().next().value()
  assert.equal((await pending).status, 504)
  finish(accepted)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(attempts.length, 1)
  const retry = await fixture(deliver).post({ ...draft, elapsedMs: 45000, timestamp: 123 })
  assert.equal(retry.status, 200)
  assert.equal(receipts.size, 1, 'only one provider delivery')
  assert.equal(attempts.length, 2)
  assert.match(attempts[0], /^contact\/[0-9a-f]{64}$/)
  assert.equal(attempts[1], attempts[0])
})

test('a new draft or a change to any field is a different send', async () => {
  const keys = new Set()
  for (const change of [{}, { draftId: 'b'.repeat(32) }, { name: 'Other' },
    { email: 'other@example.invalid' }, { subject: 'Other' }, { message: 'Another project' }]) {
    const { post } = fixture((_, options) => {
      keys.add(options?.idempotencyKey)
      return accepted
    })
    assert.equal((await post({ ...draft, ...change })).status, 200)
  }
  assert.equal(keys.size, 6)
})

test('an in-progress or conflicting resend remains unconfirmed', async () => {
  const { post } = fixture(() => ({ data: null, error: { statusCode: 409 } }))
  const { status, json } = await post(draft)
  assert.equal(status, 502)
  assert.match(json.error, /couldn’t confirm/)
})

test('field corrections leave all three attempts, and the fourth send still stops', async () => {
  const { post, calls } = fixture()
  for (const change of [{ name: 'A' }, { email: 'invalid' }, { subject: ' ' },
    { message: 'short' }, { message: 'x'.repeat(1001) }]) {
    assert.equal((await post({ ...draft, ...change })).status, 400)
  }
  assert.equal(calls.length, 0)
  for (const subject of ['First', 'Second', 'Third']) {
    assert.equal((await post({ ...draft, subject })).status, 200)
  }
  assert.equal((await post(draft)).status, 429)
  assert.equal(calls.length, 3)
})

test('plain subject preserves punctuation, HTML is escaped, and unsupported input never sends', async () => {
  const { post, calls } = fixture()
  const subject = "O’Neil's <studio> & \"print\" 🎨"
  assert.equal((await post({ ...draft, subject })).status, 200)
  assert.equal(calls[0].subject, '📬 Contact Form: ' + subject)
  assert.ok(calls[0].html.includes('O’Neil&#039;s &lt;studio&gt; &amp; &quot;print&quot; 🎨'))
  for (const change of [{ subject: 'one\r\ntwo' }, { subject: 'one\ntwo' },
    { draftId: 'bad' }, { draftId: 1 }, { draftId: null }]) {
    assert.equal((await post({ ...draft, ...change })).status, 400)
  }
  assert.equal(calls.length, 1)
})

const addresses = require('./contact.emails.cjs')

test('the contact API keeps valid aliases, casing and punctuation in Reply-To', async () => {
  for (const email of addresses.valid) {
    const { post, calls } = fixture()
    assert.equal((await post({ ...draft, email })).status, 200, email)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].replyTo, email.trim())
  }
})

test('invalid contact addresses never reach the provider or exhaust attempts', async () => {
  const { post, calls } = fixture()
  for (const email of [...addresses.invalid, null, 7, {}, 'a@example.co\r\n', 'a\u0000@studio.co']) {
    assert.equal((await post({ ...draft, email })).status, 400, String(email))
  }
  assert.equal(calls.length, 0)
  assert.equal((await post(draft)).status, 200)
  assert.equal(calls.length, 1)
})

// Recreate the client module on reload, retaining only the tab's session storage.
function draftSession(saved = new Map(), denied = false) {
  const file = resolve(__dirname, '..', 'lib/contactSession.ts')
  const source = ts.transpileModule(readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const api = {}
  const access = () => {
    if (denied) throw Error('Storage denied')
    return saved
  }
  runInNewContext(source, {
    exports: api, crypto: require('node:crypto').webcrypto,
    sessionStorage: {
      getItem: k => access().get(k) ?? null,
      setItem: (k, v) => access().set(k, v),
      removeItem: k => access().delete(k),
    },
    require(name) {
      assert.equal(name, 'react')
      return { useSyncExternalStore: (_, get) => get(), useEffect: fn => fn() }
    },
  }, { filename: file })
  const read = () => api.useContactDraft(true)
  read()
  return { ...api, read, allowStorage() { denied = false } }
}

test('in-flight enquiry locks across remounts and ignores stale completions', () => {
  const saved = new Map()
  const d = draftSession(saved)
  d.editDraft({ message: input.message })
  const first = d.read()
  const pending = d.startSend(first)
  assert.equal(d.startSend(first), undefined)
  assert.equal(d.startSend(d.read()), undefined)
  d.editDraft({ message: 'Overwrite' })
  assert.equal(d.read(), pending)
  const restored = draftSession(saved).read()
  assert.equal(restored.status, 'error')
  assert.equal(restored.mayHaveSent, true)
  assert.equal(restored.draftId, first.draftId)
  d.finishSend(pending, 'uncertain', d.UNCONFIRMED)
  const retry = d.startSend(d.read())
  d.finishSend(pending, 'success', 'Late')
  assert.equal(d.read(), retry)
  d.finishSend(retry, 'success', 'Received')
  assert.equal(d.read().status, 'success')
  assert.equal(saved.size, 0)
  d.dismissReceipt(d.read())
  assert.equal(d.read().message, '')
  d.editDraft({ message: input.message })
  assert.notEqual(d.read().draftId, first.draftId)
})

test('editing an unconfirmed enquiry warns on material changes and after reload', () => {
  const saved = new Map()
  const d = draftSession(saved)
  d.editDraft({ message: input.message })
  d.finishSend(d.startSend(d.read()), 'uncertain', d.UNCONFIRMED)
  d.editDraft({ message: 'Revised' })
  assert.equal(d.read().edited, true)
  d.editDraft({ message: ' ' + input.message + ' ' })
  assert.equal(d.read().edited, false)
  d.editDraft({ message: 'Revised' })
  d.finishSend(d.startSend(d.read()), 'error', 'Retry refused')
  const stored = JSON.parse(saved.get('contactDraft'))
  assert.equal(stored.edited, true)
  assert.equal(stored.mayHaveSent, true)
  assert.equal(JSON.stringify(stored).includes(input.message), false)
  const reloaded = draftSession(saved)
  assert.equal(reloaded.read().edited, true)
  assert.equal(reloaded.read().message, 'Revised')
  reloaded.editDraft({ message: '' })
  assert.equal(saved.size, 0)
})

test('blocked storage preserves the in-memory draft until saving resumes', () => {
  const saved = new Map()
  const d = draftSession(saved, true)
  assert.equal(d.read().storageBlocked, false)
  d.editDraft({ name: input.name })
  assert.equal(d.read().storageBlocked, true)
  assert.equal(d.read().name, input.name)
  assert.equal(saved.size, 0)
  d.allowStorage()
  d.editDraft({ subject: input.subject })
  assert.equal(d.read().storageBlocked, false)
  assert.equal(draftSession(saved).read().name, input.name)
})

test('a blocked removal cannot undo a receipt and a newer draft survives recovery', () => {
  const saved = new Map()
  const d = draftSession(saved)
  d.editDraft({ message: input.message })
  const pending = d.startSend(d.read())
  const deny = () => { throw Error('Storage access revoked') }
  saved.delete = deny
  saved.set = deny
  d.finishSend(pending, 'success', 'Received')
  assert.equal(d.read().status, 'success')
  assert.equal(d.read().pendingClear, pending.draftId)
  delete saved.delete
  delete saved.set
  const newer = JSON.stringify({ draftId: 'b'.repeat(32), message: 'New enquiry' })
  saved.set('contactDraft', newer)
  d.dismissReceipt(d.read())
  assert.equal(saved.get('contactDraft'), newer)
  assert.equal(d.read().pendingClear, '')
})

test('a failed removal falls back to an empty value without touching unrelated keys', () => {
  const saved = new Map([['work.return', 'one']])
  const d = draftSession(saved)
  d.editDraft({ name: input.name })
  saved.delete = () => { throw Error('Removal refused') }
  d.editDraft({ name: '' })
  assert.equal(saved.get('contactDraft'), '')
  assert.equal(saved.get('work.return'), 'one')
  assert.equal(draftSession(saved).read().name, '')
})

test('dismissing an already cleared receipt does not touch storage a second time', () => {
  const saved = new Map()
  const d = draftSession(saved)
  d.editDraft({ name: input.name })
  d.finishSend(d.startSend(d.read()), 'success', 'Received')
  assert.equal(saved.size, 0)
  saved.get = () => { throw Error('Storage blocked after confirmation') }
  d.dismissReceipt(d.read())
  assert.equal(d.read().pendingClear, '')
})


test('a suggestion alone never creates a draft, then first input locks its subject', () => {
  const saved = new Map()
  const d = draftSession(saved)
  assert.equal(d.visibleSubject(d.read(), 'Food campaign'), 'Food campaign')
  assert.equal(d.visibleSubject(d.read(), 'Public art'), 'Public art')
  assert.equal(d.read().draftId, '')
  assert.equal(saved.size, 0)
  d.editDraft({ name: input.name }, 'Public art')
  const first = d.read()
  d.editDraft({ message: input.message }, 'Food campaign')
  assert.equal(d.read().subject, 'Public art')
  assert.equal(d.read().draftId, first.draftId)
  const next = draftSession(saved)
  assert.equal(next.visibleSubject(next.read(), 'Other'), 'Public art')
})

test('cleared, restored and manually changed subjects beat a case suggestion', () => {
  const saved = new Map()
  const d = draftSession(saved)
  d.editDraft({ subject: '' }, 'Board graphics')
  assert.equal(d.visibleSubject(d.read(), 'Food campaign'), '')
  assert.equal(saved.size, 0)
  d.editDraft({ message: input.message }, 'Other')
  const next = draftSession(saved)
  assert.equal(next.visibleSubject(next.read(), 'Public art'), '')
  next.editDraft({ subject: 'My own' }, 'Other')
  assert.equal(next.visibleSubject(next.read(), 'Food campaign'), 'My own')
  next.editDraft({ subject: '', message: '' }, 'Other')
  assert.equal(saved.size, 0)
  assert.equal(next.visibleSubject(next.read(), 'Other'), '')
})

test('a pending, uncertain or confirmed enquiry keeps its subject until Done', () => {
  const d = draftSession(new Map(), true)
  d.editDraft({ message: input.message }, 'Public art')
  const pending = d.startSend(d.read())
  d.editDraft({ subject: 'Other' }, 'Food campaign')
  assert.equal(d.visibleSubject(d.read(), 'Other'), 'Public art')
  d.finishSend(pending, 'uncertain', d.UNCONFIRMED)
  assert.equal(d.visibleSubject(d.read(), 'Other'), 'Public art')
  d.editDraft({ subject: 'Food campaign' }, 'Other')
  assert.equal(d.read().edited, true)
  d.editDraft({ subject: 'Public art' }, 'Other')
  assert.equal(d.read().edited, false)
  d.allowStorage()
  d.finishSend(d.startSend(d.read()), 'success', 'Received')
  assert.equal(d.visibleSubject(d.read(), 'Other'), 'Public art')
  d.dismissReceipt(d.read())
  assert.equal(d.visibleSubject(d.read(), 'Other'), 'Other')
})

test('project email starts neutral before the browser knows the active Work filter', () => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const file = resolve(__dirname, '../app/work/components/StartProject.tsx')
  const source = ts.transpileModule(readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const api = {}
  runInNewContext(source, {
    exports: api,
    require: name => name === '@/components/ContactModal' ? { default: () => null } : require(name),
  })
  const link = props => React.createElement(api.default, props)
  const neutral = 'href="mailto:hello@handtomouse.org?subject=New%20project%20enquiry"'
  for (const subject of ['Hospitality branding', 'Campaign & social', '', undefined]) {
    const tree = React.createElement(api.ProjectEnquiry, null, link({ subject }))
    const html = renderToStaticMarkup(tree)
    assert.ok(html.includes(neutral))
    assert.match(html, /aria-haspopup="dialog"/)
  }
  const direct = renderToStaticMarkup(link({ secondary: true }))
  assert.ok(direct.includes(neutral))
  assert.match(direct, /class="cta cta-secondary"/)
  assert.doesNotMatch(direct, /aria-haspopup/)
})
