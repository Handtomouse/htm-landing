// Shared validation utilities
// Used by API routes and components to ensure consistent validation

/**
 * Validates an email address using a standard regex pattern
 * Checks for: non-empty, contains @, has domain part
 */
export function isValidEmail(email: string): boolean {
  if (!email || typeof email !== 'string') return false
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  return re.test(email.trim())
}

/**
 * A single, unquoted Reply-To address for the website contact form.
 * Preserve the address exactly apart from outer whitespace. No DNS lookups.
 */
export function contactEmail(value: unknown): string | null {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return null
  const address = value.trim()
  if (address.length > 254) return null
  const parts = address.split('@')
  if (parts.length !== 2) return null
  const [local, domain] = parts
  if (local.length > 64 || local.split('.').some(part => !/^[a-z0-9!#$%&'*+/=?^_{|}~\x60-]+$/i.test(part))) return null

  const labels = domain.split('.')
  if (labels.length < 2 || labels[labels.length - 1].length < 2) return null
  if (!labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return null
  return address
}

/**
 * Escapes HTML special characters to prevent XSS attacks
 * Used when displaying user input or storing in databases
 */
export function escapeHtml(text: string): string {
  if (!text || typeof text !== 'string') return ''
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

/**
 * Sanitizes a string by trimming whitespace and limiting length
 */
export function sanitizeInput(input: string, maxLength: number = 1000): string {
  if (!input || typeof input !== 'string') return ''
  return input.trim().slice(0, maxLength)
}
