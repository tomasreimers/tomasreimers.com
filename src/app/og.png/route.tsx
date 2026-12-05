import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import { OG_IMAGE } from '../og-image'

// The social share card. This is a route handler named `og.png` rather than
// the `opengraph-image` file convention on purpose: with `output: "export"`
// that convention writes a file called `opengraph-image` with no extension,
// which static hosts serve as `application/octet-stream`, and several link
// unfurlers (Facebook, LinkedIn, iMessage, Slack) refuse to show an image
// that isn't served as one. A `.png` file is served as `image/png` everywhere.
// The URL, size and alt text live in ../og-image.ts and are wired up in
// `metadata` in ../layout.tsx.
export const dynamic = 'force-static'

const { width: W, height: H } = OG_IMAGE

// Matches DARK_SKY_COLOR in ../stars/Background.tsx and body in globals.scss
const SKY = '#010206'

// Deterministic PRNG so every build produces the same sky.
function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// The Milky Way runs diagonally from bottom-left to top-right, like on the
// site. Distance from that line, normalised to 0..1 across the card.
function distanceFromBand(x: number, y: number) {
  // Line through (0, H) and (W, 0)
  return Math.abs(H * x + W * y - W * H) / Math.hypot(W, H) / H
}

type Star = { x: number; y: number; r: number; o: number; tint: string }

const TINTS = ['255,255,255', '255,244,228', '226,236,255', '255,236,214']

function makeStars(): Star[] {
  const rand = mulberry32(20261205)
  const stars: Star[] = []
  while (stars.length < 650) {
    const x = rand() * W
    const y = rand() * H
    // Denser near the band, sparser away from it
    const d = distanceFromBand(x, y)
    if (rand() > 0.35 + 0.65 * Math.exp(-d * d * 8)) continue
    // Mostly faint pinpricks, a few bright ones
    const m = Math.pow(rand(), 6)
    stars.push({
      x,
      y,
      r: 0.7 + m * 2.0,
      o: 0.45 + m * 0.55,
      tint: TINTS[Math.floor(rand() * TINTS.length)],
    })
  }
  return stars
}

const STARS = makeStars()

// The Milky Way's haze: a few overlapping soft strips laid along the band.
// (Linear gradients on long rotated strips render cleanly in Satori; rotated
// radial gradients show their box edges.)
const HAZE = [
  { thickness: 420, offset: 0, o: 0.07 },
  { thickness: 240, offset: -30, o: 0.08 },
  { thickness: 110, offset: 20, o: 0.07 },
]
const BAND_LENGTH = Math.ceil(Math.hypot(W, H)) + 200
const BAND_ANGLE = (-Math.atan2(H, W) * 180) / Math.PI

export async function GET() {
  const [instrumentSerif, lora] = await Promise.all([
    readFile(join(process.cwd(), 'src/app/fonts/InstrumentSerif-Regular.ttf')),
    readFile(join(process.cwd(), 'src/app/fonts/Lora-Regular.ttf')),
  ])

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          position: 'relative',
          background: `linear-gradient(160deg, #0e1328 0%, #080c1c 50%, ${SKY} 100%)`,
          fontFamily: 'Lora',
        }}
      >
        {HAZE.map((g, i) => (
          <div
            key={`h${i}`}
            style={{
              position: 'absolute',
              left: W / 2 - BAND_LENGTH / 2,
              top: H / 2 - g.thickness / 2 + g.offset,
              width: BAND_LENGTH,
              height: g.thickness,
              transform: `rotate(${BAND_ANGLE.toFixed(2)}deg)`,
              background: `linear-gradient(180deg, rgba(190,196,214,0) 0%, rgba(190,196,214,${g.o}) 50%, rgba(190,196,214,0) 100%)`,
            }}
          />
        ))}
        {STARS.map((s, i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: s.x - s.r,
              top: s.y - s.r,
              width: s.r * 2,
              height: s.r * 2,
              borderRadius: '50%',
              background: `rgba(${s.tint},${s.o.toFixed(2)})`,
              boxShadow: s.r > 1.6 ? `0 0 ${Math.round(s.r * 4)}px rgba(${s.tint},0.55)` : 'none',
            }}
          />
        ))}
        {/* Same soft pool of darkness the site puts behind its text */}
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: W,
            height: H,
            background: 'radial-gradient(ellipse 52% 46% at 50% 50%, rgba(1,2,6,0.82) 0%, rgba(1,2,6,0.6) 55%, rgba(1,2,6,0) 100%)',
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: W,
            height: H,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div style={{ fontSize: 112, lineHeight: 1, color: '#ffffff', fontFamily: 'Instrument Serif' }}>
            Tomas Reimers
          </div>
          <div style={{ fontSize: 34, color: '#b0bad0', marginTop: 24 }}>
            Founder. Software developer.
          </div>
        </div>
        <div
          style={{
            position: 'absolute',
            left: 0,
            bottom: 44,
            width: W,
            display: 'flex',
            justifyContent: 'center',
            fontSize: 20,
            letterSpacing: 4,
            color: '#7d89a6',
          }}
        >
          TOMASREIMERS.COM
        </div>
      </div>
    ),
    {
      width: W,
      height: H,
      fonts: [
        { name: 'Instrument Serif', data: instrumentSerif, style: 'normal', weight: 400 },
        { name: 'Lora', data: lora, style: 'normal', weight: 400 },
      ],
    }
  )
}
