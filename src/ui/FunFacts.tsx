import type { ReactNode } from 'react'
import type { GameState } from '../core/reply.ts'
import {
  confusions,
  groupAgreement,
  hotTakes,
  mostAgreed,
  mostControversial,
  recognitionList,
  servingOrder,
  servingSeries,
  tastePairs,
} from '../core/stats.ts'
import type { Spread, StatsInput } from '../core/stats.ts'
import { fill, t } from '../core/texts.ts'
import { Bar, Columns, DotStrip } from './Graphs.tsx'
import type { Dot } from './Graphs.tsx'

const whole = (n: number) => n.toLocaleString('nb-NO', { maximumFractionDigits: 0 })
const one = (n: number) => n.toLocaleString('nb-NO', { maximumFractionDigits: 1 })

function Fact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="fact-card">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

/** «Morsomme tall»: cards with a sentence and a small graph, from what the reveal shows everyone. */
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
  const me = state.me?.seat
  const name = (seat: number) => state.players.find((p) => p.seat === seat)?.nickname ?? `#${seat}`
  const legend = (
    <p className="legend">
      <span>
        <i />
        {t['graph.player']}
      </span>
      {me !== undefined && input.orders.has(me) && (
        <span>
          <i className="you" />
          {t['graph.you']}
        </span>
      )}
    </p>
  )
  const strip = (s: Spread) => {
    const dots: Dot[] = s.places.map((p) => ({ place: p.place, label: name(p.seat), mark: p.seat === me ? 'you' : undefined }))
    return (
      <>
        <DotStrip n={n} dots={dots} label={dots.map((d) => `${d.label} ${d.place}.`).join(', ')} />
        <p className="hint">{dots.map((d) => `${d.place}. ${d.label}`).join(' · ')}</p>
      </>
    )
  }

  const cards: ReactNode[] = []

  // Recognition: the best few as bars, and how many nobody knew.
  const rec = recognitionList(input)
  const known = rec.filter((r) => r.correct > 0).slice(0, 5)
  const nobody = rec.filter((r) => r.correct === 0 && r.guessed >= 2)
  if (known.length > 0 || nobody.length > 0) {
    const top = known[0]
    cards.push(
      <Fact key="rec" title={t['fun.t.recognized']}>
        {top !== undefined && top.correct >= 2 && <p>{fill(t['fun.recognized'], { name: top.name, correct: top.correct, guessed: top.guessed })}</p>}
        {known.length > 0 && (
          <ul className="fact-rows">
            {known.map((r) => (
              <li key={r.number}>
                <span>{r.name}</span>
                <span className="hint">{fill(t['fun.ofGuessed'], { correct: r.correct, guessed: r.guessed })}</span>
                <Bar value={r.correct} max={r.guessed} label={fill(t['fun.ofGuessed'], { correct: r.correct, guessed: r.guessed })} />
              </li>
            ))}
          </ul>
        )}
        {nobody.length > 0 && (
          <p className="hint">
            {nobody.length <= 3 ? fill(t['fun.nobody'], { names: nobody.map((r) => r.name).join(', ') }) : fill(t['fun.nobodyMany'], { count: nobody.length, total: n })}
          </p>
        )}
      </Fact>,
    )
  }

  const mix = confusions(input).slice(0, 3)
  if (mix.length > 0) {
    cards.push(
      <Fact key="mix" title={t['fun.t.confused']}>
        <p>{fill(t['fun.confused'], { ...mix[0]! })}</p>
        {mix.length > 1 && (
          <ul className="fact-rows">
            {mix.slice(1).map((c) => (
              <li key={`${c.beer}-${c.guessedAs}`}>
                <span>{fill(t['fun.confusedRow'], { beer: c.beer, guessedAs: c.guessedAs })}</span>
                <span className="hint">{fill(t['fun.times'], { times: c.times })}</span>
              </li>
            ))}
          </ul>
        )}
      </Fact>,
    )
  }

  const hot = mostControversial(input)
  if (hot) {
    cards.push(
      <Fact key="hot" title={t['fun.t.controversial']}>
        <p>
          {fill(t['fun.controversial'], {
            beer: hot.beer,
            high: name(hot.high.seat),
            highPlace: hot.high.place,
            low: name(hot.low.seat),
            lowPlace: hot.low.place,
          })}
        </p>
        {strip(hot)}
      </Fact>,
    )
  }

  const agreed = mostAgreed(input)
  if (agreed) {
    cards.push(
      <Fact key="agreed" title={t['fun.t.agreed']}>
        <p>
          {agreed.high.place === agreed.low.place
            ? fill(t['fun.agreedSame'], { beer: agreed.beer, place: agreed.high.place })
            : fill(t['fun.agreed'], { beer: agreed.beer, from: agreed.high.place, to: agreed.low.place })}
        </p>
        {strip(agreed)}
      </Fact>,
    )
  }

  const pairs = tastePairs(input)
  const agreement = groupAgreement(input)
  if (pairs || agreement !== null) {
    cards.push(
      <Fact key="pairs" title={t['fun.t.pairs']}>
        {agreement !== null && (
          <>
            <p className="fact-big">{whole(agreement)} %</p>
            <p>{t['fun.agreementLine']}</p>
          </>
        )}
        {pairs && (
          <ul className="fact-rows">
            {[
              { label: t['fun.closestLabel'], p: pairs.closest },
              { label: t['fun.furthestLabel'], p: pairs.furthest },
            ].map(({ label, p }) => (
              <li key={label}>
                <span>
                  <span className="hint">{label}</span>
                  <br />
                  {name(p.a)} og {name(p.b)}
                </span>
                <span className="big-number">{whole(p.likeness)} %</span>
                <Bar value={p.likeness} max={100} label={`${whole(p.likeness)} %`} />
              </li>
            ))}
          </ul>
        )}
      </Fact>,
    )
  }

  const series = servingSeries(input)
  const order = servingOrder(input)
  if (series && order) {
    cards.push(
      <Fact key="order" title={t['fun.t.order']}>
        <p>{t[order === 'early' ? 'fun.early' : order === 'late' ? 'fun.late' : 'fun.none']}</p>
        <Columns
          values={series.series}
          n={n}
          label={series.series.map((s) => `${s.number}: ${one(s.place)}.`).join(', ')}
          first={fill(t['result.drinkNo'], { number: series.series[0]!.number })}
          last={fill(t['result.drinkNo'], { number: series.series[series.series.length - 1]!.number })}
        />
        <p className="hint">{fill(t['fun.orderAvg'], { first: one(series.first), last: one(series.last) })}</p>
      </Fact>,
    )
  }

  const takes = hotTakes(input)
  if (takes.length > 0) {
    cards.push(
      <Fact key="takes" title={t['fun.hotTakes']}>
        <ul className="fact-rows">
          {takes.map((h) => (
            <li key={h.seat}>
              <span>
                <strong>{name(h.seat)}</strong>
                <br />
                {fill(t['fun.hotTakeLine'], { beer: h.beer, mine: h.mine, group: one(h.group) })}
              </span>
              <span />
              <span style={{ gridColumn: '1 / -1' }}>
                <DotStrip
                  n={n}
                  dots={[
                    { place: h.group, label: t['graph.group'], mark: 'group' },
                    { place: h.mine, label: name(h.seat), mark: h.seat === me ? 'you' : undefined },
                  ]}
                  label={fill(t['fun.hotTake'], { name: name(h.seat), beer: h.beer, mine: h.mine, group: one(h.group) })}
                />
              </span>
            </li>
          ))}
        </ul>
        <p className="legend">
          <span>
            <i />
            {t['graph.player']}
          </span>
          <span>
            <i className="group" />
            {t['graph.group']}
          </span>
        </p>
      </Fact>,
    )
  }

  if (cards.length === 0) return null
  return (
    <>
      <h2>{t['fun.heading']}</h2>
      {(hot || agreed) && legend}
      {cards}
    </>
  )
}
