import type { ReactNode } from 'react'
import type { GameState } from '../core/reply.ts'
import {
  groupAgreement,
  hotTakes,
  mostAgreed,
  mostConfused,
  mostControversial,
  recognized,
  servingOrder,
  tastePairs,
} from '../core/stats.ts'
import type { StatsInput } from '../core/stats.ts'
import { fill, t } from '../core/texts.ts'

const percent = (n: number) => n.toLocaleString('nb-NO', { maximumFractionDigits: 0 })

/** «Morsomme tall»: facts worked out from what the reveal shows everyone. */
export function FunFacts({ state }: { state: GameState }) {
  const reveal = state.reveal
  const result = reveal?.result
  if (!reveal || !result) return null
  const beers = new Map(reveal.beers.map((b) => [b.number, b.name]))
  const n = beers.size
  const input: StatsInput = {
    beers,
    orders: new Map(reveal.orders.filter((o) => o.order.length === n && n > 0).map((o) => [o.seat, o.order])),
    guesses: new Map(reveal.guesses.map((g) => [g.seat, g.guesses])),
    groupPlace: new Map(result.itemsInPlay.map((x, i) => [x, result.groupPlace[i] ?? 0])),
  }
  const name = (seat: number) => state.players.find((p) => p.seat === seat)?.nickname ?? `#${seat}`

  const facts: ReactNode[] = []
  const rec = recognized(input)
  if (rec) {
    // Only worth saying when at least two got it right.
    const best = rec.best.filter((b) => b.correct >= 2)
    if (best.length === 1) facts.push(fill(t['fun.recognized'], { name: best[0]!.name, correct: best[0]!.correct, guessed: best[0]!.guessed }))
    if (best.length === 2) {
      facts.push(fill(t['fun.recognizedTwo'], { names: best.map((b) => b.name).join(' og '), correct: best[0]!.correct, guessed: best[0]!.guessed }))
    }
    if (rec.nobody.length > 0 && rec.nobody.length <= 3) facts.push(fill(t['fun.nobody'], { names: rec.nobody.join(', ') }))
    if (rec.nobody.length > 3) facts.push(fill(t['fun.nobodyMany'], { count: rec.nobody.length, total: n }))
  }
  const confused = mostConfused(input)
  if (confused) facts.push(fill(t['fun.confused'], { ...confused }))
  const hot = mostControversial(input)
  if (hot) {
    facts.push(
      fill(t['fun.controversial'], {
        beer: hot.beer,
        high: name(hot.high.seat),
        highPlace: hot.high.place,
        low: name(hot.low.seat),
        lowPlace: hot.low.place,
      }),
    )
  }
  const agreed = mostAgreed(input)
  if (agreed) {
    facts.push(
      agreed.high.place === agreed.low.place
        ? fill(t['fun.agreedSame'], { beer: agreed.beer, place: agreed.high.place })
        : fill(t['fun.agreed'], { beer: agreed.beer, from: agreed.high.place, to: agreed.low.place }),
    )
  }
  const pairs = tastePairs(input)
  if (pairs) {
    facts.push(fill(t['fun.closest'], { a: name(pairs.closest.a), b: name(pairs.closest.b), percent: percent(pairs.closest.likeness) }))
    facts.push(fill(t['fun.furthest'], { a: name(pairs.furthest.a), b: name(pairs.furthest.b), percent: percent(pairs.furthest.likeness) }))
  }
  const agreement = groupAgreement(input)
  if (agreement !== null) facts.push(fill(t['fun.agreement'], { percent: percent(agreement) }))
  const order = servingOrder(input)
  if (order) facts.push(t[order === 'early' ? 'fun.early' : order === 'late' ? 'fun.late' : 'fun.none'])
  const takes = hotTakes(input)

  if (facts.length === 0 && takes.length === 0) return null
  return (
    <>
      <h2>{t['fun.heading']}</h2>
      <ul className="list fun-facts">
        {facts.map((f, i) => (
          <li key={i} className="list-row">
            <span className="grow">{f}</span>
          </li>
        ))}
      </ul>
      {takes.length > 0 && (
        <>
          <h3>{t['fun.hotTakes']}</h3>
          <ul className="list">
            {takes.map((h) => (
              <li key={h.seat} className="list-row">
                <span className="grow">{fill(t['fun.hotTake'], { name: name(h.seat), beer: h.beer, mine: h.mine, group: h.group })}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
