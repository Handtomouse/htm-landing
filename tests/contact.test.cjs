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
    emails = { send: async payload => {
      calls.push(payload)
      return deliver()
    } }
  }

  function load(name) {
    if (name === 'next/server') return next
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
  assert.match(calls[0].subject, /^📬 Contact Form: Design &amp; web$/)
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
