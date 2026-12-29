'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { contactEmail } from '@/lib/validation'

const CONTACT_ADDRESS = 'hello@handtomouse.org'
const UNCONFIRMED = 'We couldn’t confirm delivery.'
const NOT_SENT = 'Your message didn’t send.'
const REQUEST_LIMIT_MS = 12000 // Allow time for the server’s 8s deadline and the response body.

interface ContactModalProps {
  isOpen: boolean
  onClose: () => void
}

export default function ContactModal({ isOpen, onClose }: ContactModalProps) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')
  const [statusMessage, setStatusMessage] = useState('')
  const [mayHaveSent, setMayHaveSent] = useState(false)
  const [draftLoaded, setDraftLoaded] = useState(false)
  const [charCount, setCharCount] = useState(0)
  const [formStartTime, setFormStartTime] = useState<number | null>(null)
  const [isMobile, setIsMobile] = useState(false)
  const [isAnimating, setIsAnimating] = useState(false)
  const [viewportHeight, setViewportHeight] = useState('100dvh')
  const submitting = useRef(false)
  const draftId = useRef<string | null>(null)
  const [consent, setConsent] = useState(false)
  const statusRef = useRef<HTMLDivElement>(null)

  // Error states for real-time validation
  const [errors, setErrors] = useState({
    name: '',
    email: '',
    subject: '',
    message: ''
  })

  const modalRef = useRef<HTMLDivElement>(null)
  const firstFocusableRef = useRef<HTMLButtonElement>(null)
  const lastFocusableRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const validationTimeoutRef = useRef<NodeJS.Timeout>()

  const replyTo = contactEmail(email)
  const validateEmail = (value: string) =>
    value && !contactEmail(value) ? 'Please enter a valid email address' : ''

  // Character count color coding
  const getCountColor = () => {
    if (charCount > 990) return 'var(--warning-critical)'
    if (charCount > 950) return 'var(--warning-high)'
    if (charCount > 800) return 'var(--warning-medium)'
    return 'var(--muted)'
  }

  // Debounced validation helper
  const debouncedValidate = useCallback((field: keyof typeof errors, errorMessage: string) => {
    if (validationTimeoutRef.current) {
      clearTimeout(validationTimeoutRef.current)
    }
    validationTimeoutRef.current = setTimeout(() => {
      setErrors(prev => ({ ...prev, [field]: errorMessage }))
    }, 300) // 300ms debounce
  }, [])

  // Detect mobile viewport
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 640)
    }
    checkMobile()
    window.addEventListener('resize', checkMobile)
    return () => window.removeEventListener('resize', checkMobile)
  }, [])

  // Match the visible screen while the on-screen keyboard is open.
  useEffect(() => {
    if (!isOpen) return
    const viewport = window.visualViewport
    const target = viewport ?? window
    const resize = () => setViewportHeight(String(viewport?.height ?? window.innerHeight) + 'px')
    resize()
    target.addEventListener('resize', resize)
    return () => target.removeEventListener('resize', resize)
  }, [isOpen])

  // WebKit can leave the focused field below the panel after it shrinks.
  useEffect(() => {
    const field = document.activeElement
    if (isOpen && field instanceof HTMLElement && modalRef.current?.contains(field) &&
        field.matches('input, textarea, [role="status"]')) {
      field.scrollIntoView({ block: 'nearest' })
    }
  }, [isOpen, viewportHeight])

  // Track when form is opened (for bot prevention)
  useEffect(() => {
    if (isOpen && !formStartTime) {
      setFormStartTime(Date.now())
    }
  }, [isOpen, formStartTime])

  // Modal slide-in animation
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => setIsAnimating(true), 10)
    } else {
      setIsAnimating(false)
    }
  }, [isOpen])

  // Dismissing a pending request must not discard a later confirmation.
  const dismiss = useCallback(() => {
    if (status === 'success') {
      submitting.current = false
      setName('')
      setEmail('')
      setSubject('')
      setMessage('')
      setCharCount(0)
      setConsent(false)
      setStatus('idle')
      setStatusMessage('')
      setFormStartTime(null)
    }
    onClose()
  }, [status, onClose])

  // ESC key handler for modal close
  useEffect(() => {
    if (!isOpen) return
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss()
    }
    document.addEventListener('keydown', handleEsc)
    return () => document.removeEventListener('keydown', handleEsc)
  }, [isOpen, dismiss])

  // Prevent body scroll when modal open
  useEffect(() => {
    if (isOpen) {
      const scrollY = window.scrollY
      document.body.style.position = 'fixed'
      document.body.style.top = `-${scrollY}px`
      document.body.style.width = '100%'
      return () => {
        document.body.style.position = ''
        document.body.style.top = ''
        document.body.style.width = ''
        window.scrollTo(0, scrollY)
      }
    }
  }, [isOpen])

  // Focus trap inside modal
  useEffect(() => {
    if (!isOpen || !modalRef.current) return

    // Save the previously focused element
    previousFocusRef.current = document.activeElement as HTMLElement

    // Read at each key press: the Send button switches between disabled and enabled.
    const getFocusable = () => Array.from(modalRef.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled])'
    ) ?? [])

    // Focus first element on open
    getFocusable()[0]?.focus()

    const trapFocus = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const focusable = getFocusable()
      const firstElement = focusable[0]
      const lastElement = focusable[focusable.length - 1]

      if (!modalRef.current?.contains(document.activeElement)) {
        e.preventDefault()
        const target = e.shiftKey ? lastElement : firstElement
        target?.focus()
      } else if (e.shiftKey && document.activeElement === firstElement) {
        e.preventDefault()
        lastElement?.focus()
      } else if (!e.shiftKey && document.activeElement === lastElement) {
        e.preventDefault()
        firstElement?.focus()
      }
    }

    document.addEventListener('keydown', trapFocus)
    return () => {
      document.removeEventListener('keydown', trapFocus)
      // Restore focus when modal closes
      previousFocusRef.current?.focus()
    }
  }, [isOpen])

  // Capture the opener above before focusing a result, including on a reopened draft.
  useEffect(() => {
    if (isOpen && statusMessage) {
      statusRef.current?.focus({ preventScroll: true })
      statusRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [isOpen, statusMessage])

  // Keep a random identity with the existing tab-local draft. It also works
  // in memory when storage is blocked. The server distinguishes edits.
  function currentDraftId() {
    if (!draftId.current) {
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      draftId.current = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
    }
    return draftId.current
  }

  // Wait until restoration finishes before persisting a deliberately empty form.
  useEffect(() => {
    if (!isOpen || draftLoaded) return
    try {
      const saved = sessionStorage.getItem('contactDraft')
      if (saved) {
        const draft = JSON.parse(saved)
        if (typeof draft?.draftId === 'string' && /^[a-f0-9]{32}$/.test(draft.draftId)) {
          draftId.current = draft.draftId
          if (draft.mayHaveSent === true) {
            setMayHaveSent(true)
            setStatus('error')
            setStatusMessage(UNCONFIRMED)
          }
        }
        if (typeof draft?.name === 'string') setName(draft.name)
        if (typeof draft?.email === 'string') setEmail(draft.email)
        if (typeof draft?.subject === 'string') setSubject(draft.subject)
        if (typeof draft?.message === 'string') {
          setMessage(draft.message)
          setCharCount(draft.message.length)
        }
      }
    } catch {
      // A missing or unreadable draft must not block a new enquiry.
    }
    setDraftLoaded(true)
  }, [isOpen, draftLoaded])

  useEffect(() => {
    if (!draftLoaded || status === 'success' || (!isOpen && status !== 'error')) return
    try {
      if (name || email || subject || message) {
        sessionStorage.setItem('contactDraft', JSON.stringify({
          name, email, subject, message, draftId: currentDraftId(),
          // A reload while waiting can also lose the response.
          ...((mayHaveSent || status === 'loading') ? { mayHaveSent: true } : {}),
        }))
      } else {
        draftId.current = null
        if (mayHaveSent) {
          setMayHaveSent(false)
          setStatus('idle')
          setStatusMessage('')
        }
        sessionStorage.removeItem('contactDraft')
      }
    } catch {
      // Storage can be blocked. Keep the editable draft in this component.
    }
  }, [name, email, subject, message, isOpen, status, draftLoaded, mayHaveSent])

  const handleMessageChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const text = e.target.value
    if (text.length <= 1000) {
      setMessage(text)
      setCharCount(text.length)
      if (text.length >= 10) {
        setErrors(prev => ({ ...prev, message: '' }))
      }
    }
  }

  // A lost response can follow an accepted send. Never replay the POST automatically.
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isFormValid || !replyTo || submitting.current) return

    submitting.current = true
    setStatus('loading')
    setStatusMessage('')
    const controller = new AbortController()
    const deadline = setTimeout(() => controller.abort(), REQUEST_LIMIT_MS)

    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        signal: controller.signal,
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          draftId: currentDraftId(),
          name: name.trim(),
          email: replyTo,
          subject: subject.trim(),
          message: message.trim(),
          timestamp: formStartTime,
          elapsedMs: formStartTime === null ? 0 : Date.now() - formStartTime,
          consent: consent
        }),
      })

      const data = await response.json()
      if (response.ok && data?.success === true) {
        draftId.current = null
        setMayHaveSent(false)
        setStatus('success')
        setStatusMessage(typeof data.message === 'string' && data.message.trim()
          ? data.message
          : "Thanks! We'll get back to you soon.")
        try {
          sessionStorage.removeItem('contactDraft')
        } catch {
          // Storage errors cannot turn a confirmed send into a failed one.
        }
        return
      }
      // A 502 can mean a refusal or a lost response. Treat unknown replies cautiously.
      const refused = !response.ok && typeof data?.error === 'string' && data.error.trim() &&
        (response.status === 400 || response.status === 429 || data.error === NOT_SENT)
      if (refused) {
        setStatusMessage(mayHaveSent && data.error === NOT_SENT ? 'This retry didn’t go through.' : data.error)
      } else {
        setMayHaveSent(true)
        setStatusMessage(UNCONFIRMED)
      }
    } catch {
      setMayHaveSent(true)
      setStatusMessage(UNCONFIRMED)
    } finally {
      clearTimeout(deadline)
    }
    submitting.current = false
    setStatus('error')
  }

  if (!isOpen) return null

  const draftText = [subject, '', message, '', name, email].join('\n')
  let emailInstead = 'mailto:' + CONTACT_ADDRESS
  if (status === 'error') {
    try {
      const body = [message, '', name, email].join('\n').replace(/\r?\n/g, '\r\n')
      emailInstead += '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body)
    } catch {
      // A partial Unicode character should never prevent access to the address.
    }
  }

  const isFormValid =
    name.trim().length >= 2 &&
    replyTo !== null &&
    subject.trim().length >= 2 &&
    message.trim().length >= 10 &&
    message.trim().length <= 1000 &&
    consent

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="contact-modal-title"
      onClick={dismiss}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        height: viewportHeight,
        backgroundColor: 'rgba(11, 11, 11, 0.85)',
        backdropFilter: 'blur(20px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        paddingTop: 'max(var(--grid-3x), env(safe-area-inset-top))',
        paddingBottom: 'max(var(--grid-4x), env(safe-area-inset-bottom))', // MOBILE FIX: grid-3x→grid-4x (more space for iOS keyboard)
        paddingLeft: 'max(var(--grid-3x), env(safe-area-inset-left))',
        paddingRight: 'max(var(--grid-3x), env(safe-area-inset-right))'
      }}
    >
      <div
        ref={modalRef}
        className="contact-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'rgba(11, 11, 11, 0.6)',
          backdropFilter: 'blur(20px)',
          border: '1px solid rgba(247, 168, 53, 0.2)',
          borderRadius: '0',
          padding: isMobile ? 'var(--grid-2x)' : 'clamp(var(--grid-2x), 2vh, var(--grid-3x))',
          maxWidth: 'min(600px, calc(100vw - var(--grid-4x)))',
          width: '100%',
          maxHeight: '100%',
          overflowY: 'auto',
          boxShadow: '0 0 60px rgba(247, 168, 53, 0.15), inset 0 1px 0 rgba(247, 168, 53, 0.1)',
          position: 'relative',
          opacity: isAnimating ? 1 : 0,
          transform: isAnimating ? 'translateY(0)' : 'translateY(20px)',
          transition: 'opacity var(--duration-fast) ease-out, transform var(--duration-fast) ease-out'
        }}
      >
        {/* Close button */}
        <button
          ref={firstFocusableRef}
          onClick={dismiss}
          style={{
            position: 'absolute',
            top: 'max(var(--grid-unit), env(safe-area-inset-top))',
            right: 'max(var(--grid-unit), env(safe-area-inset-right))',
            background: 'transparent',
            border: 'none',
            color: 'var(--muted)',
            fontSize: '28px',
            cursor: 'pointer',
            padding: '16px',
            minWidth: '48px',
            minHeight: '48px',
            lineHeight: 1,
            transition: 'color var(--duration-flash)'
          }}
          aria-label="Close contact form modal"
        >
          ×
        </button>

        {/* Title */}
        <h2
          id="contact-modal-title"
          style={{
            fontFamily: 'var(--font-heading)',
            fontSize: 'clamp(24px, 5vw, 32px)',
            color: 'var(--accent)',
            marginBottom: 'var(--grid-2x)',
            textAlign: 'center'
          }}
        >
          Get In Touch
        </h2>

        {/* Description */}
        <p
          className="contact-intro"
          style={{
            fontFamily: 'var(--font-body)',
            fontSize: 'clamp(14px, 3vw, 16px)',
            color: 'var(--muted)',
            marginBottom: isMobile ? 'var(--grid-unit)' : 'var(--grid-2x)',
            textAlign: 'center',
            lineHeight: 1.6
          }}
        >
          Have a project in mind? Let's talk.
        </p>

        {/* The plain address, for anyone who would rather not use a form */}
        <p style={{ fontFamily: 'var(--font-body)', fontSize: '16px', textAlign: 'center', marginBottom: 'var(--grid-unit)' }}>
          <a
            href={'mailto:' + CONTACT_ADDRESS}
            style={{ color: 'var(--ink)', textDecoration: 'underline', display: 'inline-flex', alignItems: 'center', minHeight: '44px' }}
          >
            {CONTACT_ADDRESS}
          </a>
        </p>

        {/* Form */}
        <form onSubmit={handleSubmit}>
          {/* Name Field */}
          <div style={{ marginBottom: 'var(--grid-2x)' }}>
            <label
              htmlFor="contact-name"
              style={{
                display: 'block',
                fontFamily: 'var(--font-body)',
                fontSize: 'clamp(14px, 2.5vw, 15px)', // MOBILE FIX: 13px→14px (better readability on small screens)
                color: 'var(--muted)',
                marginBottom: 'var(--grid-unit)',
                textTransform: 'uppercase',
                letterSpacing: '0.05em'
              }}
            >
              Name *
            </label>
            <input
              id="contact-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                if (e.target.value.trim().length >= 2) {
                  setErrors(prev => ({ ...prev, name: '' }))
                }
              }}
              onBlur={(e) => {
                if (e.target.value.trim().length < 2 && e.target.value.length > 0) {
                  setErrors(prev => ({ ...prev, name: 'Name must be at least 2 characters' }))
                }
                e.target.style.borderColor = 'var(--grid)'
                e.target.style.boxShadow = 'none'
              }}
              placeholder="Your Name"
              required
              minLength={2}
              maxLength={100}
              autoComplete="name"
              disabled={status === 'loading' || status === 'success'}
              aria-invalid={errors.name ? 'true' : 'false'}
              aria-describedby={errors.name ? 'name-error' : undefined}
              style={{
                width: '100%',
                fontFamily: 'var(--font-body)',
                fontSize: '16px',
                background: name ? 'rgba(247, 168, 53, 0.05)' : 'rgba(255, 255, 255, 0.05)',
                color: 'var(--ink)',
                border: errors.name ? '1px solid var(--status-error)' : '1px solid var(--grid)',
                borderLeft: name && !errors.name ? '3px solid var(--accent)' : undefined,
                padding: 'var(--grid-2x)',
                transition: 'all var(--duration-fast)',
                outline: 'none'
              }}
              onFocus={(e) => {
                e.target.style.borderColor = 'var(--accent)'
                e.target.style.boxShadow = '0 0 8px rgba(247, 168, 53, 0.3)'
              }}
            />
            {errors.name && (
              <p id="name-error" style={{
                fontFamily: 'var(--font-body)',
                fontSize: '11px',
                color: 'var(--status-error)',
                marginTop: 'var(--grid-unit)'
              }}>
                {errors.name}
              </p>
            )}
          </div>

          {/* Email Field */}
          <div style={{ marginBottom: 'var(--grid-2x)' }}>
            <label
              htmlFor="contact-email"
              style={{
                display: 'block',
                fontFamily: 'var(--font-body)',
                fontSize: 'clamp(14px, 2.5vw, 15px)', // MOBILE FIX: 13px→14px (better readability on small screens)
                color: 'var(--muted)',
                marginBottom: 'var(--grid-unit)',
                textTransform: 'uppercase',
                letterSpacing: '0.05em'
              }}
            >
              Email *
            </label>
            <input
              id="contact-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                const error = validateEmail(e.target.value)
                setErrors(prev => ({ ...prev, email: error }))
              }}
              onBlur={(e) => {
                const error = validateEmail(e.target.value)
                setErrors(prev => ({ ...prev, email: error }))
                e.target.style.borderColor = 'var(--grid)'
                e.target.style.boxShadow = 'none'
              }}
              placeholder="your@email.com"
              required
              autoComplete="email"
              disabled={status === 'loading' || status === 'success'}
              aria-invalid={errors.email ? 'true' : 'false'}
              aria-describedby={errors.email ? 'email-error' : undefined}
              style={{
                width: '100%',
                fontFamily: 'var(--font-body)',
                fontSize: '16px',
                background: email ? 'rgba(247, 168, 53, 0.05)' : 'rgba(255, 255, 255, 0.05)',
                color: 'var(--ink)',
                border: errors.email ? '1px solid var(--status-error)' : '1px solid var(--grid)',
                borderLeft: email && !errors.email ? '3px solid var(--accent)' : undefined,
                padding: 'var(--grid-2x)',
                transition: 'all var(--duration-fast)',
                outline: 'none'
              }}
              onFocus={(e) => {
                e.target.style.borderColor = 'var(--accent)'
                e.target.style.boxShadow = '0 0 8px rgba(247, 168, 53, 0.3)'
              }}
            />
            {errors.email && (
              <p id="email-error" style={{
                fontFamily: 'var(--font-body)',
                fontSize: '11px',
                color: 'var(--status-error)',
                marginTop: 'var(--grid-unit)'
              }}>
                {errors.email}
              </p>
            )}
          </div>

          {/* Subject Field */}
          <div style={{ marginBottom: 'var(--grid-2x)' }}>
            <label
              htmlFor="contact-subject"
              style={{
                display: 'block',
                fontFamily: 'var(--font-body)',
                fontSize: 'clamp(14px, 2.5vw, 15px)', // MOBILE FIX: 13px→14px (better readability on small screens)
                color: 'var(--muted)',
                marginBottom: 'var(--grid-unit)',
                textTransform: 'uppercase',
                letterSpacing: '0.05em'
              }}
            >
              Subject *
            </label>
            <input
              id="contact-subject"
              type="text"
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value)
                if (e.target.value.trim().length >= 2) {
                  setErrors(prev => ({ ...prev, subject: '' }))
                }
              }}
              onBlur={(e) => {
                if (e.target.value.trim().length < 2 && e.target.value.length > 0) {
                  setErrors(prev => ({ ...prev, subject: 'Subject must be at least 2 characters' }))
                }
                e.target.style.borderColor = 'var(--grid)'
                e.target.style.boxShadow = 'none'
              }}
              placeholder="What's this about?"
              required
              minLength={2}
              maxLength={200}
              autoComplete="off"
              disabled={status === 'loading' || status === 'success'}
              aria-invalid={errors.subject ? 'true' : 'false'}
              aria-describedby={errors.subject ? 'subject-error' : undefined}
              style={{
                width: '100%',
                fontFamily: 'var(--font-body)',
                fontSize: '16px',
                background: subject ? 'rgba(247, 168, 53, 0.05)' : 'rgba(255, 255, 255, 0.05)',
                color: 'var(--ink)',
                border: errors.subject ? '1px solid var(--status-error)' : '1px solid var(--grid)',
                borderLeft: subject && !errors.subject ? '3px solid var(--accent)' : undefined,
                padding: 'var(--grid-2x)',
                transition: 'all var(--duration-fast)',
                outline: 'none'
              }}
              onFocus={(e) => {
                e.target.style.borderColor = 'var(--accent)'
                e.target.style.boxShadow = '0 0 8px rgba(247, 168, 53, 0.3)'
              }}
            />
            {errors.subject && (
              <p id="subject-error" style={{
                fontFamily: 'var(--font-body)',
                fontSize: '11px',
                color: 'var(--status-error)',
                marginTop: 'var(--grid-unit)'
              }}>
                {errors.subject}
              </p>
            )}
          </div>

          {/* Message Field */}
          <div style={{ marginBottom: 'var(--grid-2x)' }}>
            <label
              htmlFor="contact-message"
              style={{
                display: 'block',
                fontFamily: 'var(--font-body)',
                fontSize: 'clamp(14px, 2.5vw, 15px)', // MOBILE FIX: 13px→14px (better readability on small screens)
                color: getCountColor(),
                marginBottom: 'var(--grid-unit)',
                textTransform: 'uppercase',
                letterSpacing: '0.05em'
              }}
            >
              Message * ({charCount}/1000)
            </label>
            <textarea
              id="contact-message"
              value={message}
              onChange={handleMessageChange}
              onBlur={(e) => {
                if (e.target.value.trim().length < 10 && e.target.value.length > 0) {
                  setErrors(prev => ({ ...prev, message: 'Message must be at least 10 characters' }))
                }
                e.target.style.borderColor = 'var(--grid)'
                e.target.style.boxShadow = 'none'
              }}
              placeholder="Tell us about your project..."
              required
              minLength={10}
              maxLength={1000}
              rows={isMobile ? 3 : 5}
              autoComplete="off"
              disabled={status === 'loading' || status === 'success'}
              aria-invalid={errors.message ? 'true' : 'false'}
              aria-describedby={errors.message ? 'message-error' : undefined}
              style={{
                width: '100%',
                fontFamily: 'var(--font-body)',
                fontSize: '16px',
                background: message ? 'rgba(247, 168, 53, 0.05)' : 'rgba(255, 255, 255, 0.05)',
                color: 'var(--ink)',
                border: errors.message ? '1px solid var(--status-error)' : '1px solid var(--grid)',
                borderLeft: message && !errors.message ? '3px solid var(--accent)' : undefined,
                padding: 'var(--grid-2x)',
                transition: 'all var(--duration-fast)',
                outline: 'none',
                resize: 'vertical',
                minHeight: 'clamp(80px, 12vh, 120px)'
              }}
              onFocus={(e) => {
                e.target.style.borderColor = 'var(--accent)'
                e.target.style.boxShadow = '0 0 8px rgba(247, 168, 53, 0.3)'
              }}
            />
            {errors.message && (
              <p id="message-error" style={{
                fontFamily: 'var(--font-body)',
                fontSize: '11px',
                color: 'var(--status-error)',
                marginTop: 'var(--grid-unit)'
              }}>
                {errors.message}
              </p>
            )}
            {charCount < 10 && charCount > 0 && !errors.message && (
              <p style={{
                fontFamily: 'var(--font-body)',
                fontSize: '11px',
                color: 'var(--muted)',
                marginTop: 'var(--grid-unit)',
                opacity: 0.7
              }}>
                Minimum 10 characters
              </p>
            )}
          </div>

          {/* GDPR Consent Checkbox */}
          <div style={{ marginBottom: 'var(--grid-2x)' }}>
            <label style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '12px',
              cursor: 'pointer',
              fontFamily: 'var(--font-body)',
              fontSize: '13px',
              color: 'var(--muted)',
              lineHeight: 1.6
            }}>
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                required
                disabled={status === 'loading' || status === 'success'}
                style={{
                  marginTop: '4px',
                  minWidth: '24px',
                  minHeight: '24px',
                  width: '24px',
                  height: '24px',
                  cursor: 'pointer',
                  accentColor: 'var(--accent)'
                }}
              />
              <span>I consent to processing my data for contact purposes as per the <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)', textDecoration: 'underline' }}>Privacy Policy</a> *</span>
            </label>
          </div>

          {/* Submit Button */}
          <button
            ref={lastFocusableRef}
            type="submit"
            disabled={!isFormValid || status === 'loading' || status === 'success'}
            aria-label={status === 'loading' ? 'Sending message' : status === 'success' ? 'Message sent successfully' : mayHaveSent ? 'Try again to send message' : 'Send contact message'}
            style={{
              width: '100%',
              fontFamily: 'var(--font-body)',
              fontSize: 'clamp(14px, 3vw, 16px)',
              textTransform: 'uppercase',
              letterSpacing: '0.1em',
              color: status === 'success'
                ? 'var(--status-success)'
                : !isFormValid || status === 'loading'
                ? 'var(--ink)'
                : 'var(--bg)',
              background: status === 'success'
                ? 'rgba(76, 175, 80, 0.1)'
                : !isFormValid || status === 'loading'
                ? 'rgba(247, 168, 53, 0.3)'
                : 'var(--accent)',
              border: 'none',
              padding: 'clamp(var(--grid-2x), 2.5vh, var(--grid-3x)) var(--grid-4x)',
              minHeight: '48px',
              cursor: !isFormValid || status === 'loading' || status === 'success' ? 'not-allowed' : 'pointer',
              transition: 'all 0.3s',
              opacity: !isFormValid || status === 'loading' || status === 'success' ? 0.6 : 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px'
            }}
            onMouseEnter={(e) => {
              if (isFormValid && (status === 'idle' || status === 'error')) {
                e.currentTarget.style.background = 'rgba(247, 168, 53, 0.8)'
              }
            }}
            onMouseLeave={(e) => {
              if (isFormValid && (status === 'idle' || status === 'error')) {
                e.currentTarget.style.background = 'var(--accent)'
              }
            }}
          >
            {status === 'loading' && (
              <span style={{
                width: '16px',
                height: '16px',
                border: '2px solid currentColor',
                borderRightColor: 'transparent',
                borderRadius: '50%',
                display: 'inline-block',
                animation: 'spin var(--duration-normal) linear infinite'
              }} />
            )}
            {status === 'loading' ? 'SENDING...' : status === 'success' ? '✓ SENT' : mayHaveSent ? 'TRY AGAIN' : 'SEND MESSAGE'}
          </button>

          {/* Status Message with ARIA Live Region */}
          {statusMessage && (
            <div ref={statusRef} tabIndex={-1} role="status" aria-live="polite" aria-atomic="true"
              style={{ scrollMarginBlockEnd: status === 'success' ? '48px' : undefined }}>
              <p
                style={{
                  fontFamily: 'var(--font-body)',
                  fontSize: 'clamp(14px, 2.5vw, 16px)',
                  color: status === 'success' ? 'var(--status-success)' : 'var(--status-error)',
                  marginTop: 'var(--grid-2x)',
                  textAlign: 'center'
                }}
              >
                {statusMessage}
                {status === 'error' && (mayHaveSent
                  ? ' We may already have your message. Trying again or emailing us could send a second copy.'
                  : ' Your draft is still here.')}
              </p>
              {status === 'error' && (
                <DraftActions key={draftText} mailto={emailInstead} text={draftText} mayHaveSent={mayHaveSent} />
              )}
            </div>
          )}
          {status === 'success' && (
            <button type="button" className="contact-done" onClick={dismiss}>Done</button>
          )}
        </form>

        {/* CSS Animations */}
        <style jsx>{`
          input, textarea { scroll-margin-block: var(--grid-unit); }
          .contact-done {
            display: block;
            margin: 0 auto;
            min-height: 48px;
            padding: 0 var(--grid-3x);
            border: 0;
            background: transparent;
            color: var(--accent);
            font: 16px var(--font-body);
            text-decoration: underline;
            text-underline-offset: 3px;
            cursor: pointer;
          }
          /* Keep Send reachable when the address adds a line on shorter screens. */
          @media (min-width: 421px) {
            .contact-panel {
              --grid-2x: clamp(8px, calc(4vh - 24px), 16px);
            }
          }
          @media (max-width: 639px), (max-height: 900px) {
            .contact-intro {
              display: none;
            }
          }
          @media (min-width: 640px) and (max-height: 900px) {
            textarea {
              height: 100px;
            }
          }
          @keyframes spin {
            to {
              transform: rotate(360deg);
            }
          }
        `}</style>
      </div>
    </div>
  )
}

