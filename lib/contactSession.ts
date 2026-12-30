'use client'

import { useEffect, useSyncExternalStore } from 'react'

type Fields = { name: string; email: string; subject: string; message: string }
type Draft = Fields & {
  draftId: string
  status: 'idle' | 'loading' | 'success' | 'error'
  statusMessage: string
  mayHaveSent: boolean
  edited: boolean
  storageBlocked: boolean
  pendingClear: string
  subjectCleared?: boolean
}

export const UNCONFIRMED = 'We couldn’t confirm delivery.'
const empty: Draft = {
  name: '', email: '', subject: '', message: '', draftId: '',
  status: 'idle', statusMessage: '', mayHaveSent: false, edited: false, storageBlocked: false, pendingClear: '',
}

// One client-side snapshot survives a Next route change. The server only reads
// the empty snapshot. Consent stays on the form that collected it.
let current = empty
let loaded = false
// Compare the same trimmed fields used by the request. Keep only a flag in
// session storage so the earlier text is never saved as a second draft.
let lastAttempt: string | null = null
function submittedFields({ name, email, subject, message }: Fields) {
  return JSON.stringify([name.trim(), email.trim(), subject.trim(), message.trim()])
}
const subscribers = new Set<() => void>()

function subscribe(listener: () => void) {
  subscribers.add(listener)
  return () => { subscribers.delete(listener) }
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

// A saved draft can outlive a successful request if storage access changes.
// Keep only the pending ID in memory. Don't clear a different draft ID.
function clearSavedDraft(id: string) {
  try {
    const saved = JSON.parse(sessionStorage.getItem('contactDraft') || 'null')
    if (saved?.draftId === id) {
      try {
        sessionStorage.removeItem('contactDraft')
      } catch {
        // Some stores still allow replacing the value with an empty string.
        sessionStorage.setItem('contactDraft', '')
      }
    }
    return true
  } catch {
    return false
  }
}

function retryClear() {
  if (!current.pendingClear || current.status === 'loading' || !clearSavedDraft(current.pendingClear)) return
  current = { ...current, pendingClear: '' }
  subscribers.forEach(listener => listener())
}

function update(next: Draft) {
  let pendingClear = ''
  let storageBlocked = false
  try {
    if (!next.draftId || next.status === 'success') {
      lastAttempt = null
      const id = current.pendingClear || (current.status === 'success' ? '' : current.draftId)
      if (id && !clearSavedDraft(id)) pendingClear = id
    } else {
      const { name, email, subject, message, draftId } = next
      // A full reload can interrupt a request. Never replay it on restoration.
      sessionStorage.setItem('contactDraft', JSON.stringify({
        name, email, subject, message, draftId,
        ...(next.edited && next.status !== 'loading' ? { edited: true } : {}),
        ...((next.mayHaveSent || next.status === 'loading') ? { mayHaveSent: true } : {}),
      }))
    }
  } catch {
    storageBlocked = true
    pendingClear = current.pendingClear
  }
  current = { ...next, storageBlocked, pendingClear }
  subscribers.forEach(listener => listener())
  return current
}

function restore() {
  if (loaded) return
  loaded = true
  try {
    const saved = JSON.parse(sessionStorage.getItem('contactDraft') || 'null')
    if (!saved) return
    const draft = { ...empty }
    for (const key of ['name', 'email', 'subject', 'message'] as const) {
      if (typeof saved[key] === 'string') draft[key] = saved[key]
    }
    if (!(draft.name || draft.email || draft.subject || draft.message)) return
    draft.draftId = typeof saved.draftId === 'string' && /^[a-f0-9]{32}$/.test(saved.draftId)
      ? saved.draftId : newId()
    if (saved.mayHaveSent === true) {
      draft.mayHaveSent = true
      draft.edited = saved.edited === true
      if (!draft.edited) lastAttempt = submittedFields(draft)
      draft.status = 'error'
      draft.statusMessage = UNCONFIRMED
    }
    update(draft)
  } catch {
    // A missing or unreadable draft must not block a new enquiry.
  }
}

export function useContactDraft(open: boolean) {
  const draft = useSyncExternalStore(subscribe, () => current, () => empty)
  useEffect(() => {
    if (open) restore()
    retryClear()
  }, [open])
  useEffect(() => {
    if (!draft.pendingClear || typeof window === 'undefined') return
    const events = ['focus', 'pagehide', 'pageshow']
    events.forEach(name => window.addEventListener(name, retryClear))
    return () => events.forEach(name => window.removeEventListener(name, retryClear))
  }, [draft.pendingClear])
  return draft
}

// A suggestion is display-only until the first edit. A saved blank is deliberate.
export function visibleSubject(draft: Draft, suggestion = '') {
  return draft.draftId || draft.subjectCleared ? draft.subject : suggestion
}

export function editDraft(fields: Partial<Fields>, suggestion = '') {
  if (current.status === 'loading' || current.status === 'success') return
  const next = { ...current, subject: visibleSubject(current, suggestion), ...fields }
  if (next.name || next.email || next.subject || next.message) {
    next.draftId ||= newId()
    // If a reload retained the edited flag, the earlier text is unavailable.
    next.edited = next.mayHaveSent && submittedFields(next) !== lastAttempt
    update(next)
  } else {
    update({ ...empty, subjectCleared: true })
  }
}

export function startSend(draft: Draft) {
  if (current !== draft || !draft.draftId || draft.status === 'loading' || draft.status === 'success') return
  return update({ ...draft, status: 'loading', statusMessage: '' })
}

export function finishSend(pending: Draft, outcome: 'success' | 'error' | 'uncertain', statusMessage: string) {
  if (current !== pending || current.status !== 'loading') return
  if (outcome === 'uncertain') lastAttempt = submittedFields(pending)
  // An explicit refusal on a later try does not settle a previous unknown result.
  update({
    ...pending, status: outcome === 'success' ? 'success' : 'error', statusMessage,
    mayHaveSent: outcome === 'uncertain' || (outcome === 'error' && pending.mayHaveSent),
    edited: outcome === 'error' && pending.edited,
  })
}

export function dismissReceipt(receipt: Draft) {
  if (current === receipt && current.status === 'success') update(empty)
}
