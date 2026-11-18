import {
  Fragment, useEffect, useMemo, useState, type CSSProperties, type ReactNode,
} from 'react'
import { listOf, useStored } from '../../lib/useStored'
import type { LearnsetDex, Move, MoveDex, Pokemon, SetDex, StatKey, TypeChart } from '../../data/types'
import { STAT_LABELS, RULES, type Rules } from '../../lib/stats'
import {
  GIVEABLE_ITEMS, MODELLED_ABILITIES, canReadPower, itemEffect, itemMatters, typeBoosted,
  type Status,
} from '../../lib/damage'
import { VARIABLE_POWER } from '../../lib/matchup'
import {
  EV_STATS, IV_MAX, SET_SIZE, assumeFrom,
  emptySpread, lowered,
  opponentsFrom, planFor, spent, statOfSpread, tradeFor, usualMoves,
  type Exchange, type PlanField, type SideField,
  type Assumptions, type Shot, type Spread, type Threshold,
} from '../../lib/evPlan'
import { Sprite } from '../../components/Sprite'
import { TypeChip } from '../../components/TypeChip'
import { MoveCategory } from '../../components/MoveCategory'
import { createPortal } from 'react-dom'
import { PokemonLink } from '../../components/PokemonLink'
import { usePokemonModal, type ModalTab } from '../pokemon/PokemonModalContext'
import { toId } from '../../data/load'
import { DropPicker, type DropItem } from '../../components/DropPicker'
import { isMega, megaBaseId, type LeagueDex } from '../../data/league'
import type { Team, TeamEntry } from './TeamEditor'

/**
 * What to spend EVs on, worked out against the team on the other side.
 *
 * Every other EV tool is a spreadsheet: it tells you what the number becomes
 * and leaves you to know whether that matters. The number never matters on
 * its own — 12 Special Attack is worth having or worth nothing depending
 * entirely on whether it moves a 5HKO to a 4HKO on something they actually
 * brought. Both teams are already on screen here, so the question can be
 * answered rather than left.
 *
 * One column per stat, each with a slider above it. The three defensive
 * ones and Speed list what that stat could buy against them, cheapest
 * first, lighting up as the slider pays for it. Attack and Special Attack
 * are not lists of purchases but readings: one row per Pokémon over there,
 * saying what the chosen set does to it and how the odds move as you spend.
 */

/** The nature a stat can be given, as the multiplier the maths wants. */
const NATURES: { mult: number; title: string }[] = [
  { mult: 0.9, title: 'Hindering nature' },
  { mult: 1, title: 'Neutral nature' },
  { mult: 1.1, title: 'Boosting nature' },
]

/**
 * A move's name in its own type's colour.
 *
 * The palette is the one the chips use, taken from the variable each type
 * class sets rather than written out again here, and pulled a quarter of
 * the way towards the page's own ink: Dark and Ghost are chosen to be read
 * as a white word on a dark ground, and unmixed they are barely visible as
 * the word itself.
 */
const typeInk = (type?: string) => (type ? ` ev-ink type-${type.toLowerCase()}` : '')

/** A nature gives one stat and takes from another, so only one of each. */
const natureIsLegal = (s: Spread) => {
  const plus = EV_STATS.filter((k) => s.nature[k] > 1).length
  const minus = EV_STATS.filter((k) => s.nature[k] < 1).length
  return plus <= 1 && minus <= 1
}

/** HP has no nature: no nature in the games touches it. */
const takesNature = (stat: StatKey) => stat !== 'hp'

/**
 * The shapes a Pokémon takes mid-battle, where it takes more than one.
 *
 * Aegislash is 60 Defense in one stance and 150 in the other, and a spread
 * chosen against one of those is not a spread for the other. Twenty-eight
 * Pokémon have a second shape they change into without being a second draft
 * pick; for everything else this comes back with one entry and no toggle.
 *
 * Found through `battleOnly`, which each changed forme carries pointing back
 * at the one it reverts to.
 */
function battleFormes(id: string, dex: LeagueDex) {
  const mon = dex[id]
  if (!mon) return []
  const base = mon.battleOnly?.[0] ?? id
  const ids = [base, ...Object.keys(dex).filter((k) => dex[k].battleOnly?.includes(base))]

  /*
   * And its Mega, or the thing it is the Mega of.
   *
   * Not a battle forme in this data — a Mega is drafted separately and
   * points back at its base rather than through `battleOnly` — but it
   * is the same question being asked: which shape is this Pokémon in
   * while the numbers are being read. Whichever half was drafted, the
   * turn before the stone and the turn after are both real turns, and
   * Charizard has two of the second kind.
   *
   * Through `megaBaseId` rather than the base species, because four of
   * them evolve from a forme: Meowstic-F-Mega comes from Meowstic-F and
   * Meowstic-M-Mega from the plain one, and both say only "Meowstic".
   */
  if (isMega(mon)) {
    const from = megaBaseId(mon)
    if (from && dex[from]) ids.push(from)
  } else {
    for (const k of Object.keys(dex)) {
      if (isMega(dex[k]) && megaBaseId(dex[k]) === id) ids.push(k)
    }
  }

  return [...new Set(ids)].filter((k) => dex[k]).map((k) => ({ id: k, pokemon: dex[k] }))
}

/** Short on the button, spelled out on hover. */
/** How big the Pokemon along the top are drawn. */
const SPRITE_W = 64
const SPRITE_H = 53
/**
 * The one being read, beside the control that picks it.
 *
 * Bigger than the rest because it is the subject rather than a choice:
 * the dropdown and the six opposite are how you say which Pokémon, and
 * this is the Pokémon.
 */
/* Square, which is what the sprites are: asked for 64 by 53 the drawing
 * is boxed into the 53 and comes out smaller than the space it is given. */
const FACE_W = 96
const FACE_H = 96

/**
 * One stat of a credited spread: a slider, its number, and its nature.
 *
 * Three buttons could say bare, maxed, and maxed with a nature, and
 * nothing in between — which is most of what gets run. Incineroar's 96
 * Defense had no way of being said and came out as either nothing or
 * everything, neither of which is what it does.
 */
function AssumeStat({ stat, spread, limits, onEvs, onNature, value }: {
  stat: StatKey
  spread: Spread
  limits: Limits
  onEvs: (n: number) => void
  onNature: (mult: number) => void
  /**
   * What the stat actually reads, where the caller can work it out.
   *
   * In the loadout panel there is no room for both, and the EV count is
   * the thing being set. Down the damage calculator's column there is,
   * and the other side of the page shows the number the stat comes to —
   * so this one does too, with the EVs beside the bar that sets them.
   * Two columns that read differently are two things to learn.
   */
  value?: number
}) {
  const evs = spread.evs[stat]
  const nature = spread.nature[stat]
  const cycle = NATURES.filter((n) => n.mult === 1
    || n.mult === nature
    || !EV_STATS.some((k) => k !== stat && spread.nature[k] === n.mult))
  const now = NATURES.find((n) => n.mult === nature) ?? NATURES[1]
  const next = cycle[(cycle.findIndex((n) => n.mult === now.mult) + 1) % cycle.length]

  return (
    <label className="ev-assume-stat">
      {/* The stat, what it reads, and the nature that bends it, all packed
          left on one line with the bar under them. Laid out rather than
          left to the grid to place: with the bar written between them it
          took the second row and pushed the number and the nature down to
          a third, under the thing they label. */}
      <span className="ev-assume-head">
        <em>{STAT_LABELS[stat]}</em>
        <b>{value ?? evs}{nature > 1 ? '+' : nature < 1 ? '\u2212' : ''}</b>
        {takesNature(stat) && (
          <button
            type="button"
            className="ev-nature"
            aria-pressed={now.mult !== 1}
            disabled={cycle.length < 2}
            title={cycle.length > 1
              ? `${now.title} \u2014 click for ${next.title.toLowerCase()}`
              : `${now.title} \u2014 the other two are spoken for`}
            onClick={() => onNature(next.mult)}
          >
            {/* The sign as its own item rather than a character in the word. A
              plus and a minus sit on the font's math axis, which is set
              against lowercase and reads low beside a capital N; as a flex
              item it centres on the line the word does. */}
            {now.mult !== 1 && <i aria-hidden="true">{now.mult > 1 ? '+' : '\u2212'}</i>}
            Nature
          </button>
        )}
      </span>
      {/* EVs and nothing else. The bar ran a step past each end to set
          the nature, which put two decisions on one control and a step
          that looked like 256 EVs at the end of a bar that stops at
          252 — the pill above says the nature. */}
      <span className="ev-spend">
        {value != null && (
          <span className="ev-evs" title={`${evs} ${limits.unit}`}>{evs}</span>
        )}
        <input
          type="range" min={0} max={limits.max} step={limits.step} value={evs}
          aria-label={`${STAT_LABELS[stat]} ${limits.unit}`}
          onChange={(e) => onEvs(Number(e.target.value))}
        />
      </span>
    </label>
  )
}

/**
 * Odds as a player says them. "Guaranteed" and "never" rather than 100% and
 * 0%, because those two are the only ones you can actually plan on and a
 * number reads as one more thing to weigh.
 */
function odds(p: number): string {
  if (p >= 0.9995) return 'always'
  if (p <= 0.0005) return 'never'
  return `${(p * 100).toFixed(p < 0.1 ? 1 : 0)}%`
}

/**
 * The knockout in words, the way a damage calculator says it.
 *
 * Where the rolls disagree — it falls in two on a good one and three on a
 * bad one — the pair of counts is not the useful thing to print. "84% 2HKO"
 * is, and the three is implied by the sixteen percent it leaves. Where every
 * roll agrees there is one count and no odds to give.
 */
function ShotOutcome({ shot, chance }: { shot: Shot; chance: number }) {
  if (!Number.isFinite(shot.hits)) return <>no damage</>
  if (shot.soonest === shot.hits || chance <= 0) return <>{shot.hits}HKO</>
  return (
    <span title={`${odds(chance)} to ${shot.soonest}HKO, ${shot.hits} otherwise`}>
      {odds(chance)} {shot.soonest}HKO
    </span>
  )
}

/**
 * How to read this tab, for someone opening it for the first time.
 *
 * Plainly. The columns are dense and what each number refers to is not
 * obvious from looking at them, so this says what each control does and
 * what each figure means, and leaves the reader to decide whether any of
 * it is useful.
 */
export function EvHelp({ onClose }: { onClose: () => void }) {
  // Escape closes it, the way it closes everything else that opens over the
  // page. The backdrop takes a click for the same reason.
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  return (
    <div className="ev-help" role="dialog" aria-modal="true" aria-label="How the EV calculator works">
      <button type="button" className="ev-help-away" aria-label="Close" onClick={onClose} />
      <div className="ev-help-panel">
        <header>
          <h2>How this tab works</h2>
          <button type="button" className="ev-help-close" aria-label="Close" onClick={onClose}>
            {'\u00d7'}
          </button>
        </header>

        <div className="ev-help-body">
          <p>
            This tab works out what EVs do for one Pokémon against the team it is facing.
            Both teams are already loaded, so each figure refers to a specific Pokémon on
            the other side rather than to the stat on its own.
          </p>

          <h3>Which numbers</h3>
          <p>
            Champions spends SP and Gen 9 spends EVs. The toggle at the left of the row
            above the columns picks between them: 66 SP with 32 to a stat and one at a
            time, or 508 EVs with 252 to a stat and four at a time. Both come to the same
            place fully invested at level 50 — 252 EVs is 31 points of a stat and 32 SP is
            32 — so what changes is what a partial investment costs and how finely it can
            be cut. Champions also has no IVs: the stat it gives is the one a Gen 9 Pokémon
            has at 31, and there is nothing to breed for or drop, so the six IV boxes are
            not offered. Champions is where it starts, being what the league plays.
          </p>

          <h3>Setting it up</h3>
          <ol>
            <li>
              Pick your Pokémon from the dropdown in the blue box. Both teams are listed,
              grouped by coach.
            </li>
            <li>
              Choose its four moves. They start filled with its most-used set, topped up
              from the damaging moves this format plays. The Attack and Special Attack
              columns read from these four and nothing else.
            </li>
            <li>
              The <code>{'\u22ef'}</code> under each sprite on the red side opens that
              Pokémon. You can hide it from the columns, credit it with 252 HP or a
              boosting nature, give it an item, switch its ability, lower an IV where the
              rules have any, or add a move to the ones it is reckoned to have. Each choice
              appears as a pill under the sprite, and the columns update.
            </li>
          </ol>

          <h3>Reading a row</h3>
          <p className="ev-help-eg">
            <span>Incineroar</span>
            <em>94% 1HKO</em>
            <span>Earthquake</span>
            <em>98.8–117.6%</em>
          </p>
          <p>
            Earthquake does between 98.8% and 117.6% of Incineroar&rsquo;s HP, which knocks
            it out in one hit 94% of the time and in two otherwise. The range is the sixteen
            damage rolls, lowest to highest. Both figures change as the sliders move.
          </p>
          <p>
            HP, Defense and Special Defense show the same thing in reverse — their moves
            against your Pokémon. Attack and Special Attack list each of your four moves
            against each of their Pokémon, in passes: your strongest result against each of
            them first, then the next, and so on.
          </p>

          <h3>Green rows</h3>
          <p>
            A row is green when its guaranteed hit count already matches the best that
            column can reach — the fewest hits when attacking, the most when defending.
            Further EVs in that stat do not change the outcome against that Pokémon. Grey
            rows are the ones the next point can still change.
          </p>

          <h3>Speed</h3>
          <p>
            Speed has no damage rolls, so its rows are thresholds rather than readings. Each
            is one build of theirs — nothing in the stat, full investment, and a
            <code>+</code> for a boosting nature on either — with what it takes to outrun
            it and the Speed that comes to. Orange marks a tie. The numbers naming them are
            whichever the rules spend: <code>31</code> and <code>252</code> under Gen 9,
            where an untrained stat still has perfect IVs, and <code>0</code> and
            <code>32</code> under Champions, which has no IVs to be perfect.
          </p>

          <h3>Adding a move</h3>
          <p>
            Each Pokémon&rsquo;s <code>{'\u22ef'}</code> menu has a search that credits it
            with a move on top of the set it is reckoned to have. Only moves that Pokémon
            can learn are offered, and the move counts for that Pokémon alone. Its rows are
            grouped above the rest, under &ldquo;Added&rdquo;.
          </p>

          <h3>The turn around them</h3>
          <p>
            The row above the columns sets the format, the weather, the terrain, and what
            each side has up — Reflect, Light Screen, Tailwind, Helping Hand, and a critical
            hit. The screens belong to whoever is behind them and the rest to whoever is
            throwing, so each column reads the ones facing the move it is about. Doubles is
            where it starts, being what the league plays: a spread move is a quarter weaker
            with two Pokémon out, and a screen stops a third rather than a half.
          </p>

          <p className="ev-help-small">
            Stat stages and a burn are counted, and so is every ability and item in
            the menus. Intimidate is not applied for you — drop the Attack a stage
            and it is. Tera is not counted at all. Hit counts are the guaranteed
            ones — the lowest roll every time — with the odds of the faster result
            beside them.
          </p>
        </div>
      </div>
    </div>
  )
}

