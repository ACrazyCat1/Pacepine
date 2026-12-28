import { memo, useLayoutEffect, useRef } from 'react'

// A small seeded generator keeps the tree line stable through renders and theme changes.
function grove(seed: number, x0: number, width: number, count: number, height: number,
               ground: (x: number) => number) {
  function rand() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  return Array.from({ length: count }, (_, i) => {
    const x = x0 + (i + rand()) * width / count
    const h = height * (.25 + rand() * .85)
    return <use key={i} href="#fir" transform={`translate(${x.toFixed(1)} ${ground(x).toFixed(1)}) scale(${(h / 60).toFixed(3)})`} />
  })
}

export const Landscape = memo(function Landscape() {
  const art = useRef<SVGSVGElement>(null)
  const sun = useRef<SVGEllipseElement>(null)
  useLayoutEffect(() => {
    // Compensate for the varying aspect ratio of the summary card.
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width) sun.current?.setAttribute('rx', String(32 * 600 * height / (208 * width)))
    })
    observer.observe(art.current!)
    return () => observer.disconnect()
  }, [])
  return <svg ref={art} className="landscape" viewBox="0 0 600 208" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stopColor="var(--sky)"/><stop offset=".67" stopColor="var(--haze)"/></linearGradient>
      <linearGradient id="veil"><stop stopColor="var(--mist)"/><stop offset=".225" stopColor="var(--mist)" stopOpacity=".98"/><stop offset=".49" stopColor="var(--mist)" stopOpacity=".2"/><stop offset=".65" stopColor="var(--mist)" stopOpacity="0"/></linearGradient>
      <radialGradient id="glow"><stop stopColor="#fff3ba" stopOpacity=".75"/><stop offset="1" stopColor="#fff3ba" stopOpacity="0"/></radialGradient>
      <path id="fir" d="M-1 2h2l.4-9 10 2-5-7 3 1-5-8 5 2-5.4-9 4.4 1-5.4-10 3 1-4-9 2.5 1L0-60l-4.8 19 2.6-2.5-4.5 11 3.3-1.8L-9-24l5-2-6 11 5-3-5.5 9 4-1L-12-3l11-4z"/>
      <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".78" numOctaves="3" stitchTiles="stitch"/></filter>
    </defs>
    <path fill="url(#sky)" d="M0 0h600v208H0z"/>
    <circle cx="398" cy="71" r="90" fill="url(#glow)" opacity=".75"/>
    <ellipse ref={sun} cx="398" cy="71" rx="32" ry="32" fill="var(--sun)"/>
    <g fill="var(--cloud)">
      <path d="M212 83q30-2 45-6t36 1l46 5zm168-1q20-2 32-5t27 1l25 4zM469 36l23-4 21 1 22-3 27 5zM281 53l14-2 18-1 28 4z"/>
      <path d="M525 59l27-3 21-5q8-2 33-1v8zM358 94l21-2 10-2 35 3z"/>
    </g>
    <path fill="var(--far)" d="M80 127l74-42 16 6 13-2 37 21 28-12 24 6 30-17 6 2 22-10 6 4 9-1 42 22 31-5 37 12 76-38 13 7 2-3 15 4 18-7 22-13v147H80Z"/>
    <path fill="var(--ridge)" d="M120 135l82-30 34 6 13-4 12 1 23-9 11 3 24 11 23-8 27 8 48-17 15 2 24 3 73 3 40-15 12 6 19-9v122H120Z"/>
    <path fill="var(--back)" d="M135 111l54-11 38 13 13 2 44 11 43-8 37 12 25-4 50-12 42 23 119-39v110H135Z"/>
    <path fill="var(--cliff)" d="M263 187l38-29 47-16 36-18 19-6 27-21 13-5 18-16 14-6 12-11 10 6 16 15 6 2 17 18 10 6 15 13 39 17v72H263Z"/>
    <path fill="var(--lit)" d="M487 59l-15 26-16 9 2 5-21 7-9 11-25 2 27-22 13-5 18-16 14-6z"/>
    <path fill="var(--face)" d="M487 59l7 21 8 12-1 7 17 25 25 20-10-23-6-10 21 13-8-14 23 12-28-23-16-17-6-2-16-15z"/>
    <path fill="var(--lit)" opacity=".5" d="M481 84l-30 37 18-11 10-8zm-49 29-23 15-30 8 13-7z"/>
    <path stroke="var(--trunk)" strokeWidth="1.65" d="M487 60V26"/>
    <path fill="#fc714e" d="M487 26c9-3 15 6 27 2l-5 7 6 6c-10 4-19-6-28-2z"/>
    <g fill="none" stroke="var(--trunk)" strokeWidth="1.45" strokeLinecap="round">
      <path d="M316 46q4-1 7 2 2-5 7-6m-27 15q3 0 5 2 1-3 4-4m31-21q4-1 6 2 2-4 6-5"/>
    </g>
    <path fill="var(--mid)" d="M0 143q153-53 274-7l68 21q111-31 258-53v104H0Z"/>
    <g fill="var(--mid)">{grove(31, 159, 164, 69, 16, x => 140 + (x-285)*.3 + (x-285)**2*.0014)}
      {grove(28, 377, 230, 140, 19, x => 155 - (x-377)*.218)}</g>
    <path fill="var(--slope)" d="M212 180q77-10 156-24c91-17 121-39 232-6v58H212z"/>
    <path fill="var(--slope2)" d="M188 149c98-15 139 24 246 16s105-38 166-30v73H188z"/>
    <path fill="var(--trail)" d="M463 138c-69 17 56 15 13 27-27 8-151 15-106 43h-54c-8-34 135-38 155-45 31-10-67-12-8-25z"/>
    <g fill="var(--forest)">
      <path d="M408 208q65-45 125-52l67-28v80zM0 142q188-17 305 66H0Z"/>
      {grove(212, 436, 175, 48, 33, x => 199 - (x-436)*.405)}
      {grove(14, 156, 136, 33, 36, x => 156 + (x-156)*.37)}
    </g>
    <g fill="var(--trunk)">
      <path d="M448 208q99-45 152-54v54Z"/>
      {grove(17, 473, 135, 26, 43, x => 207 - (x-473)*.36)}
      <use href="#fir" transform="translate(555 200) scale(1.46)"/>
      <use href="#fir" transform="translate(586 184) scale(2.05)"/>
      <use href="#fir" transform="translate(532 214) scale(1.13)"/>
      <use href="#fir" transform="translate(498 215) scale(.84)"/>
      <use href="#fir" transform="translate(268 227) scale(1.36)"/>
      <use href="#fir" transform="translate(289 230) scale(1.03)"/>
    </g>
    <path filter="url(#grain)" d="M0 0h600v208H0Z" opacity=".085" style={{mixBlendMode:'multiply'}}/>
    <path fill="url(#veil)" d="M0 0h600v208H0Z"/>
  </svg>
})
