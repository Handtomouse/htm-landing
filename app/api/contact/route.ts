import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { Resend } from 'resend'
import { validateEnv } from '@/lib/env'
import { contactEmail, escapeHtml } from '@/lib/validation'

// Validate environment on module load
validateEnv()

// Initialize Resend only if API key is available
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null

const NOT_SENT = 'Your message didn’t send.'
const UNCONFIRMED = 'We couldn’t confirm your message was sent.'
const SEND_LIMIT_MS = 8000

// Request body interface
interface ContactFormData {
  name: string
  email: string
  subject: string
  message: string
  consent?: boolean
  website?: string // Honeypot field
  timestamp?: number // Older forms send only the opening timestamp
  elapsedMs?: number
  draftId?: string // Optional for copies of the form opened before this release
}

// Rate limiting: Simple in-memory store (resets on server restart)
const rateLimitMap = new Map<string, { count: number; resetTime: number }>()
const RATE_LIMIT_WINDOW = 60 * 60 * 1000 // 1 hour
const RATE_LIMIT_MAX = 3 // 3 submissions per hour

// Honeypot check (simple spam prevention)
function checkHoneypot(body: ContactFormData): boolean {
  // If there's a 'website' field (honeypot), reject
  return !body.website
}

// Timestamp check (reject submissions completed in < 2 seconds)
function checkTimestamp(body: ContactFormData): boolean {
  // Measure both ends on the same clock. Keep timestamp support for older clients.
  if (body.elapsedMs !== undefined) {
    return Number.isFinite(body.elapsedMs) && body.elapsedMs >= 2000
  }
  if (!body.timestamp) return true // Allow if no timestamp
  const submissionTime = Date.now() - body.timestamp
  return submissionTime >= 2000 // Must take at least 2 seconds
}

// Rate limiting check
function checkRateLimit(ip: string): { allowed: boolean; retryAfter?: number } {
  const now = Date.now()
  const record = rateLimitMap.get(ip)

  if (!record || now > record.resetTime) {
    // New window
    rateLimitMap.set(ip, { count: 1, resetTime: now + RATE_LIMIT_WINDOW })
    return { allowed: true }
  }

  if (record.count >= RATE_LIMIT_MAX) {
    const retryAfter = Math.ceil((record.resetTime - now) / 1000 / 60) // minutes
    return { allowed: false, retryAfter }
  }

  // Increment count
  record.count++
  return { allowed: true }
}

// Get client IP
function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for')
  const realIp = request.headers.get('x-real-ip')
  return forwarded?.split(',')[0] || realIp || 'unknown'
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as ContactFormData
    if (body?.consent !== true) {
      return NextResponse.json(
        { error: 'Please tick the consent box before sending.' },
        { status: 400 }
      )
    }
    const { name, subject, message, draftId } = body
    if (draftId !== undefined && (typeof draftId !== 'string' || !/^[a-f0-9]{32}$/.test(draftId))) {
      return NextResponse.json({ error: 'Invalid submission' }, { status: 400 })
    }

    // Honeypot check
    if (!checkHoneypot(body)) {
      return NextResponse.json(
        { error: 'Invalid submission' },
        { status: 400 }
      )
    }

    // Timestamp check (bot prevention)
    if (!checkTimestamp(body)) {
      return NextResponse.json(
        { error: 'Please wait a moment and try again.' },
        { status: 400 }
      )
    }

    // Validate name
    if (!name || typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
      return NextResponse.json(
        { error: 'Please enter a valid name (2-100 characters)' },
        { status: 400 }
      )
    }

    // Validate email
    const email = contactEmail(body.email)
    if (!email) {
      return NextResponse.json(
        { error: 'Please enter a valid email address' },
        { status: 400 }
      )
    }

    // Validate subject
    if (!subject || typeof subject !== 'string' || subject.trim().length < 2 || subject.trim().length > 200 ||
        /[\u0000-\u001f\u007f]/.test(subject)) {
      return NextResponse.json(
        { error: 'Please enter a valid subject (2-200 characters)' },
        { status: 400 }
      )
    }

    // Validate message
    if (!message || typeof message !== 'string') {
      return NextResponse.json(
        { error: 'Please enter a message' },
        { status: 400 }
      )
    }

    const messageLength = message.trim().length
    if (messageLength < 10) {
      return NextResponse.json(
        { error: 'Message is too short (minimum 10 characters)' },
        { status: 400 }
      )
    }

    if (messageLength > 1000) {
      return NextResponse.json(
        { error: 'Message is too long (maximum 1000 characters)' },
        { status: 400 }
      )
    }

    if (!resend) {
      return NextResponse.json({ error: NOT_SENT }, { status: 503 })
    }

    // Count provider attempts only. Corrections and missing configuration don't spend a slot.
    const rateLimit = checkRateLimit(getClientIp(request))
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: `Too many submissions. Please try again in ${rateLimit.retryAfter} minutes.` },
        { status: 429 }
      )
    }

    // Use the same key and email body after an uncertain response, even on
    // another instance or network. Edits and new drafts must remain distinct.
    const idempotencyKey = draftId
      ? 'contact/' + createHash('sha256')
          .update(JSON.stringify([draftId, name, email, subject, message]))
          .digest('hex')
      : undefined

    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      // The SDK returns { data, error }: it does not throw when a send is refused.
      const sending = resend.emails.send({
        from: 'HandToMouse Contact Form <onboarding@resend.dev>',
        to: process.env.NOTIFICATION_EMAIL || 'hello@handtomouse.org',
        replyTo: email,
        subject: `📬 Contact Form: ${subject}`,
        html: `
          <h2>New contact form submission from HandToMouse landing page</h2>
          <p><strong>Name:</strong> ${escapeHtml(name)}</p>
          <p><strong>Email:</strong> ${escapeHtml(email)}</p>
          <p><strong>Subject:</strong> ${escapeHtml(subject)}</p>
          <p><strong>Message:</strong></p>
          <p style="white-space: pre-wrap; background: #f5f5f5; padding: 16px; border-left: 4px solid #F7A835;">${escapeHtml(message)}</p>
        `,
      }, { idempotencyKey })
      const timeout = new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), SEND_LIMIT_MS)
      })
      const result = await Promise.race([sending, timeout])
      if (result === null) {
        return NextResponse.json({ error: UNCONFIRMED }, { status: 504 })
      }

      // Require the provider's acceptance ID. An empty or malformed reply proves nothing.
      if (result.error || typeof result.data?.id !== 'string' || !result.data.id.trim()) {
        const code = result.error?.statusCode
        // A conflict can mean the first request is still being processed.
        const refused = code != null && code >= 400 && code < 500 && code !== 409
        return NextResponse.json({ error: refused ? NOT_SENT : UNCONFIRMED }, { status: 502 })
      }

      return NextResponse.json(
        { success: true, message: 'Thanks for reaching out! We\'ll get back to you soon.' },
        { status: 200 }
      )
    } catch {
      return NextResponse.json({ error: UNCONFIRMED }, { status: 502 })
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return NextResponse.json({ error: UNCONFIRMED }, { status: 500 })
  }
}
