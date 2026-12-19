/** Small, quiet graphs for the results page. Plain SVG and CSS, no library. */

/** A horizontal bar: value out of max. */
export function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const width = max > 0 && value > 0 ? Math.max(3, Math.min(100, (100 * value) / max)) : 0
  return (
    <span className="bar" role="img" aria-label={label}>
      <span style={{ width: `${width}%` }} />
    </span>
  )
}

export interface Dot {
  place: number
  label: string
  mark?: 'you' | 'group'
}

/**
 * Places 1..n on a line, one dot each; dots on the same place stack.
 * Best is on the left.
 */
export function DotStrip({ n, dots, label }: { n: number; dots: Dot[]; label: string }) {
  const x = (place: number) => (n <= 1 ? 120 : 10 + ((place - 1) * 220) / (n - 1))
  const seen = new Map<number, number>()
  const placed = [...dots]
    .sort((a, b) => (a.mark === 'group' ? -1 : 0) - (b.mark === 'group' ? -1 : 0))
    .map((d) => {
      const k = Math.round(d.place * 2)
      const stack = seen.get(k) ?? 0
      seen.set(k, stack + 1)
      return { ...d, cx: x(d.place), cy: 26 - stack * 9 }
    })
  const top = Math.min(0, ...placed.map((d) => d.cy - 8))
  return (
    <svg className="strip" viewBox={`0 ${top} 240 ${52 - top}`} role="img" aria-label={label}>
      <line x1="10" x2="230" y1="34" y2="34" className="strip-line" />
      {placed.map((d, i) =>
        d.mark === 'group' ? (
          <rect key={i} x={d.cx - 5} y={d.cy - 5} width="10" height="10" transform={`rotate(45 ${d.cx} ${d.cy})`} className="strip-group" />
        ) : (
          <circle key={i} cx={d.cx} cy={d.cy} r={d.mark === 'you' ? 6 : 4.5} className={d.mark === 'you' ? 'strip-you' : 'strip-dot'} />
        ),
      )}
      <text x="10" y="49" className="strip-text">
        1.
      </text>
      <text x="230" y="49" textAnchor="end" className="strip-text">
        {n}.
      </text>
    </svg>
  )
}

/** Columns in serving order: taller is better liked. */
export function Columns({ values, n, label, first, last }: { values: { number: number; place: number }[]; n: number; label: string; first: string; last: string }) {
  const w = 240 / Math.max(1, values.length)
  return (
    <svg className="columns" viewBox="0 0 240 76" role="img" aria-label={label}>
      {values.map((v, i) => {
        const h = 6 + (54 * (n - v.place)) / Math.max(1, n - 1)
        return <rect key={v.number} x={i * w + 1.5} y={60 - h} width={w - 3} height={h} rx="2" className="column" />
      })}
      <text x="1" y="73" className="strip-text">
        {first}
      </text>
      <text x="239" y="73" textAnchor="end" className="strip-text">
        {last}
      </text>
    </svg>
  )
}