/** How much there is to spend, in whichever system is picked. */
type Limits = (typeof RULES)[Rules]

const WEATHERS = ['Sun', 'Rain', 'Sand', 'Snow'] as const
const TERRAINS = ['Electric', 'Grassy', 'Psychic', 'Misty'] as const
/** What one side can have up, and what to call it. */
const SIDE_FIELD: { key: keyof SideField; label: string; title?: string }[] = [
  { key: 'reflect', label: 'Reflect' },
  { key: 'lightScreen', label: 'Light Screen' },
  { key: 'auroraVeil', label: 'Aurora Veil', title: 'Both screens at once' },
  { key: 'tailwind', label: 'Tailwind' },
  { key: 'helpingHand', label: 'Helping Hand' },
  { key: 'friendGuard', label: 'Friend Guard', title: 'An ally taking a quarter off what this side is hit for. Doubles only.' },
  { key: 'charge', label: 'Charge', title: 'This side\u2019s next Electric move, doubled' },
  { key: 'crit', label: 'Crit' },
]

/** What the whole field can be under, belonging to neither side. */
const ROOMS: { key: 'magicRoom' | 'wonderRoom'; label: string; title: string }[] = [
  { key: 'magicRoom', label: 'Magic Room', title: 'No held item does anything' },
  { key: 'wonderRoom', label: 'Wonder Room', title: 'Defense and Special Defense trade places, for both Pok\u00e9mon' },
]

/** The stats a stage is worth setting, and what to call one in a menu. */
const BOOSTED: StatKey[] = ['atk', 'def', 'spa', 'spd']
const STAGES = [6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -5, -6]

/**
 * What a Pokémon can be suffering from.
 *
 * Only what changes a number here: a burn halves what it hits for
 * physically, Guts and the two Boost abilities want it sick, Marvel Scale
 * thickens its hide, and five moves double against somebody who is.
 * Badly poisoned is not offered, reading exactly as poisoned does —
 * everything that separates them happens between turns.
 */
const STATUSES: Status[] = ['Burn', 'Poison', 'Paralysis', 'Sleep', 'Freeze']

/**
 * The base power to print beside a move's name.
 *
 * A dash for the ten whose power is a question about the pairing: the data
 * holds a 0 for them, and printing that says the move does nothing when
 * Grass Knot into something heavy is a 120. The columns work the real
 * number out against each defender, which is where it belongs — a single
 * figure here would be right against one of them and wrong against five.
 */
const powerLabel = (move: Move) =>
  (VARIABLE_POWER.has(move.name) ? '\u2014' : String(move.basePower))

/**
 * Hardest first, which is the order every move search here is read in.
 *
 * The ten whose power is a question about the pairing have no number to
 * sort on — a Grass Knot is worth anything from 20 to 120 depending on
 * what is across from it — so they go with the hundreds rather than at
 * the bottom with the status moves, which is where a bare 0 would put
 * them.
 */
const SOMETHING = 100
const powerOf = (move: Move) =>
  (VARIABLE_POWER.has(move.name) ? SOMETHING : move.basePower)
const byPower = (a: Move, b: Move) =>
  powerOf(b) - powerOf(a) || a.name.localeCompare(b.name)

/**
 * The turn around the two of them, above the columns.
 *
 * Everything here was left out on the grounds that a spread is chosen
 * against the neutral case — true of the spread and false of the turn it
 * is chosen for. Half this format is played under a terrain somebody set
 * on purpose, and a Reflect takes a third off every physical row.
 *
 * Above the columns rather than in either Pokémon's menu, because none of
 * it belongs to a Pokémon: it is the weather, and it is the same weather
 * for all thirteen of them.
 */
function FieldBar({ field, onChange, doubles, onDoubles, rules, onRules }: {
  field: PlanField
  onChange: (next: PlanField) => void
  doubles: boolean
  onDoubles: (next: boolean) => void
  rules: Rules
  onRules: (next: Rules) => void
}) {
  const one = <T extends string>(now: T | undefined, pick: T) => (now === pick ? undefined : pick)
  const side = (which: 'mine' | 'theirs', key: keyof SideField) => ({
    on: Boolean(field[which]?.[key]),
    flip: () => onChange({
      ...field,
      [which]: { ...field[which], [key]: !field[which]?.[key] },
    }),
  })
  return (
    <div className="ev-field">
      {/* Three boxes down the page, a width each. The two sides first,
          because they are the half anyone came to change, and the third
          under them because it is the turn both Pokémon are standing in
          — a screen is up for whoever put it up and a burn is on whoever
          has it, where the weather is nobody's. */}
      {([['mine', 'Yours'], ['theirs', 'Theirs']] as const).map(([which, label]) => {
        const set = <K extends keyof SideField>(key: K, value: SideField[K]) =>
          onChange({ ...field, [which]: { ...field[which], [key]: value } })
        return (
          <span key={which} className={`ev-field-set is-${which}`}>
            <em>{label}</em>
            {SIDE_FIELD.map(({ key, label: name, title }) => {
              const { on, flip } = side(which, key)
              return (
                <button
                  key={key} type="button" className="ev-field-pill"
                  aria-pressed={on} onClick={flip} title={title}
                >
                  {name}
                </button>
              )
            })}
            {/* A menu rather than six more pills, which would be six on a
                line that already carries eight. */}
            <select
              className={`ev-field-menu${field[which]?.status ? ' is-on' : ''}`}
              value={field[which]?.status ?? ''}
              aria-label={`${label} status`}
              title={`What ${label.toLowerCase()} is suffering from`}
              onChange={(e) => set('status', (e.target.value || undefined) as Status | undefined)}
            >
              {/* Named for the menu rather than for the state, like the
                  item one beside it: resting, it says what it is for. */}
              <option value="">Status</option>
              {STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
            </select>
            {/* One stage menu per stat that changes a number here. Speed
                has its own tab and HP has no stage, so neither is here. */}
            {BOOSTED.map((stat) => {
              const at = field[which]?.boosts?.[stat] ?? 0
              return (
                <select
                  key={stat}
                  className={`ev-field-menu is-stage${at ? ' is-on' : ''}`}
                  value={at}
                  aria-label={`${label} ${STAT_LABELS[stat]} stage`}
                  title={`${STAT_LABELS[stat]} stages, the way a Swords Dance or an Intimidate leaves them`}
                  onChange={(e) => {
                    const next = { ...field[which]?.boosts, [stat]: Number(e.target.value) }
                    if (!Number(e.target.value)) delete next[stat]
                    set('boosts', Object.keys(next).length ? next : undefined)
                  }}
                >
                  {STAGES.map((n) => (
                    <option key={n} value={n}>
                      {STAT_LABELS[stat]}
                      {' '}
                      {n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : '\u00b10'}
                    </option>
                  ))}
                </select>
              )
            })}
          </span>
        )
      })}

      {/* Purple, being neither side's: the format is read into both of
          the boxes above it — a spread move is a quarter weaker with two
          Pokémon out and a screen a third rather than a half. The league
          plays doubles, so that is where it starts. */}
      <div className="ev-field-shared is-both">
        <em>Both</em>
        <span className="ev-field-set">
          <em>Rules</em>
          {(['champions', 'gen9'] as const).map((r) => (
            <button
              key={r} type="button" className="ev-field-pill"
              aria-pressed={rules === r}
              title={`${RULES[r].budget} ${RULES[r].unit}, ${RULES[r].max} to a stat`}
              onClick={() => onRules(r)}
            >
              {RULES[r].label}
            </button>
          ))}
        </span>
        <span className="ev-field-set">
          <em>Format</em>
          {([[true, 'Doubles'], [false, 'Singles']] as const).map(([on, label]) => (
            <button
              key={label} type="button" className="ev-field-pill"
              aria-pressed={doubles === on}
              onClick={() => onDoubles(on)}
            >
              {label}
            </button>
          ))}
        </span>
        <span className="ev-field-set">
          <em>Weather</em>
          {WEATHERS.map((w) => (
            <button
              key={w} type="button" className="ev-field-pill"
              aria-pressed={field.weather === w}
              onClick={() => onChange({ ...field, weather: one(field.weather, w) })}
            >
              {w}
            </button>
          ))}
        </span>
        <span className="ev-field-set">
          <em>Room</em>
          {ROOMS.map(({ key, label, title }) => (
            <button
              key={key} type="button" className="ev-field-pill"
              aria-pressed={Boolean(field[key])} title={title}
              onClick={() => onChange({ ...field, [key]: !field[key] })}
            >
              {label}
            </button>
          ))}
        </span>
        <span className="ev-field-set">
          <em>Terrain</em>
          {TERRAINS.map((t) => (
            <button
              key={t} type="button" className="ev-field-pill"
              aria-pressed={field.terrain === t}
              onClick={() => onChange({ ...field, terrain: one(field.terrain, t) })}
            >
              {t}
            </button>
          ))}
        </span>
      </div>
    </div>
  )
}

/**
 * Whether a media query holds, as a value that re-renders when it stops.
 *
 * For the one thing CSS cannot do here: the headings and the lists are
 * two grids so that the headings can stick while the lists run under
 * them, and two grids wrap independently. Six across they line up; three
 * across the second grid starts over, so the fourth column's heading
 * sits above the first column's list. Below that width they have to be
 * one grid, which is a different tree rather than different rules.
 */
function useWide(query: string) {
  const [wide, setWide] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const seen = () => setWide(mq.matches)
    seen()
    mq.addEventListener('change', seen)
    return () => mq.removeEventListener('change', seen)
  }, [query])
  return wide
}

/** What each sweep of the other side is, above the rows that make it up. */
const PASS_LABEL = ['Best move', '2nd best', '3rd best', '4th best']
const passName = (n: number) => (n < 0 ? 'Added' : PASS_LABEL[n] ?? `${n + 1}th best`)

/**
 * Whether a move answers what was typed: its name anywhere, or its type
 * from the start.
 *
 * Types from the start rather than anywhere in the word, because a type
 * is one word and half the eighteen contain each other's letters —
 * "at" is in Water and "ice" in nothing useful. Searching by type is how
 * anyone looks for coverage: not "which move is it called" but "what has
 * it got that is Fire".
 */
const matches = (m: Move, q: string) =>
  !q || m.name.toLowerCase().includes(q) || m.type.toLowerCase().startsWith(q)

/** Already truncated to a tenth by the solver; printed with it showing. */
const pct = (n: number) => n.toFixed(1)

/**
 * An attacking row: who, with what, for how much, and how often.
 *
 * No price column. The other four stats are lists of purchases and the two
 * numbers on their left are what each costs; these are readings of what the
 * chosen set already does, and there is no price to put there — pricing the
 * next breakpoint filled it with dashes, because for most pairings no amount
 * of Attack moves the hit count at all.
 *
 * Two lines: the Pokemon and what happens to it on the first, the move and
 * what it does on the second. The outcome is the answer and belongs beside
 * the name being asked about; the move and its roll range are the working
 * that produced it.
 */