// Remount on edits so a delayed clipboard result never describes a newer draft.
function DraftActions({ mailto, text, mayHaveSent }: { mailto: string; text: string; mayHaveSent: boolean }) {
  const [state, setState] = useState<'idle' | 'copying' | 'copied' | 'manual'>('idle')
  const manual = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (state !== 'manual') return
    manual.current?.focus({ preventScroll: true })
    manual.current?.select()
    manual.current?.scrollIntoView({ block: 'nearest' })
  }, [state])

  async function copyDraft() {
    setState('copying')
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      // The browser can deny clipboard access or omit the API altogether.
      setState('manual')
    }
  }

  return (
    <>
      <div className="draft-actions">
        <a href={mailto}>{!mailto.includes('?') ? CONTACT_ADDRESS : mayHaveSent ? 'Open email draft' : 'Email this draft instead'}</a>
        <button type="button" onClick={copyDraft} disabled={state === 'copying'}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            {state === 'copied'
              ? <path d="m2 8 4 4 8-8" />
              : <><path d="M5 5h9v9H5z" /><path d="M2 11V2h9" /></>}
          </svg>
          {state === 'copied' ? 'Copied' : state === 'copying' ? 'Copying…' : 'Copy draft'}
        </button>
      </div>
      {state === 'manual' && (
        <label>
          Select and copy your draft below.
          <textarea ref={manual} readOnly rows={4} value={text} />
        </label>
      )}
      <style jsx>{`
        .draft-actions {
          display: flex;
          justify-content: center;
          align-items: center;
          flex-wrap: wrap;
          column-gap: var(--grid-3x);
        }
        a, button {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          min-height: 44px;
          padding: 0;
          border: 0;
          background: transparent;
          color: var(--ink);
          font: 16px var(--font-body);
          text-decoration: underline;
          text-underline-offset: 3px;
          cursor: pointer;
        }
        button { color: var(--accent); }
        label { display: block; margin-top: 8px; font-size: 14px; }
        textarea {
          display: block;
          width: 100%;
          margin-top: 8px;
          scroll-margin-block: var(--grid-unit);
          padding: 10px;
          border: 1px solid var(--grid);
          background: rgba(255,255,255,.05);
          color: var(--ink);
          font: 16px var(--font-body);
        }
      `}</style>
    </>
  )
}
