import { Instrument_Serif } from 'next/font/google'
import s from './page.module.scss'
import Signature from './signature/Signature'
import CanvasBackground from './stars/LazyBackground'

const instrumentSerif = Instrument_Serif({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-display',
})

// Inline SVGs keep the page dependency-free. Brand marks are from Simple Icons
// (CC0); the pen is Lucide's "pen-line" (ISC).
const LINKS = [
  {
    label: 'Blog',
    href: 'https://blog.tomasreimers.com',
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 20h9" />
        <path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
      </svg>
    ),
  },
  {
    label: 'Twitter',
    href: 'https://twitter.com/tomasreimers',
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
        <path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" />
      </svg>
    ),
  },
  {
    label: 'LinkedIn',
    href: 'https://www.linkedin.com/in/tomasreimers',
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
        <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
      </svg>
    ),
  },
]

export default function Home() {
  return (
    <>
      <CanvasBackground />
      <main className={`${s.container} ${instrumentSerif.variable}`}>
        <header className={s.header}>
          <h1>Tomas Reimers</h1>
          <ul className={s.iconLinks} aria-label="Links">
            {LINKS.map(({ label, href, icon }) => (
              <li key={href}>
                <a className={s.iconButton} href={href} aria-label={label} data-label={label}>
                  {icon}
                </a>
              </li>
            ))}
          </ul>
        </header>
        <h2>About</h2>
        <p>I lead Origin at SpaceXAI (our GitHub competitor). Previously I co-founded <a href="https://graphite.com">Graphite</a> (acq&apos;d by Cursor), and before that I was a software developer at Facebook NY.</p>
        <h2>Backstory</h2>
        <p>
          I started programming to make video games: When I was 10 or so my parents told me I couldn&apos;t get the video games I wanted, and—in a move that probably tells you more about me than anything else—I decided I would learn to build my own.
        </p>
        <Signature />
      </main>
    </>
  )
}
