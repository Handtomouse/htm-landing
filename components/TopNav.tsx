// PROPOSAL (htm-work-proposal): slim top menu for every page except home.
// Three looks under review: 'mono' (VT323 caps + amber open-for-work dot),
// 'serif' (home wordmark + quiet sans links), 'hand' (pixel hand + mono links).
import Link from 'next/link'

export type TopNavVariant = 'mono' | 'serif' | 'hand'

const LINKS: Array<[href: string, label: string]> = [
  ['/work', 'Work'],
  ['/about', 'About'],
  // /contact ships in the next PR (menu + contact); until then Contact lands on About's contact block.
  ['/about#contact', 'Contact'],
]

export default function TopNav({ variant = 'mono', active }: { variant?: TopNavVariant; active?: string }) {
  return (
    <nav className={`topnav topnav-${variant}`} aria-label="Main">
      <Link href="/" className="topnav-home" aria-label="Hand To Mouse home">
        {variant === 'serif' && <img src="/HTM-LOGOS-WORDMARK.svg" alt="" className="topnav-wordmark" />}
        {variant === 'hand' && (
          <>
            <img src="/hand-sprite-right.svg" alt="" className="topnav-handimg" />
            <span>HandToMouse</span>
          </>
        )}
        {variant === 'mono' && <span>HandToMouse</span>}
      </Link>
      <ul>
        {LINKS.map(([href, label]) => (
          <li key={href}>
            <Link href={href} className={active === href ? 'is-active' : undefined}>{label}</Link>
          </li>
        ))}
      </ul>
      {variant === 'mono' && <span className="topnav-status"><i aria-hidden="true" />Taking projects for 2027</span>}
    </nav>
  )
}