function ShotRow({
  row, shot, lit, tied, target,
}: { row: Threshold; shot: Shot; lit: boolean; tied: boolean; target?: Pokemon }) {
  return (
    <li className={`ev-row ev-shot${lit ? ' is-lit' : ''}${tied ? ' is-tied' : ''}`}>
      {target && <Sprite pokemon={target} className="ev-face" width={26} height={22} />}
      <span className="ev-what">
        <span className="ev-line">
          <span className="ev-target">{row.targetName}</span>
          <em className="ev-odds">
            <ShotOutcome shot={shot} chance={row.chance ?? 0} />
          </em>
        </span>
        {/* What is making this number what it is, where anything is. */}
        {row.via?.length ? (
          <span className="ev-via" title={`Because of ${row.via.join(' and ')}`}>
            {row.via.join(' · ')}
          </span>
        ) : null}
        <span className="ev-line">
          <span className={`ev-detail ev-move${typeInk(row.moveType)}`}>{row.moveName}</span>
          <span className="ev-range" title="Worst roll to best, as a share of its HP">
            {pct(shot.low)}–{pct(shot.high)}%
          </span>
        </span>
      </span>
    </li>
  )
}

function ThresholdRow({
  row, lit, tied, target,
}: { row: Threshold; lit: boolean; tied: boolean; target?: Pokemon }) {
  const out = Boolean(row.unreachable)
  return (
    <li
      className={`ev-row${lit ? ' is-lit' : ''}${tied ? ' is-tied' : ''}`
        + `${out ? ' is-out' : ''}${row.expected ? ' is-expected' : ''}`}
    >
      {/* The price in both currencies: what it costs in EVs, and what the
          stat has to read for it. One of those is what you spend and the
          other is what you are aiming at, and neither implies the other
          without the arithmetic this tool exists to save. */}
      <span className="ev-cost" title={out ? 'Out of reach' : `${row.evs} EVs — the stat reads ${row.statAt}`}>
        <span className="ev-cost-evs">{out ? '—' : row.evs}</span>
        <span className="ev-cost-stat">{out ? '—' : row.statAt}</span>
      </span>
      {/* Which Pokémon this is about, read before the words. A column of
          twelve rows is a column of names otherwise. */}
      {target && <Sprite pokemon={target} className="ev-face" width={26} height={22} />}
      <span className="ev-what">
        <span className="ev-target">{row.targetName}</span>
        {/* What is making this number what it is, where anything is. A row
            reading 3HKO is a different row when a Life Orb is the reason. */}
        {row.via?.length ? (
          <span className="ev-via" title={`Because of ${row.via.join(' and ')}`}>
            {row.via.join(' · ')}
          </span>
        ) : null}
        {/* Which build of theirs this row is about, and only that. Their
            Speed was printed beside it, one below the number already on
            the left — which is the Speed you need, meaning theirs plus
            one. Two figures a step apart read as two facts. */}
        <span className="ev-detail" title={`They reach ${row.outspeed} Speed`}>
          {row.tier}{row.expected ? ' · expected' : ''}{tied ? ' · tied' : ''}
        </span>
      </span>
    </li>
  )
}

/**
 * A column's heading and its controls, which live apart from its list.
 *
 * Apart because they stick: the lists are long and the reason to read one is
 * to decide where to put an EV, which meant scrolling back to the top to
 * move the slider and then back down to see what it did.
 */
function StatHead({
  stat, bare, value, spread, limits, onEvs, onNature,
}: {
  stat: StatKey
  /** The stat before any training goes in, which is where a decision starts. */
  bare: number
  value: number
  spread: Spread
  limits: Limits
  onEvs: (n: number) => void
  onNature: (mult: number) => void
}) {
  const evs = spread.evs[stat]

  /*
   * One button rather than three.
   *
   * A nature raises one stat and lowers one, so at most two of the six can
   * be anything but neutral — which meant two of the three buttons under
   * most columns did nothing when pressed. A control that mostly cannot be
   * used has to be read before it is touched.
   *
   * So it shows where this stat stands and steps to the next thing it could
   * be. Neutral is always one of those, and the plus and the minus only
   * where no other stat is holding them. Where both are, there is nowhere
   * to step and the button says so rather than going quiet.
   */
  const cycle = NATURES.filter((n) => n.mult === 1
    || n.mult === spread.nature[stat]
    || !EV_STATS.some((k) => k !== stat && spread.nature[k] === n.mult))
  const now = NATURES.find((n) => n.mult === spread.nature[stat]) ?? NATURES[1]
  const next = cycle[(cycle.findIndex((n) => n.mult === now.mult) + 1) % cycle.length]

  return (
    <div className="ev-col ev-col-fixed">
      {/* What the stat reads right now, EVs and nature and all — the number
          the rows below are aiming at, so it moves with the slider. */}
      <header className="ev-col-head">
        <span className="ev-stat">{STAT_LABELS[stat]}</span>
        <strong className="ev-value" title={`${bare} before EVs`}>{value}</strong>
        {/* Beside the stat it bends rather than under the slider it does
            not: a nature is part of what the number above reads, where the
            slider is the other part. */}
        {takesNature(stat) && (
          <button
            type="button"
            className="ev-nature"
            title={cycle.length > 1
              ? `${now.title} — click for ${next.title.toLowerCase()}`
              : `${now.title} — the other two are spoken for`}
            aria-label={`${STAT_LABELS[stat]}: ${now.title}`}
            aria-pressed={now.mult !== 1}
            disabled={cycle.length < 2}
            onClick={() => onNature(next.mult)}
          >
            {/* The sign as its own item rather than a character in the word. A
              plus and a minus sit on the font's math axis, which is set
              against lowercase and reads low beside a capital N; as a flex
              item it centres on the line the word does. */}
            {now.mult !== 1 && <i aria-hidden="true">{now.mult > 1 ? '+' : '\u2212'}</i>}
            Nature
          </button>
        )}
      </header>

      {/* What is being spent, what spends it, and what bends it — one row,
          reading left to right in that order. The total is above; this line
          is only the controls. */}
      <div className="ev-spend">
        <span className="ev-evs" title={`${evs} ${limits.unit}`}>{evs}</span>
        <input
          type="range" min={0} max={limits.max} step={limits.step} value={evs}
          aria-label={`${STAT_LABELS[stat]} ${limits.unit}`}
          onChange={(e) => onEvs(Number(e.target.value))}
        />
      </div>

    </div>
  )
}

/** And the list itself, which is what scrolls under it. */
function StatRows({ stat, evs, rows, faces, note }: {
  stat: StatKey
  /** What the slider above says, for lighting the rows it has paid for. */
  evs: number
  rows: Threshold[]
  faces: Record<string, Pokemon>
  note?: string
}) {
  const reachable = rows.filter((r) => !r.unreachable)
  const beyond = rows.filter((r) => r.unreachable)
  /*
   * Whether the sweeps are worth ruling off. More than one of them, or any
   * move named by hand — a column with a single group of guessed moves has
   * nothing to separate, but one holding a move somebody asked about should
   * say which it is even if it is the only group there.
   */
  const passes = new Set(reachable.map((r) => r.pass ?? 0)).size
  const grouped = passes > 1 || reachable.some((r) => r.added)

  const defensive = stat === 'hp' || stat === 'def' || stat === 'spd'
  /*
   * A reading goes green at its ceiling, whichever way it is read.
   *
   * The guaranteed hit count is the fewest this column could ever make it —
   * landing a hit — or the most — taking one. Either way it is the one
   * place where there is nothing left to buy, which is the only thing
   * worth marking on a row that is a reading rather than a price: a
   * percentage that has crept up is not a breakpoint.
   *
   * Never green where nothing lands at all in the attacking columns. The
   * ceiling is technically reached — no Attack ever knocks out something
   * immune to the move — and "as good as it gets" over a row doing nothing
   * reads as a win. Taking a hit it is the opposite: they cannot touch you,
   * and that is the best the row will ever say.
   */
  const lit = (r: Threshold) => {
    // Speed is the one column still priced, and a price is paid or it is not.
    if (!r.shot) return evs >= r.evs
    if (r.shot.peak == null || r.shot.hits !== r.shot.peak) return false
    return defensive || Number.isFinite(r.shot.hits)
  }
  // A speed tie is its own outcome: not a win, because the turn order is a
  // coin flip, and not nothing, because it is four EVs short of one.
  const tied = (r: Threshold) =>
    !r.shot && r.tieAt != null && evs >= r.tieAt && evs < r.evs
  return (
    <div className="ev-col">
      {rows.length ? (
        <>
          <ul className="ev-rows">
            {reachable.map((r, i) => {
              const key = `${r.target}-${r.move ?? r.tier}-${i}`
              return (
                <Fragment key={key}>
                  {/* A line and a word where the sweep changes: everything
                      above is each Pokemon's best answer, everything below
                      its second. Only where there is more than one to tell
                      apart — a column with one row per Pokemon has nothing
                      to separate. */}
                  {grouped && r.pass != null && r.pass !== reachable[i - 1]?.pass && (
                    <li className="ev-pass" aria-hidden="true">{passName(r.pass)}</li>
                  )}
                  {r.shot
                    ? <ShotRow row={r} shot={r.shot} lit={lit(r)} tied={tied(r)} target={faces[r.target]} />
                    : <ThresholdRow row={r} lit={lit(r)} tied={tied(r)} target={faces[r.target]} />}
                </Fragment>
              )
            })}
          </ul>
          {/* Held apart, because these are not more of the list above. That
              list is what the stat can buy; this is what it cannot. */}
          {beyond.length > 0 && (
            <ul className="ev-rows ev-beyond">
              {beyond.map((r, i) => (
                <ThresholdRow key={`${r.target}-out-${i}`} row={r} lit={false} tied={false} target={faces[r.target]} />
              ))}
            </ul>
          )}
        </>
      ) : <p className="ev-none">{note ?? 'Nothing here to buy.'}</p>}
    </div>
  )
}

/** What a Pokémon has been given by hand, over whatever its set said. */
export interface Gear {
  item?: string
  ability?: string
  /** Only the ones dropped below 31; the rest are assumed perfect. */
  ivs?: Partial<Record<StatKey, number>>
  /**
   * Moves struck off the ones it is reckoned to have.
   *
   * The list a Pokémon gets is its set plus what the format plays that it
   * can learn, which is a guess and sometimes a wrong one. Taking one off
   * is the other half of naming one.
   */
  without?: string[]
}

/**
 * An item and an ability, chosen for one Pokémon.
 *
 * Abilities come from the Pokémon's own three; items from the seventy the
 * format's sets actually reference, which is the closest thing to a legality
 * list this data has and excludes everything the regulation does not allow
 * by simply never having seen it played.
 *
 * Both are calculated with rather than decorative — an Assault Vest is a
 * fifth of the Special Defense column, and Multiscale is half of every
 * defensive row at once.
 */
