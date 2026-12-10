import type { Metadata } from 'next'
import Script from 'next/script'
import Link from 'next/link'
import '../work/portfolio.css'
import './about.css'
import '../work/logowall.css'
import '../work/topnav.css'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { inter, vt323, geistMono } from '../work/fonts'
import { cases } from '@/lib/cases'
import TopNav from '@/components/TopNav'

// Client logo wall: every white-alpha PNG in public/clients, alphabetical.
const LOGOS = readdirSync(join(process.cwd(), 'public', 'clients'))
  .filter((f) => f.endsWith('.png'))
  .map((f) => f.slice(0, -4))
  .sort()

// 2-3 testimonials on About (DECISIONS #34): attributed quotes only.
const QUOTES = ['01', '02', '05']
  .map((n) => cases.find((c) => c.n === n)?.testimonial)
  .filter((t): t is { q: string; a: string } => Boolean(t && t.a))

export const metadata: Metadata = {
  title: 'About | Creative Director, Sydney | Hand To Mouse',
  description: 'Nate Don, creative director of Hand To Mouse in Sydney. Brand, packaging, campaigns, content and installation, for one brand or a whole family of them.',
  keywords: ['about hand to mouse', 'nate don', 'nathan don', 'creative director sydney', 'brand design sydney', 'packaging design sydney', 'independent creative director'],
  alternates: {
    canonical: 'https://handtomouse.org/about',
  },
  openGraph: {
    title: 'About | Hand To Mouse',
    description: 'Creative director in Sydney. One studio for a whole portfolio.',
    url: 'https://handtomouse.org/about',
    type: 'website',
  },
  robots: {
    index: true,
    follow: true,
  },
}

export default function About() {
  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      {
        "@type": "ListItem",
        "position": 1,
        "name": "Home",
        "item": "https://handtomouse.org"
      },
      {
        "@type": "ListItem",
        "position": 2,
        "name": "About",
        "item": "https://handtomouse.org/about"
      }
    ]
  }

  const personSchema = {
    "@context": "https://schema.org",
    "@type": "Person",
    "name": "Nate Don",
    "alternateName": "Nathan Don",
    "jobTitle": "Creative Director",
    "description": "Creative director of Hand To Mouse in Sydney: brand, packaging, campaigns, content and installation.",
    "url": "https://handtomouse.org/about",
    "email": "hello@handtomouse.org",
    "sameAs": [
      "https://www.linkedin.com/in/nate-don",
      "https://github.com/handtomouse",
      "https://twitter.com/handtomouse",
      "https://www.instagram.com/handtomouse.studio"
    ],
    "worksFor": {
      "@type": "Organization",
      "name": "Hand To Mouse",
      "url": "https://handtomouse.org"
    },
    "address": {
      "@type": "PostalAddress",
      "addressLocality": "Sydney",
      "addressRegion": "NSW",
      "addressCountry": "AU"
    },
    "knowsAbout": [
      "Creative Direction",
      "Brand Strategy",
      "Digital Strategy",
      "Experience Design",
      "Content Strategy"
    ],
    "hasOccupation": {
      "@type": "Occupation",
      "name": "Creative Director",
      "occupationalCategory": "Creative and Cultural Industries"
    }
  }

  return (
    <>
      <Script
        id="breadcrumb-schema"
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(breadcrumbSchema),
        }}
      />
      <Script
        id="person-schema"
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(personSchema),
        }}
      />
      <link rel="stylesheet" href="https://use.typekit.net/isk4jau.css" precedence="default" />
      {/* PROPOSAL (htm-work-proposal): /about rebuilt in the /work BB-OS language.
          Copy is placeholder drawn only from facts already on the site; Nate to word it. */}
      <div className={`htm-portfolio ${inter.variable} ${vt323.variable} ${geistMono.variable}`}>
      <TopNav variant="mono" active="/about" />
      <main id="main-content" className="about-x">
        <header className="about-head">
          <span className="eyebrow">Nate Don &middot; Creative director &middot; Sydney</span>
          <h1>One studio for a whole <em>portfolio</em>.</h1>
          <p className="about-lede">
            Every good brand is a small world, where the name, the room, the pack
            and the voice all agree. I build those worlds, for one brand or a whole
            family of them, and I make every piece myself. I have 40+ brands behind
            me and as many shifts in the cellar and the foyer, so I look at yours
            the way a customer walks into it.
          </p>
        </header>
        <div className="about-grid">
          <figure className="about-photo">
            <img src="/nate-don.webp" alt="Nate Don, creative director of Hand To Mouse" width={480} height={480} />
            <figcaption>/NATE-DON &middot; SYDNEY</figcaption>
          </figure>
          <div className="about-body">
            <section>
              <span className="about-label">What I make</span>
              <ul className="about-list">
                <li>Brand + identity</li>
                <li>Packaging</li>
                <li>Campaign + social</li>
                <li>Sites + digital</li>
                <li>Board art, apparel + installation</li>
              </ul>
            </section>
            <section className="about-contact" id="contact">
              <span className="about-label">Work together</span>
              <a className="about-mail" href="mailto:hello@handtomouse.org?subject=Inquiry%20from%20About%20Page">hello@handtomouse.org</a>
              <div className="about-ctas">
                <a className="about-btn primary" href="mailto:hello@handtomouse.org?subject=New%20project%20enquiry">Start a project</a>
                <Link className="about-btn" href="/work">See the work</Link>
                <a className="about-btn" href="https://www.instagram.com/handtomouse.studio/">Instagram</a>
              </div>
            </section>
          </div>
        </div>
        <section className="about-wall" aria-label="Clients">
          <span className="about-label">Clients</span>
          <ul className="logowall">
            {LOGOS.map((s) => (
              <li key={s}><img src={`/clients/${s}.png`} alt={s.replace(/-/g, ' ')} loading="lazy" /></li>
            ))}
            {/* blank cells close the frame: the count pads to a multiple of 6 (also of 3) */}
            {Array.from({ length: (6 - (LOGOS.length % 6)) % 6 }, (_, i) => (
              <li key={`pad-${i}`} aria-hidden="true" className="lw-pad" />
            ))}
          </ul>
        </section>
        {QUOTES.length > 0 && (
          <section className="about-quotes" aria-label="What clients say">
            <span className="about-label">What clients say</span>
            <div className="about-quote-grid">
              {QUOTES.map((t) => (
                <figure key={t.a} className="about-quote">
                  <blockquote>&ldquo;{t.q}&rdquo;</blockquote>
                  <figcaption>{t.a}</figcaption>
                </figure>
              ))}
            </div>
          </section>
        )}
      </main>
      </div>
    </>
  )
}