function GearPicker({
  pokemon, ability: usualAbilityName, gear, onChange, assume, onAssume, base,
  id, limits, out, onOut, face, learnset, moves, named, onNamed, carrying,
  inline, only, onMoves,
}: {
  /*
   * Laid open on the page rather than folded behind a button.
   *
   * The planner keeps it folded because it sits under a sprite in a row of
   * six and there is nowhere to put it. A damage calculator has a column
   * to itself, so the item and the ability are simply there — and the two
   * pills that summarise what is inside, and the spread panel the sliders
   * beside it already show, have nothing left to do.
   */
  inline?: boolean
  /** Laid open, which half of it. Both when neither is asked for. */
  only?: 'moves' | 'kit'
  /*
   * Set the four outright rather than add and subtract from a guess.
   *
   * The other side's moves are a guess with exceptions pinned to it — what
   * usage says, less what somebody has struck off, plus what they have
   * named. The Pokémon being built has no guess to amend: its four are
   * whatever they have been set to, so dropping one is a shorter list and
   * not an exception.
   */
  onMoves?: (ids: string[]) => void
  pokemon: Pokemon
  /** The ability it is reckoned to have when nobody has said otherwise. */
  ability: string
  gear: Gear | undefined
  onChange: (next: Gear) => void
  /**
   * Its movepool and what has been credited to it out of that, for the
   * opponents. A move named here is named for this Pokémon and no other:
   * "what if this one has Ice Beam" is the question, and answering it for
   * everything on the team that can learn Ice Beam answers a wider one.
   */
  learnset?: Record<string, unknown>
  moves?: MoveDex
  named?: string[]
  onNamed?: (next: string[]) => void
  /** What it is currently reckoned to have, which is what the columns read. */
  carrying?: Move[]
  /**
   * What this one is credited with, for an opponent. Absent for the Pokémon
   * the spread is being built for, whose numbers are the sliders below.
   */
  assume?: Assumptions
  onAssume?: (next: Assumptions) => void
  /**
   * What it is credited with before anyone touches it — how usage says it
   * is built, or the bare floor where usage has nothing. A pill means
   * departing from this, not departing from zero.
   */
  base?: Assumptions
  /**
   * Whether this one is left out of the columns. Opponents only: a spread
   * is chosen against the Pokémon you expect to be across from, and that is
   * rarely all six.
   */
  /** Its id, for the link to its page at the top of the panel. */
  id: string
  /** How much there is to spend and in what steps. */
  limits: Limits
  /** Out of the columns. */
  out?: boolean
  /**
   * The Pokémon's own picture, which is what opens the panel.
   *
   * It used to be a switch, and a picture that takes a Pokémon out of
   * the columns is a strange thing to click when what you wanted was to
   * see what it is holding. Clicking it opens everything about it
   * instead, and the one button underneath does the taking out.
   */
  face?: ReactNode
  /** And that button, where there is something to take out of. */
  onOut?: (next: boolean) => void
}) {
  /**
   * One panel, and it opens inside the Pokémon's own page.
   *
   * It was two for a while — the spread in one and the item, the ability
   * and the moves in the other — on the grounds that a single panel was
   * one you had to scroll past half of. But which half anything was in
   * was a thing to learn, and two buttons under a sprite in a row of six
   * is two buttons too many.
   *
   * And a panel that opened over the page was a second, smaller place to
   * read about a Pokémon, a click away from the real one. It is a tab on
   * the real one now — the tab it opens on, since a click on a Pokémon
   * here is a question about how it is built, and the dex entry is what
   * you go to afterwards. The panel is still rendered from here, through
   * the box the modal leaves for it, so everything in it stays part of
   * the page that owns it.
   */
  const asTab: ModalTab = { label: 'Loadout', id }
  const { open: openPage, close: closePage, openId, tab: openTab, slot } = usePokemonModal()
  const open = openId === id && openTab?.label === asTab.label
  const [find, setFind] = useState('')
  /*
   * Six number boxes, folded away.
   *
   * Almost every Pokémon has 31 in all six and always will, so the only
   * thing they are usually doing is standing between the ability and the
   * item. Open where one has already been dropped, because then they are
   * the reason the panel was opened.
   */
  const [ivsOpen, setIvsOpen] = useState(() => lowered(gear?.ivs).length > 0)
  const toggle = () => (open ? closePage() : openPage(id, asTab))
  /*
   * What has been said about this Pokemon, on the button itself: the spread
   * it is credited with first, then what it is holding. Closed, the button
   * is the only place any of it shows, and "Atk 252+" is the line most
   * worth seeing without opening anything. Defence and Special Defence move
   * together under one toggle, as do Attack and Special Attack, so the pill
   * names the first of each pair rather than spelling both out — two stats
   * and a number do not fit under a sprite, and the second never says
   * anything the first did not.
   */
  /*
   * The spread it is credited with, as one pill.
   *
   * Everything it is reckoned to be putting EVs into, not only what has
   * been changed: that is what a spread is quoted as — "252 Atk, 252+ Spe"
   * — and where it came from usage it is the most useful thing under a
   * sprite, because it is the thing the columns are reading and the thing
   * nobody would otherwise know. One pill, because it is one fact.
   */
  /*
   * Which stats it is putting EVs into, most first, and nothing else.
   *
   * Not the numbers. Under a sprite they were five or six digits of
   * precision nobody reads at that size, and what the pill is for is
   * knowing at a glance whether the Pokémon across from you is bulky or
   * fast — which is the order, not the figures. The panel has the figures.
   *
   * The plus stays: it is which stat the nature helps, which the order
   * cannot say. A minus is the other end of that plus and never chosen
   * for itself.
   */
  /*
   * Heaviest first, counting the nature as part of the weight.
   *
   * By EVs alone Ninetales reads HP SPE+ DEF: 252 in each of the first two
   * and the tie broken by the order the stats are listed in, which puts
   * the one the whole spread is built around in the middle. A boosting
   * nature is worth about half an investment — at level 50 it adds a
   * sixth of a good base stat where 252 EVs add about a third — so it
   * counts as that, and Speed comes first where it belongs.
   */
  const weigh = (k: StatKey) =>
    (assume ? assume.evs[k] + (assume.nature[k] > 1 ? limits.max / 2 : 0) : 0)
  const invested = assume
    ? EV_STATS.filter((k) => assume.evs[k] > 0)
      .sort((a, b) => weigh(b) - weigh(a) || EV_STATS.indexOf(a) - EV_STATS.indexOf(b))
      .map((k) => `${STAT_LABELS[k]}${assume.nature[k] > 1 ? '+' : ''}`)
    : []
  /*
   * And a pill saying so where there is nothing, which is not the same as
   * no pill: a Pokémon with no usage set is being read at bare IVs, and
   * that is a thing worth knowing rather than an absence to be inferred
   * from an empty space. Distinguished from one whose spread was cleared
   * by hand, which is a choice rather than a gap in what is known.
   */
  const preset = base && EV_STATS.some((k) => base.evs[k] > 0)
  const raised = !assume ? []
    : invested.length ? [invested.join(' ')]
      : [preset ? 'No EVs' : 'No preset EVs']
  /** Whether any of it departs from how usage says it is built. */
  const moved = Boolean(assume) && EV_STATS.some(
    (k) => assume?.evs[k] !== base?.evs[k] || assume?.nature[k] !== base?.nature[k],
  )
  // Only the dropped ones. Everything is 31 unless somebody said otherwise,
  // so a pill for each of six perfect IVs would be six pills saying nothing.
  const dropped = limits.ivs
    ? lowered(gear?.ivs).map(([stat, iv]) => `${STAT_LABELS[stat]} ${iv}`)
    : []
  /*
   * Moves are not among them. A spread, an ability and an item are one
   * fact each and fit under a sprite; a movepool is six or seven rows and
   * only makes sense as a list, which the menu already is. Three of these
   * fit before the rest become "2 more", and moves would spend all three.
   */
  /*
   * An ability only earns a pill where it changes a number on this page.
   *
   * All of a Pokemon's are offered, because choosing one of the other two
   * is how you say it is not running the one that matters — but saying
   * "Intimidate" under a sprite is saying a thing that alters nothing
   * here, in the one place where every word is about what altered
   * something. The panel still shows which is selected.
   */
  /*
   * The ability it is running, where that changes a number here — chosen
   * by hand or not.
   *
   * It used to read only what somebody had picked, so a Mega Aerodactyl
   * whose Tough Claws is a third of every contact move it throws said
   * nothing under its sprite, because nobody had picked it: it has no
   * choice to make. What matters is whether the ability moves the
   * figures, not who settled on it.
   */
  const running = gear?.ability || usualAbilityName
  const telling = running && MODELLED_ABILITIES.has(running) ? running : undefined
  const chosen = [
    ...raised, ...dropped.map((d) => `${d} IV`), telling, gear?.item,
  ].filter(Boolean) as string[]

  /*
   * Three pills is what fits under a sprite, and the third is a count once
   * there are more than three.
   *
   * Which two survive is not the order they are written in. An item and an
   * ability are things this Pokémon brought and the rest is how it was
   * built, and "Choice Band" changes a row by half where "Def 252" moves it
   * a few points — so those two are kept first and whatever is left fills
   * the remaining slot. They still print in the usual order once chosen:
   * which pills are shown is a different question from where they go.
   */
  const CHIPS = 3
  const priority = [
    telling, gear?.item, ...raised, ...dropped.map((d) => `${d} IV`),
  ].filter(Boolean) as string[]
  const keeping = new Set(chosen.length > CHIPS ? priority.slice(0, CHIPS - 1) : chosen)
  const shown = chosen.filter((c) => keeping.has(c))
  const hidden = chosen.filter((c) => !keeping.has(c))
  /*
   * The spread goes with the picture and the rest goes under the hide
   * button: it is what the Pokémon is, where an item and an ability are
   * things it has been given.
   */
  const spreadPill = face && shown.includes(raised[0]) ? raised[0] : undefined
  const tags = shown.filter((c) => c !== spreadPill)

  /*
   * A Mega has neither to give. The stone is in its item slot, and its
   * ability comes with the forme rather than being one of three — Showdown
   * files exactly one against every Mega and Primal. So there is nothing to
   * choose and no plus.
   */
  const mega = isMega(pokemon)

  /*
   * All three, or none.
   *
   * Only offering the ones this calculation reads was half right: it kept
   * out the Pokémon whose abilities change nothing here, but it also kept
   * out the way to say a Pokémon is not running the one that does. Persian-
   * Alola has Fur Coat, Technician and Rattled — two of those are nothing
   * to these numbers and the third doubles its Defense, so the useful
   * choice is between them, and choosing Technician is how you say it does
   * not have Fur Coat.
   *
   * So: if any of them lands, all of them are offered. If none does, there
   * is nothing to choose between and no picker.
   */
  const own = [...new Set(Object.values(pokemon.abilities))]
  const abilities = own.some((a) => MODELLED_ABILITIES.has(a)) ? own : []
  /*
   * The type boosters kept apart from the rest.
   *
   * Twenty-two of the twenty-nine are the same item — a fifth to one type —
   * and listed together they bury the seven that do something else. Each
   * says which type it lends to, since half of them are named after a
   * mineral rather than the type it belongs to.
   */
  /*
   * A plate for each of its own types, and no others.
   *
   * All twenty-two were on offer to everything, Ogerpon's masks included.
   * Following the Pokemon's types rather than its moves means a plate for a
   * coverage move is not offered — a Garchomp with Fire Blast cannot be
   * given a Flame Plate here — which is the trade for a list of two rather
   * than a list of six.
   */
  const { plain, boosters } = useMemo(() => {
    const own = new Set<string>(pokemon.types)
    const usable = GIVEABLE_ITEMS.filter((n) => itemMatters(n, pokemon))
    return {
      plain: usable.filter((n) => !typeBoosted(n)),
      boosters: usable.filter((n) => {
        const type = typeBoosted(n)
        return type != null && own.has(type)
      }),
    }
  }, [pokemon])

  /*
   * What it could be given, once somebody has said what they are looking
   * for. Its own damaging movepool minus what it already has, hardest
   * first — and nothing at all until a letter is typed, because the list
   * above is what it is carrying and a hundred rows of what it is not
   * would bury that.
   *
   * Hardest and not most-played. What the format brings is the right
   * order for a guess at what a Pokémon is carrying, and this is not
   * that guess: somebody typing a name into this box has a move in mind
   * and wants to know what it does, and the usage order put the popular
   * 60 above the 120 nobody runs.
   */
  const has = new Set((carrying ?? []).map((m) => toId(m.name)))
  const addable = useMemo(() => {
    const q = find.trim().toLowerCase()
    if (!open || !onNamed || !learnset || !moves || !q) return []
    return Object.keys(learnset)
      .filter((id) => !has.has(id))
      .map((id) => moves[id])
      .filter((m): m is Move => Boolean(m) && canReadPower(m) && matches(m, q))
      .sort(byPower)
      .slice(0, 30)
    // `has` is rebuilt every render from `carrying`, which is the dependency
    // that actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, onNamed, learnset, moves, carrying, find])

  /*
   * Taking one off is not always the same act. A move named by hand is
   * unnamed; one it was reckoned to have is struck off the reckoning, and
   * finding it again in the search puts it back rather than naming it
   * twice.
   */
  const dropMove = (id: string) => {
    if (onMoves) { onMoves((named ?? []).filter((x) => x !== id)); return }
    if (named?.includes(id)) onNamed?.(named.filter((x) => x !== id))
    else onChange({ ...gear, without: [...(gear?.without ?? []), id] })
  }
  const addMove = (move: Move) => {
    const id = toId(move.name)
    if (onMoves) {
      if (!(named ?? []).includes(id)) onMoves([...(named ?? []), id])
      setFind('')
      return
    }
    if (gear?.without?.includes(id)) {
      onChange({ ...gear, without: gear.without.filter((x) => x !== id) })
    } else {
      onNamed?.([...(named ?? []), id])
    }
    setFind('')
  }

  /*
   * Whether anything has been said about it at all.
   *
   * Wider than the pills under the sprite, which is what this used to
   * read: a move named or struck off shows nowhere out there and is still
   * something a reset would undo, and so is being hidden.
   */
  /*
   * What each panel has to undo, counted separately.
   *
   * One reset for both did more than the panel it was standing in was
   * about: clearing an item from a page of EV bars, or a spread from a
   * page of moves. Each undoes its own now.
   */
  const spreadSaid = moved || dropped.length > 0
  const kitSaid = Boolean(gear?.ability) || Boolean(gear?.item)
    || (named ?? []).length > 0
    || (gear?.without ?? []).length > 0

  // Nothing to choose at all: no lists, and no spread to credit it with.
  /*
   * Fixed rather than absent.
   *
   * A Mega's ability comes with the forme and its item slot holds the
   * stone, and plenty of other Pokemon have exactly one ability to have.
   * Those were left out of the panel altogether, which reads as the panel
   * not knowing — where the truth is that there is nothing to decide. They
   * are shown and not clickable; the dashed box is what says so, and a
   * line of explanation under every one of them was saying it twice.
   */
  const setAbility = mega || own.length === 1 ? own[0] : undefined
  const nothing = !setAbility && !mega && own.length < 2
    && !abilities.length && !plain.length && !boosters.length
  if (nothing && !assume && !onNamed) return null

  return (
    <span className={`ev-gear${inline ? ' is-inline' : ''}`}>
      {!inline && face && (
        <button
          type="button"
          /* `is-off` greys the picture, which is how a Pokémon that is
             not in the columns has always looked. It no longer says
             what the click does — the button below says that — but it
             is still what says the Pokémon is out. */
          className={`ev-open ev-gear-face${out ? ' is-off' : ''}`}
          aria-expanded={open}
          title={`What ${pokemon.name} is bringing`}
          onClick={toggle}
        >
          {face}
          {/* The spread inside the same button as the picture, not beside
              it: they are one thing to click and one thing to point at —
              what this Pokémon is reckoned to be — so they light up
              together and open the same panel. */}
          {spreadPill && <span className="ev-gear-chip is-spread">{spreadPill}</span>}
        </button>
      )}
      {/* Whether to read it at all, directly under the picture it is
          about — above the tags rather than below them, so it is in the
          same place under every Pokémon however much or little has been
          said about this one. */}
      {!inline && onOut && (
        <button
          type="button"
          className={`ev-gear-out${out ? ' is-out' : ''}`}
          aria-pressed={out}
          title={out
            ? `${pokemon.name} is not in the columns \u2014 click to put it back`
            : `Take ${pokemon.name} out of the columns`}
          onClick={() => onOut(!out)}
        >
          {out ? 'Hidden' : 'Hide'}
        </button>
      )}
      {/* What has been said, and the way to say more — two buttons rather
          than one, so the plus can keep its own shape instead of stretching
          to whatever is written above it. Either opens the same panel.
          Laid open there is nothing to summarise: it is all on the page. */}
      {!inline && tags.map((what) => (
        <button
          key={what}
          type="button"
          className="ev-gear-chip"
          aria-expanded={open}
          title={what}
          onClick={toggle}
        >
          {what}
        </button>
      ))}
      {!inline && hidden.length > 0 && (
        <button
          type="button"
          className="ev-gear-chip is-more"
          aria-expanded={open}
          title={hidden.join(' \u00b7 ')}
          onClick={toggle}
        >
          {hidden.length} more
        </button>
      )}
      {/* Everything about it, behind its own picture. Only where there is
          no picture to click is there a button saying so. */}
      {!inline && !face && (
        <button
          type="button"
          className={`ev-gear-open${chosen.length ? ' has-gear' : ''}`}
          aria-expanded={open}
          title={`What ${pokemon.name} is bringing`}
          onClick={toggle}
        >
          Edit loadout
        </button>
      )}

      {(inline || (open && slot)) && portalled(!inline && slot ? slot : null,
        <>
          <div className={`ev-gear-pop${inline ? ' is-inline' : ''}`}>
            {/* Two halves, side by side where there is room for two.
                What it is built like and what it is holding on one side,
                what it throws on the other: the one is a page of sliders
                and menus and the other is a list, and stacked they made
                a column you scrolled through to reach the half you
                opened it for. `display: contents` where there is not the
                width, so the two sides lay out as though neither box
                were here. */}
            <div className="ev-gear-half is-kit">
            {/* What it is built like, per Pokémon rather than one setting for
                the whole side: they are not all built the same way, and a
                spread chosen against "everything at 252" is chosen against a
                team nobody brought. */}
            {!inline && open && assume && onAssume && (
              <div className="ev-gear-assumes">
                {EV_STATS.map((stat) => (
                  <AssumeStat
                    key={stat}
                    stat={stat}
                    spread={assume}
                    limits={limits}
                    // Held to 508, the same as the spread being built on
                    // the other side. A slider that stops is a clearer way
                    // of saying there is nothing left than a total that
                    // goes red after the fact.
                    onEvs={(n) => {
                      const elsewhere = spent(assume) - assume.evs[stat]
                      const room = Math.max(0, Math.min(n, limits.budget - elsewhere))
                      onAssume({ ...assume, evs: { ...assume.evs, [stat]: room } })
                    }}
                    onNature={(mult) => {
                      const step = { ...assume, nature: { ...assume.nature, [stat]: mult } }
                      if (natureIsLegal(step)) onAssume(step)
                    }}
                  />
                ))}
              </div>
            )}
            {/* Dropped IVs, under Gen 9 only — Champions has none, so there
                is nothing to fold away. Two of the six are dropped on
                purpose and often: zero Attack takes a third off Foul Play
                and confusion, zero Speed is how anything gets under a
                Trick Room. The other four are here because leaving them
                out would mean explaining why. */}
            {!inline && open && (
            <div className="ev-gear-ivs">
              <div className="ev-gear-line">
              {limits.ivs && (
              <button
                type="button"
                className="ev-gear-fold"
                aria-expanded={ivsOpen}
                onClick={() => setIvsOpen((v) => !v)}
              >
                {/* What it says depends on whether there is anything to
                    report: the ones that are not 31, or an invitation,
                    since all-31 is the state nobody needs telling about. */}
                <em>{dropped.length ? dropped.join(' · ') : 'Change IVs'}</em>
                <i aria-hidden="true">{ivsOpen ? '\u25b4' : '\u25be'}</i>
              </button>
              )}
              {/* What the six bars above come to, beside the IVs rather
                  than under them: two lines of small print about the same
                  spread, so one line. */}
              {assume && (
                <p className={`ev-assume-total${spent(assume) === limits.budget ? ' is-full' : ''}`}>
                  {spent(assume)} / {limits.budget} {limits.unit}
                </p>
              )}
              </div>
              {limits.ivs && ivsOpen && (
              <div className="ev-iv-grid">
                {EV_STATS.map((stat) => (
                  <label key={stat} className="ev-iv">
                    <span>{STAT_LABELS[stat]}</span>
                    <input
                      type="number" min={0} max={IV_MAX} step={1}
                      value={gear?.ivs?.[stat] ?? IV_MAX}
                      aria-label={`${STAT_LABELS[stat]} IVs`}
                      onChange={(e) => {
                        const n = Math.max(0, Math.min(IV_MAX, Math.round(Number(e.target.value) || 0)))
                        const ivs = { ...gear?.ivs }
                        // Thirty-one is the absence of a choice, not a choice
                        // of 31: stored, it would print a pill saying so.
                        if (n >= IV_MAX) delete ivs[stat]
                        else ivs[stat] = n
                        onChange({ ...gear, ivs: Object.keys(ivs).length ? ivs : undefined })
                      }}
                    />
                  </label>
                ))}
              </div>
              )}
            </div>
            )}
            {only !== 'moves' && (inline || open) && setAbility && (
              <div className="ev-gear-fixed">
                <span>Ability</span>
                <b>{MODELLED_ABILITIES.has(setAbility) ? setAbility : 'No effect here'}</b>
              </div>
            )}
            {/* Several to choose between and no reason to: none of them
                changes a number here, so which it is running is not a
                question this tab can answer or needs answered. The names
                are not worth the line either — this row exists to say
                whether the ability is in the numbers, and the answer is
                no, which is what it says. */}
            {only !== 'moves' && (inline || open) && !setAbility && !abilities.length && own.length > 1 && (
              <div className="ev-gear-fixed">
                <span>Ability</span>
                <b>No effect here</b>
              </div>
            )}
            {only !== 'moves' && (inline || open) && !setAbility && abilities.length > 0 && (
              <label>
                <span>Ability</span>
                {/* No blank option: it already has an ability, and "its
                    set's" was a way of naming it without saying which. */}
                <select
                  value={gear?.ability || usualAbilityName}
                  onChange={(e) => onChange({ ...gear, ability: e.target.value })}
                >
                  {abilities.map((a) => (
                  <option key={a} value={a}>
                    {a}{MODELLED_ABILITIES.has(a) ? '' : ' — no effect here'}
                  </option>
                ))}
                </select>
              </label>
            )}
            {only !== 'moves' && (inline || open) && mega && (
              <div className="ev-gear-fixed">
                <span>Item</span>
                <b>Mega Stone</b>
              </div>
            )}
            {only !== 'moves' && (inline || open) && !mega && (
            <label>
              <span>Item</span>
              <select
                value={gear?.item ?? ''}
                onChange={(e) => onChange({ ...gear, item: e.target.value })}
              >
                <option value="">none</option>
                {plain.map((n) => (
                  <option key={n} value={n}>{n} — {itemEffect(n)}</option>
                ))}
                {boosters.length > 0 && (
                  <optgroup label="Type boosters">
                    {boosters.map((n) => (
                      <option key={n} value={n}>{n} — {itemEffect(n)}</option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            )}
            </div>
            <div className="ev-gear-half is-moves">
            {/* Anything it might be carrying that its set does not say.
                Its own movepool and nothing else: a move it cannot learn
                is not a thing it might bring. */}
            {only !== 'kit' && (inline || open) && (onNamed || onMoves) && moves && (
              <div className="ev-gear-moves">
                <span>Moves in the columns</span>
                {carrying && carrying.length > 0 ? (
                  <ol className="ev-set-slots">
                    {carrying.map((move) => (
                      <li key={move.name}>
                        <button
                          type="button"
                          className={`ev-set-slot${named?.includes(toId(move.name)) ? ' is-named' : ''}`}
                          title={`Take ${move.name} off this Pokémon`}
                          onClick={() => dropMove(toId(move.name))}
                        >
                          {/* The name and what it hits for. Its category and
                              its type decide which column it lands in and
                              how hard, and both are read off the column it
                              landed in, so both belong on the row. The type
                              rides in the name's colour, which costs no
                              room at all; the category needs its badge. */}
                          <span className={`ev-set-name${typeInk(move.type)}`}>{move.name}</span>
                          <MoveCategory category={move.category} />
                          <em>{powerLabel(move)}</em>
                          <span className="ev-extra-drop" aria-hidden="true">{'×'}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="ev-set-none">
                    {out
                      ? 'Hidden, so none of its moves are being read.'
                      : 'Nothing, so it threatens with nothing.'}
                  </p>
                )}
                <input
                  type="search" value={find} placeholder="＋ Add a move by name or type…"
                  aria-label={`Add a move ${pokemon.name} might carry`}
                  onChange={(e) => setFind(e.target.value)}
                />
                {find.trim() && (
                  <ul className="ev-set-list">
                    {addable.map((m) => (
                      <li key={m.name}>
                        <button type="button" onClick={() => addMove(m)}>
                          <span className={`ev-set-name${typeInk(m.type)}`}>{m.name}</span>
                          <MoveCategory category={m.category} />
                          <em>{powerLabel(m)}</em>
                        </button>
                      </li>
                    ))}
                    {addable.length === 0 && <li className="ev-set-none">Nothing matches.</li>}
                  </ul>
                )}
              </div>
            )}
            </div>
            {/* One undo for the whole panel, across the foot of both
                halves. There were two — one per half — from when the
                panel was two panels, which left the reader working out
                which of them a thing they had changed belonged to.
                Shown only where there is something to undo: a reset
                with nothing to reset is a button that does nothing and
                looks like it does. */}
            {(inline || (open && (spreadSaid || kitSaid))) && (
              <button
                type="button"
                className="ev-gear-reset"
                /*
                 * Laid open in a column it is always there, and greyed
                 * where there is nothing to undo: the two columns are
                 * lined up row for row, and a button that comes and goes
                 * takes everything under it up and down half an inch.
                 * Folded into a panel there is nothing to line up with,
                 * so it stays out of the way until there is something
                 * for it to do.
                 */
                disabled={!spreadSaid && !kitSaid}
                title={spreadSaid || kitSaid
                  ? `Everything about ${pokemon.name} back to how it starts`
                  : `Nothing has been changed about ${pokemon.name}`}
                onClick={() => {
                  // How usage says it is built, perfect IVs, nothing
                  // given to it by hand and no move named or struck off.
                  onAssume?.(base ?? emptySpread())
                  onChange({})
                  onNamed?.([])
                }}
              >
                Reset loadout
              </button>
            )}
          </div>
        </>)}
    </span>
  )
}

/**
 * The panel where the modal left room for it, or where it stands.
 *
 * Laid open in a damage calculator's column it is part of the column;
 * folded away in the planner it belongs to a Pokémon's page, which is
 * somewhere else in the document entirely.
 */
const portalled = (into: HTMLElement | null, what: ReactNode) =>
  (into ? createPortal(what, into) : what)

interface Props {
  teamOne: Team
  teamTwo: Team
  chart: TypeChart
  moves: MoveDex
  learnsets: LearnsetDex | null
  sets: SetDex | null
  /** The damaging moves the format plays, for the Pokémon with no usage set. */
  played: string[]
  /** For finding a Pokémon's other in-battle shapes, which are not on a team. */
  dex: LeagueDex
  /** Owned by the card, so one picker in the bar serves this and the tiers. */
  level: number
  /** Which shape to read it in. The switch for it is in the bar above. */
  mode: CalcMode
}

export type CalcMode = 'evs' | 'damage'

/**
 * Which shape the panel was last read in, kept between visits.
 *
 * Somebody who thinks in damage rolls thinks in them every time, and
 * having to say so again on every visit is the kind of thing that stops
 * a switch being used at all. Read by the bar that owns the switch.
 */
const MODE_KEY = 'ev-calc:mode'
export const readCalcMode = (): CalcMode => {
  try {
    return localStorage.getItem(MODE_KEY) === 'damage' ? 'damage' : 'evs'
  } catch {
    return 'evs'
  }
}

/** `2HKO`, or `possible OHKO` where the best roll gets there and the worst does not. */
function koOf(hits: number, soonest: number, chance: number): string {
  if (!Number.isFinite(hits)) return 'never knocks it out'
  const named = (n: number) => (n === 1 ? 'OHKO' : `${n}HKO`)
  if (soonest < hits && chance > 0) {
    return `${Math.round(chance * 100)}% to ${named(soonest)}, else ${named(hits)}`
  }
  return `guaranteed ${named(hits)}`
}

/** The four slots a Pokémon has, however few of them are filled. */
const SLOTS = 4

/**
 * Its movepool, minus what it is already carrying, nearest match first.
 *
 * The same search both sides over — which is the point, since the two
 * columns are meant to be the same control twice.
 */
function searchMoves(
  learnset: Record<string, unknown> | undefined,
  moves: MoveDex | undefined,
  have: Set<string>,
  query: string,
): Move[] {
  const q = query.trim().toLowerCase()
  if (!learnset || !moves || !q) return []
  return Object.keys(learnset)
    .filter((id) => !have.has(id))
    .map((id) => moves[id])
    .filter((m): m is Move => Boolean(m) && canReadPower(m) && matches(m, q))
    .sort(byPower)
    .slice(0, 12)
}

/**
 * Enough of one of the other side's to draw it and look up its gear.
 *
 * The planner reads all six off the team and the calculator reads the
 * one it is pointed at off the opponent list, which carry the same
 * Pokémon under different types.
 */
export interface Facing { id: string; pokemon: Pokemon }

/** One of the four: the move, and what it does where it does anything. */
export interface Slot { move: Move; roll?: Exchange }

/**
 * One side's four moves and what they do.
 *
 * The same block both sides over, and the only place moves are changed:
 * the cross is on the row it takes off and the search is under the four
 * it adds to, rather than a separate list above a separate list saying
 * the same names twice.
 *
 * Four rows' worth of height whether or not there are four, so the two
 * columns stay level with each other and nothing below them moves when a
 * move is taken off.
 */
function MoveSide({
  slots, title, mine, learnset, moves, onDrop, onAdd, note,
}: {
  slots: Slot[]
  title: string
  mine: boolean
  learnset?: Record<string, unknown>
  moves?: MoveDex
  onDrop: (id: string) => void
  onAdd: (move: Move) => void
  note?: string
}) {
  const [find, setFind] = useState('')
  const have = new Set(slots.map((s) => toId(s.move.name)))
  const hits = searchMoves(learnset, moves, have, find)
  const full = slots.length >= SLOTS
  const blanks = Math.max(0, SLOTS - slots.length)

  return (
    <section className={`dc-half ${mine ? 'dc-out' : 'dc-in'}`}>
      <h4>{title}</h4>
      <ul className="dc-list">
        {slots.map((slot) => (
          <li key={slot.move.name} className={`dc-row${mine ? ' is-mine' : ' is-theirs'}`}>
            <span className="dc-what">
              <span className="dc-line">
                {/* The type it is thrown as, not the one the move list
                    prints: in Electric Terrain a Terrain Pulse is an
                    Electric move, and a chip still saying Normal reads
                    as the terrain having done nothing. */}
                <TypeChip type={slot.roll?.type ?? slot.move.type} />
                <span className="dc-move">{slot.move.name}</span>
              </span>
              <span className="dc-line">
                {slot.roll ? (
                  <>
                    <span className="dc-span">
                      {slot.roll.low.toFixed(1)} – {slot.roll.high.toFixed(1)}%
                    </span>
                    <span className="dc-ko">
                      {koOf(slot.roll.hits, slot.roll.soonest, slot.roll.chance)}
                    </span>
                    {slot.roll.via.length > 0 && (
                      <span className="dc-via" title={`Because of ${slot.roll.via.join(' and ')}`}>
                        {slot.roll.via.join(' · ')}
                      </span>
                    )}
                  </>
                ) : <span className="dc-ko">no damage to read</span>}
              </span>
            </span>
            <button
              type="button"
              className="dc-drop"
              title={`Take ${slot.move.name} off`}
              aria-label={`Take ${slot.move.name} off`}
              onClick={() => onDrop(toId(slot.move.name))}
            >
              {'\u00d7'}
            </button>
          </li>
        ))}
        {Array.from({ length: blanks }, (_, i) => (
          <li key={`blank-${i}`} className="dc-row is-empty" aria-hidden="true" />
        ))}
      </ul>
      <input
        type="search"
        className="dc-find"
        value={find}
        disabled={full}
        placeholder={full ? 'Four is all it can carry' : '\uff0b Add a move by name or type\u2026'}
        aria-label="Add a move"
        onChange={(e) => setFind(e.target.value)}
      />
      {hits.length > 0 && (
        <ul className="ev-set-list dc-finds">
          {hits.map((m) => (
            <li key={m.name}>
              <button
                type="button"
                onClick={() => { onAdd(m); setFind('') }}
              >
                <span className={`ev-set-name${typeInk(m.type)}`}>{m.name}</span>
                <MoveCategory category={m.category} />
                <em>{powerLabel(m)}</em>
              </button>
            </li>
          ))}
        </ul>
      )}
      {find.trim() && hits.length === 0 && <p className="ev-set-none">Nothing matches.</p>}
      {note && <p className="ev-note dc-note">{note}</p>}
    </section>
  )
}

export function EvCalcBody({
  teamOne, teamTwo, chart, moves, learnsets, sets, played, dex, level, mode,
}: Props) {
  const [chosen, setChosen] = useStored<string | null>('ev-calc:chosen', null)
  /*
   * Everything about one Pokémon is kept under its id, not thrown away
   * when another is picked.
   *
   * A coach works down a team — what does Garchomp want, what does the
   * Incineroar behind it want — and comes back to the first one. Losing
   * its spread on the way is losing the work. It also means the two sides
   * are one set of facts: a Garchomp credited with an item and a spread
   * while it was the opponent is still carrying them when the Pokémon
   * being built for is on the other team and Garchomp is the one being
   * built. There is one Garchomp.
   */
  const [spreads, setSpreads] = useStored<Record<string, Spread>>('ev-calc:spreads', {})
  /**
   * Opponents switched off.
   *
   * A spread is chosen against the Pokémon you expect to be across from, and
   * that is rarely all six — a column showing what it takes to survive
   * something you are never bringing this into is a row between you and the
   * ones that matter.
   */
  const [off, setOff] = useStored<Set<string>>('ev-calc:off', () => new Set(), listOf<string>())
  /** What each of the other side is credited with, one answer per Pokémon. */
  const [assume, setAssume] = useStored<Record<string, Assumptions>>('ev-calc:assume', {})
  // How it is usually built, until somebody says otherwise. A Pokémon over
  // there is far likelier to be built the way it is usually built than to
  // have nothing anywhere, which is where these used to start.
  const credit = (id: string) => assume[id] ?? assumeFrom(sets?.[id], rules)
  /** Moves named by hand, credited to every opponent that can learn one. */
  const [extra, setExtra] = useStored<Record<string, string[]>>('ev-calc:named', {})
  const names = (id: string, next: string[]) =>
    setExtra((prev) => ({ ...prev, [id]: next }))
  /** Which shape to read it in, for the ones that have more than one. */
  const [shapes, setShapes] = useStored<Record<string, string>>('ev-calc:formes', {})
  /**
   * The four it is throwing, where somebody has said.
   *
   * Null is not "no moves" but "nobody has said" — the set it is usually
   * seen with stands in until then, so the Attack and Special Attack
   * columns are populated before the overlay has ever been opened, and
   * opening it and closing it again changes nothing.
   */
  const [mysets, setMysets] = useStored<Record<string, string[]>>('ev-calc:sets', {})
  const [movesOpen, setMovesOpen] = useState(false)
  const [moveQuery, setMoveQuery] = useState('')
  /** Items and abilities given out by hand, on either side. */
  const [gear, setGear] = useStored<Record<string, Gear>>('ev-calc:gear', {})
  /** The turn around all of them, which belongs to none of them. */
  const [field, setField] = useStored<PlanField>('ev-calc:field', {})
  /** The league plays doubles; singles is a question someone might ask. */
  const [doubles, setDoubles] = useStored('ev-calc:doubles', true)
  /*
   * Champions spends SP and Gen 9 spends EVs — 66 points with 32 to a
   * stat against 508 with 252, and one at a time rather than four. Both
   * come to the same place maxed at level 50, so the difference is what
   * a partial investment costs and how finely it can be cut.
   */
  const [rules, setRules] = useStored<Rules>('ev-calc:rules', 'champions')
  const limits = RULES[rules]
  /** Which Pokémon everything above is about, once one has been picked. */
  const mine = chosen ?? ''
  const shape = shapes[mine] ?? null
  const myset = mysets[mine] ?? null
  const spread = useMemo(() => spreads[mine] ?? emptySpread(), [spreads, mine])
  const setSpread = (next: Spread | ((s: Spread) => Spread)) => setSpreads((prev) => ({
    ...prev,
    [mine]: typeof next === 'function' ? next(prev[mine] ?? emptySpread()) : next,
  }))
  const setShape = (id: string) => setShapes((prev) => ({ ...prev, [mine]: id }))
  const setMyset = (ids: string[] | null) => setMysets((prev) => {
    if (ids == null) {
      const rest = { ...prev }
      delete rest[mine]
      return rest
    }
    return { ...prev, [mine]: ids }
  })
  const give = (id: string, next: Gear) => setGear((prev) => ({ ...prev, [id]: next }))

  /**
   * The ability to read a Pokémon with when nobody has chosen one:
   * whatever its most-used set runs, and failing that the first it is
   * listed with, which is the one it is usually seen with. Shared with
   * the picker, so what is shown selected is what the columns are
   * calculated from.
   */
  const usualAbility = (id: string, mon: Pokemon) =>
    sets?.[id]?.spreads?.[0]?.ability ?? Object.values(mon.abilities)[0] ?? ''

  const sides: { key: 'one' | 'two'; team: Team }[] = [
    { key: 'one', team: teamOne }, { key: 'two', team: teamTwo },
  ]
  const formes = useMemo(() => (chosen ? battleFormes(chosen, dex) : []), [chosen, dex])

  /**
   * The chosen Pokémon and the side facing it, wearing whichever shape is
   * selected. Memoised because the plan hangs off it: rebuilt every render,
   * every calculation below would be too.
   */
  const picked = useMemo((): { entry: TeamEntry; foes: TeamEntry[]; own: string } | null => {
    if (!chosen) return null
    for (const team of [teamOne, teamTwo]) {
      const entry = team.members.find((m) => m.id === chosen)
      if (!entry) continue
      const other = team === teamOne ? teamTwo : teamOne
      return {
        entry: shape && dex[shape] ? { id: shape, pokemon: dex[shape] } : entry,
        foes: other.members,
        own: entry.id,
      }
    }
    return null
  }, [chosen, shape, dex, teamOne, teamTwo])

  /** The four it would be seen with, standing in until somebody says otherwise. */
  const usual: Move[] = useMemo(() => (picked
    ? usualMoves(
      picked.entry.pokemon, sets?.[picked.entry.id],
      learnsets?.[picked.entry.id], moves, played,
    )
    : []), [picked, sets, learnsets, moves, played])

  /**
   * My own four. Exactly four, and exactly the ones named: the Attack and
   * Special Attack columns are the case for spending EVs on a move, and a
   * case built on a move this Pokémon is not carrying is not a case.
   */
  const myMoves: Move[] = useMemo(() => (myset
    ? myset.map((id) => moves[id]).filter((m): m is Move => Boolean(m))
    : usual), [myset, usual, moves])
  const setIds = useMemo(() => myMoves.map((m) => toId(m.name)), [myMoves])

  /**
   * What it could be throwing instead, popular first.
   *
   * Its whole damaging movepool, ordered by how often the format clicks each
   * one, so the four or five worth considering are at the top and the long
   * tail of universal TMs is below them rather than mixed in alphabetically.
   */
  /*
   * What it could be given instead, minus what it already has.
   *
   * The four it is carrying are listed above the search in their own
   * slots; repeating them underneath is offering a choice already made,
   * and the row that would take one off is the slot, not this.
   */
  const movePool = useMemo(() => {
    if (!picked || !movesOpen) return []
    const q = moveQuery.trim().toLowerCase()
    const has = new Set(setIds)
    return Object.keys(learnsets?.[picked.entry.id] ?? {})
      .filter((id) => !has.has(id))
      .map((id) => moves[id])
      .filter((m): m is Move => Boolean(m) && canReadPower(m) && matches(m, q))
      .sort(byPower)
      .slice(0, 60)
  }, [picked, movesOpen, moveQuery, learnsets, moves, setIds])

  const opponents = useMemo(
    () => (picked
      ? opponentsFrom(
        picked.foes.filter((m) => !off.has(m.id)),
        sets, moves, learnsets, played, level, assume, extra, gear, rules,
      // Struck off here rather than inside the solver: what a Pokémon is
      // reckoned to have is the solver's business, and what somebody has
      // said it is not carrying is this panel's.
      ).map((o) => {
        const without = gear[o.id]?.without
        return without?.length
          ? { ...o, moves: o.moves.filter((m) => !without.includes(toId(m.name))) }
          : o
      })
      : []),
    [picked, off, sets, moves, learnsets, played, level, assume, extra, gear, rules],
  )

  /** Everything on either side, for the picker. */
  const choices: DropItem[] = sides.flatMap(({ key, team }) => team.members.map((m) => ({
    id: m.id,
    label: m.pokemon.name,
    // The coach's name heads the section rather than trailing every row in
    // it: it is the same six times over, and six times is a list of coaches.
    group: team.name || (key === 'one' ? 'Team 1' : 'Team 2'),
    icon: <Sprite pokemon={m.pokemon} width={28} height={24} />,
  })))

  // Nothing to clear: everything the panel holds is filed under the
  // Pokémon it is about, so picking another simply reads a different file.
  const choose = setChosen

  /*
   * Back to whatever this Pokémon is usually seen with.
   *
   * Not called when the shape changes any more. A Mega learns what its
   * base learns and a stance learns what the other stance does, so the
   * four chosen for one are the four for the other — and losing them on
   * the way to asking "what if it Megas" is losing the question.
   */
  const forgetSet = () => {
    setMyset(null)
    setMovesOpen(false)
    setMoveQuery('')
  }

  /**
   * Everything said, on both sides, unsaid.
   *
   * The one thing that cannot be undone a Pokémon at a time: the panels
   * reset their own, and there are thirteen of them.
   */
  const anything = Object.keys(spreads).length > 0
    || Object.keys(mysets).length > 0
    || Object.keys(shapes).length > 0
    || Object.keys(gear).length > 0
    || Object.keys(assume).length > 0
    || Object.keys(extra).length > 0
    || off.size > 0
    || Object.keys(field).length > 0
    || !doubles
    || rules !== 'champions'
  const startOver = () => {
    setSpreads({})
    setMysets({})
    setShapes({})
    setGear({})
    setAssume({})
    setExtra({})
    setOff(new Set())
    setField({})
    setDoubles(true)
    setRules('champions')
  }

  const dropFromSet = (id: string) => setMyset(setIds.filter((x) => x !== id))
  const addToSet = (move: Move) => {
    const id = toId(move.name)
    if (setIds.includes(id) || setIds.length >= SET_SIZE) return
    setMyset([...setIds, id])
    setMoveQuery('')
  }

  const plan = useMemo(() => {
    if (!picked) return null
    const worn = gear[picked.entry.id]
    return planFor({
      pokemon: picked.entry.pokemon,
      moves: myMoves,
      ivs: worn?.ivs,
      // No item until one is given. A set's item is a guess about a build,
      // and unlike its moves and its spread it is worth a third of the
      // damage on its own — too much to apply without being asked.
      item: worn?.item || undefined,
      // Whatever it is reckoned to have, matching what the picker shows.
      ability: worn?.ability
        || sets?.[picked.entry.id]?.spreads?.[0]?.ability
        || Object.values(picked.entry.pokemon.abilities)[0],
      spread,
      opponents,
      chart,
      level,
      // Doubles takes a quarter off a spread move and a third rather than
      // a half off what a screen stops.
      doubles,
      field,
      rules,
    })
  }, [picked, myMoves, opponents, spread, chart, level, sets, gear, field, doubles, rules])

  /** Any of this one's own dropped below 31, which every stat above reads. */
  const myIvs = picked ? gear[picked.entry.id]?.ivs : undefined

  /** The same natures, none of the EVs — what each column counts up from. */
  const bareSpread = useMemo(
    () => ({ evs: emptySpread().evs, nature: spread.nature }),
    [spread.nature],
  )

  const faces = useMemo(
    () => Object.fromEntries(opponents.map((o) => [o.id, o.pokemon])),
    [opponents],
  )

  /*
   * Six across, the headings stick above the lists as their own grid.
   * Narrower, two grids wrap independently and the fourth column's
   * heading lands over the first column's list, so each heading goes
   * into the cell with the list it belongs to.
   */
  /*
   * Which question the panel is answering.
   *
   * The planner is the one this page was built for — where does an EV go
   * — and a damage calculator is the one everybody already knows how to
   * read. They are the same two sides and the same field, so the toggle
   * moves nothing but the shape of the answer.
   */
  useEffect(() => {
    try { localStorage.setItem(MODE_KEY, mode) } catch { /* private browsing */ }
  }, [mode])
  /**
   * The one it is being read against, which damage mode shows one of.
   *
   * The planner answers against the whole of the other side at once,
   * because a spread is chosen against all of them. A damage calculator
   * answers one pairing, because that is the question it is for — so the
   * right-hand column is a Pokémon rather than a team, with the other
   * five a click away under it.
   */
  const [facing, setFacing] = useStored<string | null>('ev-calc:facing', null)

  const trade = useMemo(() => {
    if (!picked || mode !== 'damage') return null
    const worn = gear[picked.entry.id]
    return tradeFor({
      pokemon: picked.entry.pokemon,
      moves: myMoves,
      ivs: worn?.ivs,
      item: worn?.item || undefined,
      ability: worn?.ability
        || sets?.[picked.entry.id]?.spreads?.[0]?.ability
        || Object.values(picked.entry.pokemon.abilities)[0],
      spread,
      opponents,
      chart,
      level,
      doubles,
      field,
      rules,
    })
  }, [picked, mode, myMoves, opponents, spread, chart, level, sets, gear, field, doubles, rules])

  const against = useMemo(() => {
    const live = opponents.filter((o) => !off.has(o.id))
    return live.find((o) => o.id === facing) ?? live[0] ?? null
  }, [opponents, off, facing])

  const wide = useWide('(min-width: 1101px)')
  const head = (stat: StatKey) => ({
    stat,
    bare: picked ? statOfSpread(picked.entry.pokemon, level, bareSpread, stat, myIvs, rules) : 0,
    value: picked ? statOfSpread(picked.entry.pokemon, level, spread, stat, myIvs, rules) : 0,
    spread,
    limits,
    onEvs: (n: number) => setEvs(stat, n),
    onNature: (m: number) => setNature(stat, m),
  })

  const used = spent(spread)
  const left = limits.budget - used
  const guessed = opponents.filter((o) => o.guessed)

  // Capped at what is left rather than allowed to go over and be corrected
  // afterwards: an illegal spread is not a step on the way to a legal one,
  // and a slider that stops is a clearer way to say so than a warning is.
  const setEvs = (stat: StatKey, n: number) =>
    setSpread((s) => {
      const elsewhere = spent(s) - s.evs[stat]
      const room = Math.max(0, Math.min(n, limits.max, limits.budget - elsewhere))
      return { ...s, evs: { ...s.evs, [stat]: room } }
    })
  const setNature = (stat: StatKey, mult: number) =>
    setSpread((s) => {
      const next = { ...s, nature: { ...s.nature, [stat]: mult } }
      return natureIsLegal(next) ? next : s
    })

  if (!teamOne.members.length) return null

  /** What a side has spent, drawn above the sliders that spend it. */
  const spBar = (used: number) => (
    <span className={`ev-budget dc-budget${limits.budget - used === 0 ? ' is-full' : ''}`}>
      <span className="ev-budget-bar">
        <span style={{ width: `${(used / limits.budget) * 100}%` }} />
      </span>
      <span className="ev-budget-read">
        {used}<i>/{limits.budget}</i>
      </span>
    </span>
  )

  /*
   * The page in pieces, so the two shapes can arrange the same ones.
   *
   * There is one of every control, not one per mode: the picker that
   * chooses a Pokémon in the planner is the picker that chooses it in the
   * calculator, and a Choice Band given in one is held in the other.
   *
   * Damage mode wraps each side in a column of its own so the two stack
   * independently. Laid out as a single grid they shared their row
   * heights, and whichever side had more moves left a hole down the other.
   */
  /*
   * The four it is throwing, and the way to change them.
   *
   * In damage mode it goes at the head of its own move list rather than
   * under the picker: changing which moves these are is a thing you do
   * to the list you are reading, not somewhere else on the page.
   */
  const myMoveEditor = mode === 'damage' ? (picked && (
    <GearPicker
      pokemon={picked.entry.pokemon}
      id={picked.entry.id}
      inline
      only="moves"
      limits={limits}
      ability={usualAbility(picked.entry.id, picked.entry.pokemon)}
      gear={gear[picked.entry.id]} onChange={(g) => give(picked.entry.id, g)}
      learnset={learnsets?.[picked.entry.id]}
      moves={moves}
      named={setIds}
      onMoves={(ids) => setMysets((prev) => ({ ...prev, [picked.entry.id]: ids }))}
      carrying={myMoves}
    />
  )) : (
    <>
            {picked && (
              <div className="ev-set">
                <button
                  type="button"
                  className="ev-set-open"
                  aria-expanded={movesOpen}
                  onClick={() => setMovesOpen((v) => !v)}
                >
                  Choose move set
                  <em>{myMoves.length}/{SET_SIZE}</em>
                </button>

                {movesOpen && (
                  <>
                    <button
                      type="button" className="ev-gear-away" aria-label="Close"
                      onClick={() => setMovesOpen(false)}
                    />
                    <div className="ev-set-pop">
                      <p className="ev-set-head">
                        <span>{picked.entry.pokemon.name}</span>
                        {myset && (
                          <button type="button" className="link-btn" onClick={forgetSet}>
                            Usual set
                          </button>
                        )}
                      </p>

                      {/* Its page, the same line the other two panels
                          carry. This one is where the four moves are
                          chosen, which is where someone is most likely to
                          want to look the Pokémon up. */}
                      <PokemonLink
                        id={picked.entry.id}
                        className="ev-gear-open-page"
                        title={`Open ${picked.entry.pokemon.name}`}
                      >
                        View {picked.entry.pokemon.name}
                      </PokemonLink>

                      {/* The slots as they stand, each its own way out of
                          itself. Empty ones are drawn rather than left out, so
                          the number still to choose is a thing you can see. */}
                      <ol className="ev-set-slots">
                        {Array.from({ length: SET_SIZE }, (_, i) => {
                          const move = myMoves[i]
                          return (
                            <li key={i}>
                              {move ? (
                                <button
                                  type="button"
                                  className="ev-set-slot"
                                  title={`Drop ${move.name}`}
                                  onClick={() => dropFromSet(toId(move.name))}
                                >
                                  {/* Name, category, power — the row the
                                      loadout menu uses, because it is the
                                      same list of the same things. */}
                                  <span className={`ev-set-name${typeInk(move.type)}`}>
                                    {move.name}
                                  </span>
                                  <MoveCategory category={move.category} />
                                  <em>{powerLabel(move)}</em>
                                  <span className="ev-extra-drop" aria-hidden="true">{'×'}</span>
                                </button>
                              ) : (
                                <span className="ev-set-slot is-empty">Empty</span>
                              )}
                            </li>
                          )
                        })}
                      </ol>

                      <input
                        type="search" value={moveQuery} placeholder="Search by name or type…"
                        aria-label={`Search ${picked.entry.pokemon.name}'s moves`}
                        onChange={(e) => setMoveQuery(e.target.value)}
                      />

                      {/* Damaging only. These four fill the Attack and Special
                          Attack columns, and a status move puts nothing in
                          either — offering one would be offering a slot that
                          changes no number on the page. */}
                      <ul className="ev-set-list">
                        {movePool.map((m) => (
                          <li key={m.name}>
                            <button
                              type="button"
                              disabled={setIds.length >= SET_SIZE}
                              onClick={() => addToSet(m)}
                            >
                              <span className={`ev-set-name${typeInk(m.type)}`}>{m.name}</span>
                              <MoveCategory category={m.category} />
                              <em>{powerLabel(m)}</em>
                            </button>
                          </li>
                        ))}
                        {movePool.length === 0 && (
                          <li className="ev-set-none">Nothing matches.</li>
                        )}
                      </ul>
                    </div>
                  </>
                )}
              </div>
            )}
    </>
  )

  const mySide = (
          <div className="ev-side">
            <DropPicker
              className="ev-picker"
              items={choices}
              value={chosen ?? ''}
              onPick={(item) => choose(item.id)}
              ariaLabel="Pokémon to build a spread for"
              placeholder="Pick a Pokémon"
            />

            {/* And which of its shapes to read it in, where it has more than one.
                Aegislash is 60 Defense in one stance and 150 in the other. */}
            {formes.length > 1 && (
              <span className="ev-assume-seg ev-formes">
                {formes.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className="ev-seg"
                    aria-pressed={(shape ?? picked?.own) === f.id}
                    title={f.pokemon.name}
                    onClick={() => setShape(f.id)}
                  >
                    {f.pokemon.forme ?? 'Base'}
                  </button>
                ))}
              </span>
            )}

            {/* Its four, which the Attack and Special Attack columns are the
                case for. Behind a button rather than always open: it is
                answered once per Pokemon and right most of the time, and the
                columns are what the tab is for. */}
              {mode !== 'damage' && myMoveEditor}

            {/* What is left to spend, drawn rather than counted out. Five
                hundred and eight is a number you have to subtract from; a
                bar is a thing you can see the end of. */}
            {picked && mode !== 'damage' && (
              <span className={`ev-budget${left === 0 ? ' is-full' : ''}`}>
                <span className="ev-budget-bar">
                  <span style={{ width: `${(used / limits.budget) * 100}%` }} />
                </span>
                <span className="ev-budget-read">
                  {used}<i>/{limits.budget}</i>
                </span>
              </span>
            )}

            {/* Under the bar it undoes most of. The panels reset their own
                Pokémon; this is the one thing that cannot be undone one at
                a time, because there are thirteen. */}
            {anything && mode !== 'damage' && (
              <button type="button" className="ev-start-over" onClick={startOver}>
                Reset everything
              </button>
            )}
          </div>
  )
  /*
   * Its page, which is what a picture this size is asked for.
   *
   * Not a switch, unlike the six opposite: it cannot be taken out of a
   * matchup it is the subject of. For a while it did nothing at all,
   * on the grounds that its page was already a line in every panel —
   * but a sprite that opens the Pokémon is what a sprite does
   * everywhere else here, and this is the largest one on the tab.
   */
  const myFace = picked && (
    <PokemonLink
      id={picked.entry.id}
      className="ev-open"
      title={`Open ${picked.entry.pokemon.name}`}
    >
      <Sprite
        pokemon={picked.entry.pokemon}
        width={mode === 'damage' ? FACE_W : SPRITE_W}
        height={mode === 'damage' ? FACE_H : SPRITE_H}
      />
    </PokemonLink>
  )
  const myGear = picked && (
    <GearPicker
      pokemon={picked.entry.pokemon}
      id={picked.entry.id}
      limits={limits}
      inline={mode === 'damage'}
      face={mode === 'damage' ? undefined : (
        <Sprite pokemon={picked.entry.pokemon} width={SPRITE_W} height={SPRITE_H} />
      )}
      ability={usualAbility(picked.entry.id, picked.entry.pokemon)}
      gear={gear[picked.entry.id]} onChange={(g) => give(picked.entry.id, g)}
    />
  )
  const myCard = picked && (
    <span className="ev-mine">{mode === 'damage' && myFace}{myGear}</span>
  )
  /** Out of the columns, or back into them. */
  const hide = (id: string, next: boolean) => setOff((prev) => {
    const now = new Set(prev)
    if (next) now.add(id)
    else now.delete(id)
    return now
  })

  /** And the one being read against, the same size and the same click. */
  const theirFace = against && (
    <PokemonLink
      id={against.id}
      className="ev-open"
      title={`Open ${against.pokemon.name}`}
    >
      <Sprite pokemon={against.pokemon} width={FACE_W} height={FACE_H} />
    </PokemonLink>
  )

  const foeGear = (m: Facing) => (
    <GearPicker
      pokemon={m.pokemon}
      inline={mode === 'damage'}
      only={mode === 'damage' ? 'kit' : undefined}
      /* In the planner its own picture opens everything there is to say
         about it, and the one button underneath takes it out of the
         columns. The picture used to be that switch, which is a strange
         thing to click when what you wanted was to see what it holds. */
      face={mode === 'damage' ? undefined : (
        <Sprite pokemon={m.pokemon} width={SPRITE_W} height={SPRITE_H} />
      )}
      onOut={mode === 'damage' ? undefined : (next: boolean) => hide(m.id, next)}
      ability={usualAbility(m.id, m.pokemon)}
      base={assumeFrom(sets?.[m.id], rules)}
      limits={limits}
      gear={gear[m.id]} onChange={(g) => give(m.id, g)}
      assume={credit(m.id)}
      onAssume={(next) => setAssume((prev) => ({ ...prev, [m.id]: next }))}
      learnset={learnsets?.[m.id]}
      moves={moves}
      named={extra[m.id]}
      onNamed={(next) => names(m.id, next)}
      carrying={opponents.find((o) => o.id === m.id)?.moves}
      id={m.id}
      out={off.has(m.id)}
    />
  )

  /*
   * The whole team, two rows of however many that takes.
   *
   * Two rows and no more: the height of this is the height of the same
   * row on the other side, and a roster of ten over four rows would
   * push one column's loadout half a screen below the other's.
   */
  const theirSwitch = picked && picked.foes.length > 1 && (
    <div
      className="dc-switch"
      role="group"
      aria-label="Read against"
      /* Two rows, however many there are: told the column count rather
         than left to wrap, which gave a fourth row the moment a roster
         ran past six and pushed everything under it down the page. */
      style={{ '--cols': Math.ceil(picked.foes.length / 2) } as CSSProperties}
    >
      {picked.foes.map((m) => (
        <button
          key={m.id}
          type="button"
          className={`ev-open${against?.id === m.id ? ' is-facing' : ''}${
            off.has(m.id) ? ' is-off' : ''}`}
          aria-pressed={against?.id === m.id}
          title={`Read against ${m.pokemon.name}`}
          onClick={() => {
            setFacing(m.id)
            setOff((prev) => {
              const now = new Set(prev)
              now.delete(m.id)
              return now
            })
          }}
        >
          <Sprite pokemon={m.pokemon} width={SPRITE_W} height={SPRITE_H} />
        </button>
      ))}
    </div>
  )

  const theirColumn = (
    <>
        {picked && (
          <div className="ev-mons">
            {/* One at a time in damage mode, the rest a click away: a
                calculator answers a pairing, and six cards down a column
                is a team sheet rather than an answer. Which one is being
                read sits beside the six, the way the picker and its
                Pokémon sit together on the other side. */}
            {mode === 'damage' ? against && (
              <>
                <div className="dc-pick">
                  {theirSwitch}
                  {theirFace}
                </div>
                {foeGear(against)}
              </>
            ) : picked.foes.length > 0 && (
              <div className="ev-foes">
                {picked.foes.map((m) => (
                  <span key={m.id} className="ev-foe-slot">{foeGear(m)}</span>
                ))}
              </div>
            )}

            {/* Its spread under it, the same six rows the left column has.
                The two columns are mirrors: a reader who has learnt one
                has learnt the other. */}
            {mode === 'damage' && against && (
              <>
                {spBar(spent(credit(against.id)))}
                <div className="dc-stats dc-theirstats">
                {EV_STATS.map((stat) => {
                  const now = credit(against.id)
                  return (
                    <AssumeStat
                      key={stat}
                      stat={stat}
                      spread={now}
                      value={statOfSpread(
                        against.pokemon, level, now, stat, gear[against.id]?.ivs, rules,
                      )}
                      limits={limits}
                      onEvs={(n) => {
                        const elsewhere = spent(now) - now.evs[stat]
                        const room = Math.max(0, Math.min(n, limits.budget - elsewhere))
                        setAssume((prev) => ({
                          ...prev,
                          [against.id]: { ...now, evs: { ...now.evs, [stat]: room } },
                        }))
                      }}
                      onNature={(mult) => {
                        const step = { ...now, nature: { ...now.nature, [stat]: mult } }
                        if (natureIsLegal(step)) {
                          setAssume((prev) => ({ ...prev, [against.id]: step }))
                        }
                      }}
                    />
                  )
                })}
                </div>
              </>
            )}
          </div>
        )}
    </>
  )
  const modifiers = (
    <>
      {picked && (
        <FieldBar
          field={field} onChange={setField}
          doubles={doubles} onDoubles={setDoubles}
          rules={rules} onRules={setRules}
        />
      )}
    </>
  )
  const myStats = (
    <>
      {picked && (wide || mode === 'damage') && (
        <div className="ev-cols ev-heads">
          {EV_STATS.map((stat) => (
            <StatHead key={stat} {...head(stat)} />
          ))}
        </div>
      )}
    </>
  )
  const nothingPicked = !picked && (
    <p className="ev-hint">Pick a Pokémon to see what its EVs would buy against the other side.</p>
  )

  /**
   * The other side's four, and the way to change them.
   *
   * Its credited moves are a guess with exceptions pinned to it — what
   * usage says, less what has been struck off, plus what has been named.
   * Setting four outright has to overrule that guess in both directions
   * at once: the four are named, and everything else it was credited with
   * is struck off.
   */
  const theirSlots: Slot[] = against
    ? [...against.moves]
      .map((move) => ({
        move,
        roll: (trade?.in ?? []).find(
          (r) => r.foe.id === against.id && r.move.name === move.name,
        ),
      }))
      .sort((a2, b2) => (b2.roll?.high ?? 0) - (a2.roll?.high ?? 0))
      .slice(0, SLOTS)
    : []
  const theirIds = theirSlots.map((slot) => toId(slot.move.name))
  const setTheirMoves = (ids: string[]) => {
    if (!against) return
    const struck = new Set([
      ...(gear[against.id]?.without ?? []),
      ...against.moves.map((m) => toId(m.name)),
    ])
    for (const id of ids) struck.delete(id)
    names(against.id, ids)
    give(against.id, { ...gear[against.id], without: [...struck] })
  }

  /** Mine, which are simply whatever they have been set to. */
  const mySlots: Slot[] = myMoves.slice(0, SLOTS).map((move) => ({
    move,
    roll: (trade?.out ?? []).find(
      (r) => (!against || r.foe.id === against.id) && r.move.name === move.name,
    ),
  }))

  const myRolls = picked && (
    <MoveSide
      mine
      title={`${picked.entry.pokemon.name} moves`}
      slots={mySlots}
      learnset={learnsets?.[picked.entry.id]}
      moves={moves}
      onDrop={(id) => setMysets((prev) => ({
        ...prev, [picked.entry.id]: setIds.filter((x) => x !== id),
      }))}
      onAdd={(m) => setMysets((prev) => ({
        ...prev, [picked.entry.id]: [...setIds, toId(m.name)].slice(0, SLOTS),
      }))}
    />
  )
  const theirRolls = picked && against && (
    <MoveSide
      mine={false}
      title={`${against.pokemon.name} moves`}
      slots={theirSlots}
      learnset={learnsets?.[against.id]}
      moves={moves}
      onDrop={(id) => setTheirMoves(theirIds.filter((x) => x !== id))}
      onAdd={(m) => setTheirMoves([...theirIds, toId(m.name)].slice(0, SLOTS))}
    />
  )

  const answer = (
    <>
      {nothingPicked}
      {picked && (
        <>
          <div className="ev-cols">
            {EV_STATS.map((stat) => (
              <div key={stat} className="ev-col-cell">
                {!wide && <StatHead {...head(stat)} />}
                <StatRows
                  stat={stat}
                  evs={spread.evs[stat]}
                  rows={plan?.[stat] ?? []}
                  faces={faces}
                  note={(stat === 'atk' || stat === 'spa') && !myMoves.some(
                    (m) => m.category === (stat === 'atk' ? 'Physical' : 'Special'),
                  ) ? `No ${stat === 'atk' ? 'physical' : 'special'} moves on this set.` : undefined}
                />
              </div>
            ))}
          </div>

          <p className="ev-note">
            Hits are guaranteed ones: the worst roll every time, with the odds beside them.
            The two attacking columns read from the four moves chosen under the picker,
            taking whichever of them does most to each Pokémon.
            Each Pokémon over there threatens with its most-used set plus the moves the
            format plays that it can learn
            {guessed.length > 0 && (
              <> — {guessed.map((o) => o.pokemon.name).join(', ')} {guessed.length === 1 ? 'has' : 'have'} no
                set on record, so that second list is all there is for {guessed.length === 1 ? 'it' : 'them'}</>
            )}
            . Tera is not counted, and Intimidate is not applied for you — drop the
            Attack a stage and it is. Stat stages, a burn, the weather, the terrain
            and what each side has up are all above the columns.

          </p>
        </>
      )}
    </>
  )

  /*
   * Two mirrored columns with the turn between them, which is the shape a
   * damage calculator is drawn in: each side's moves above the Pokémon
   * throwing them, and its spread underneath.
   */
  if (mode === 'damage') {
    return (
      <div className="ev-calc is-damage">
        <div className="dc-col is-mine">
          {nothingPicked}
          {myRolls}
          {/* The picker and the Pokémon it names, on one line: they are
              one answer, and a picture under a menu reads as a second
              thing rather than as what the menu just said. */}
          <div className="dc-pick">
            {mySide}
            {myFace}
          </div>
          {myGear}
          {picked && spBar(spent(spread))}
          {myStats}
        </div>
        <div className="dc-col is-mods">{modifiers}</div>
        <div className="dc-col is-theirs">
          {theirRolls}
          {theirColumn}
        </div>
      </div>
    )
  }

  return (
    <div className="ev-calc">
      {/* Everything you can change, above everything you read, and stuck
          there: the reason to read a column is to decide where an EV goes,
          and the slider was a scroll away from the list that argued for it. */}
      <div className="ev-top">
        {/* The controls down the left, and the Pokemon they are about
            beside them. */}
        <div className="ev-bar">
          <div className="ev-ours">
            {mySide}
            {myCard}
          </div>
          {theirColumn}
        </div>
        {modifiers}
        {myStats}
      </div>
      {answer}
    </div>
  )
}
