import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { loadPokemon, toId } from '../../data/load'
import type { PokemonDex } from '../../data/types'
import {
  byId, byTier, currentSeason, isMega, loadLeague, megaBaseId, megaParts, mergeDex,
  reloadSeason, subscribeLeague,
  tierClass,
  finishingOrder, medalCount, rankByRecord, totalsFromMatches,
  type GameLine, type League, type LeaguePokemon, type Match, type MatchStat,
  type Medals, type MoveTally, type PokemonTotals, type Postseason,
} from '../../data/league'
import { isSpectator, myPlayerId, subscribeIdentity } from '../../data/identity'
import { BST_ORDER, STAT_LABELS } from '../../lib/stats'
import { TypeChip } from '../../components/TypeChip'
import type { LeagueTab } from './tabs'
import { useAdvanced } from '../dex/advanced'
import { MatchDetails } from './MatchDetails'
import { luckLabel, oddsLabel, pointsLabel } from '../../lib/luck'
import {
  accuracyOf, addTallies, byUse, perUse, scoreFor, scoreNote, useMoveDex,
} from './moveStats'
import { useElementHeight } from '../../lib/useElementHeight'
import './league.css'
import { PokemonLink } from '../../components/PokemonLink'
import { LoadingBall } from '../../components/LoadingBall'
import { PassphraseModal } from '../../components/PassphraseModal'
import { ManagePlayers } from './ManagePlayers'
import { TeamNames } from './TeamNames'
import { errorText, removeWeek, scheduleMatch, unlock, unscheduleMatch } from '../../data/supabase'
import { DropPicker } from '../../components/DropPicker'
import { DraftTeams } from './DraftTeams'
import { History } from './History'
import { Sprite } from '../../components/Sprite'
import { ruleFor } from '../../lib/awards'

export function LeagueView({ tab }: { tab: LeagueTab }) {
  const [league, setLeague] = useState<League | null>(null)
  const [rawDex, setRawDex] = useState<PokemonDex | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([loadLeague(), loadPokemon()]).then(
      ([l, d]) => { setLeague(l); setRawDex(d) },
      (err: Error) => setError(err.message),
    )
    // A sheet refresh republishes the league; pick it up without a reload.
    return subscribeLeague(setLeague)
  }, [])

  /** Sheet values win over the Showdown dataset everywhere they overlap. */
  const dex = useMemo(
    () => (rawDex ? mergeDex(rawDex, league) : null),
    [rawDex, league],
  )

  if (error) {
    return (
      <p className="error">
        Could not load the league sheet: {error}. Run <code>npm run import:league -- &lt;file-or-url&gt;</code> first.
      </p>
    )
  }
  if (!league || !dex) return <LoadingBall label="Loading league…" />

  return (
    <div className="league">
      {tab === 'standings' && <Standings league={league} dex={dex} />}
      {tab === 'matches' && <Matches league={league} dex={dex} />}
      {tab === 'board' && <Board league={league} dex={dex} />}
      {tab === 'my-team' && <DraftTeams league={league} dex={dex} />}
      {tab === 'history' && <History league={league} />}
      {tab === 'stats' && <Stats league={league} dex={dex} />}
      {tab === 'rules' && <Rules league={league} />}
    </div>
  )
}

/**
 * The rounds a bracket was played in, worked out from who played whom.
 *
 * Nothing in the archive says "semi-final"; it is a list of fixtures in order.
 * But a coach cannot be in two matches of the same round, so each match goes
 * in the first round where neither of its players is already — which sorts
 * four quarter-finals into one column and the two semi-finals into the next.
 */
function roundsOf(matches: Postseason['matches']): Postseason['matches'][] {
  const rounds: Postseason['matches'][] = []
  for (const m of matches) {
    let i = 0
    const playing = (r: Postseason['matches']) =>
      r.some((x) => x.a === m.a || x.b === m.a || x.a === m.b || x.b === m.b)
    while (rounds[i] && playing(rounds[i])) i++
    ;(rounds[i] ??= []).push(m)
  }
  /**
   * Each round put in the order of the matches that produced it, so a bout can
   * be drawn level with the two it came from.
   *
   * Whoever is in a semi-final came out of a quarter-final, so the semi-final
   * belongs beside that quarter-final and not wherever the archive happened to
   * list it. Ordering by the earlier of its two feeders is enough: the two
   * quarter-finals that feed one semi-final are adjacent once every semi-final
   * is sorted this way.
   */
  for (let r = 1; r < rounds.length; r++) {
    const before = rounds[r - 1]
    const cameFrom = (m: Postseason['matches'][number]) => {
      const at = before.findIndex((x) =>
        x.a === m.a || x.b === m.a || x.a === m.b || x.b === m.b)
      return at < 0 ? Number.MAX_SAFE_INTEGER : at
    }
    rounds[r].sort((x, y) => cameFrom(x) - cameFrom(y))
  }
  return rounds
}

/**
 * Whether losing put you out.
 *
 * Seasons 3 and 4 were straight knock-outs. Season 2 was two groups of three
 * and then a final, where Hunter lost to Sean and played again anyway — so
 * calling its columns quarter- and semi-finals would be wrong, and it gets one
 * "Group stage" column instead of three rounds of a bracket it never was.
 */
function isKnockout(rounds: Postseason['matches'][]): boolean {
  const out = new Set<string>()
  for (const round of rounds) {
    for (const m of round) if ((m.a && out.has(m.a)) || (m.b && out.has(m.b))) return false
    for (const m of round) {
      if (!m.winner) continue
      const loser = m.winner === m.a ? m.b : m.a
      if (loser) out.add(loser)
    }
  }
  return true
}

/** Named from the end, because that is the round every bracket has. */
const KNOCKOUT_ROUNDS = ['Final', 'Semi-finals', 'Quarter-finals', 'Round of 16']

/**
 * The three who finished on it, and what they drafted to get there.
 *
 * Laid out second, first, third the way a podium is, and stacked back into
 * 1-2-3 on a narrow screen, where side by side stops meaning anything. The
 * roster is sprites and no names: it is the shape of a team at a glance, and
 * twelve names in a card would be a list rather than a team.
 */
function Podium({ league, dex, finish }: {
  league: League
  dex: Record<string, LeaguePokemon>
  finish: Map<string, number>
}) {
  const people = byId(league.players)
  /**
   * Only once a season is over.
   *
   * A finishing order exists for any season — an unfinished one just orders
   * by the record so far — and putting three coaches on a podium in week three
   * of Season 5 would be calling a result nobody has played for. The archived
   * seasons each carry a `postseason`, written when their record was frozen,
   * and that is the thing that says a season has an answer. All Time has none
   * either: it is a medal table, not a season with a winner.
   */
  if (!league.postseason) return null
  const top = [1, 2, 3].map((place) => {
    const id = [...finish].find(([, rank]) => rank === place)?.[0]
    return id ? { place, id } : null
  }).filter(Boolean) as { place: number; id: string }[]
  if (!top.length) return null

  return (
    <ol className="podium">
      {top.map(({ place, id }) => {
        const medal = MEDALS[place]
        const roster = league.rosters[id] ?? []
        return (
          <li key={id} className={`podium-step place-${place}`} style={{ order: PODIUM_ORDER[place] }}>
            <div className="podium-who">
              <span className="medal" title={medal.label}>{medal.icon}</span>
              <span className="podium-name">{people[id]?.name ?? id}</span>
              {people[id]?.team && <span className="podium-team">{people[id].team}</span>}
            </div>
            {roster.length > 0 && (
              <div className="podium-roster">
                {roster.map((pick) => {
                  const mon = dex[pick.pokemon]
                  if (!mon) return null
                  return (
                    <PokemonLink key={pick.pokemon} id={pick.pokemon} title={mon.name}>
                      <Sprite pokemon={mon} width={56} height={46} />
                    </PokemonLink>
                  )
                })}
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/** Second, first, third — a podium, not a list. */
const PODIUM_ORDER: Record<number, number> = { 1: 2, 2: 1, 3: 3 }

/**
 * The playoffs, drawn.
 *
 * Above the table rather than on a tab of its own, because it is the answer to
 * the question the table raises: the order is the postseason finish and the
 * columns are the regular season, and this is what happened in between.
 */
function Bracket({ league, finish }: { league: League; finish: Map<string, number> }) {
  const post = league.postseason
  const people = useMemo(() => byId(league.players), [league.players])
  const { columns, lastPlayed } = useMemo(() => {
    const matches = post?.matches ?? []
    if (!matches.length) return { columns: [], lastPlayed: new Map<string, string>() }
    const final = matches.filter((m) => m.round === 'Final')
    const before = matches.filter((m) => m.round !== 'Final')
    const rounds = roundsOf(before)
    const knockout = isKnockout([...rounds, final])
    const shape = knockout ? [...rounds, final] : [before, final]
    const built = shape.filter((r) => r.length).map((r, i, all) => ({
      matches: r,
      name: knockout
        ? KNOCKOUT_ROUNDS[all.length - 1 - i] ?? `Round ${i + 1}`
        : i === all.length - 1 ? 'Final' : 'Group stage',
    }))
    /**
     * Where each coach's run ended.
     *
     * A medal belongs on the match a coach went out in, not on every match
     * they played: bronze beside Uezu in the quarter-final says they finished
     * third in the quarter-final, which is not a thing. Recorded last-wins
     * while walking the rounds in order.
     */
    const lastPlayed = new Map<string, string>()
    built.forEach((round, col) => round.matches.forEach((m, row) => {
      for (const id of [m.a, m.b]) if (id) lastPlayed.set(id, `${col}:${row}`)
    }))
    return { columns: built, lastPlayed }
  }, [post])

  if (!columns.length) return null
  const name = (id: string | null) => (id ? people[id]?.name ?? id : 'TBD')

  return (
    <section className="bracket" aria-label="Playoff bracket">
      <h3 className="bracket-title">Playoffs</h3>
      <div className="bracket-rounds">
        {columns.map((round, col) => (
          <div className="bracket-round" key={round.name}>
            <h4>{round.name}</h4>
            <div className="bracket-bouts">
            {round.matches.map((m, i) => (
              <div className="bout-slot" key={`${m.a}-${m.b}-${i}`}>
              <div
                className={`bout${m.winner ? '' : ' undecided'}`}
                // One Season 2 group match has three links of which one belongs
                // to another match, so the two that are left split it.
                title={m.winner ? undefined : 'No result: the replays for this series do not settle it'}
              >
                {([[m.a, m.scoreA], [m.b, m.scoreB]] as const).map(([id, score], side) => {
                  // Only where their run ended, so the podium is read off the
                  // bracket once each rather than three times over.
                  const medal = id && lastPlayed.get(id) === `${col}:${i}`
                    ? MEDALS[finish.get(id) ?? 0] : undefined
                  return (
                    <div
                      key={side}
                      className={`bout-side${m.winner && m.winner === id ? ' won' : ''}${
                        m.winner && m.winner !== id ? ' lost' : ''}${
                        medal ? ` medal-${finish.get(id!)}` : ''}`}
                    >
                      {medal && <span className="medal" title={medal.label}>{medal.icon}</span>}
                      <span className="bout-name">{name(id)}</span>
                      <span className="bout-score">{score}</span>
                    </div>
                  )
                })}
              </div>
              </div>
            ))}
            </div>
          </div>
        ))}
      </div>
      {/* The medals say what they are. The one thing the bracket cannot show on
          its own is a series it could not settle. */}
      {columns.some((r) => r.matches.some((m) => !m.winner)) && (
        <p className="panel-note">
          A series shown without a winner is one the archive&rsquo;s replays do not settle.
        </p>
      )}
    </section>
  )
}

const MEDAL_ICON = { gold: '\u{1F947}', silver: '\u{1F948}', bronze: '\u{1F949}' } as const

/** "1 gold, 1 silver, 1 bronze" — because a row of emoji is not countable. */
function medalTitle(m: Medals | undefined) {
  if (!m || !medalCount(m)) return 'No podium finishes'
  return (['gold', 'silver', 'bronze'] as const)
    .filter((metal) => m[metal])
    .map((metal) => `${m[metal]} ${metal}`)
    .join(', ')
}

/** Podium markers for the top three, keyed by rank. */
const MEDALS: Record<number, { icon: string; label: string }> = {
  1: { icon: '🥇', label: '1st' },
  2: { icon: '🥈', label: '2nd' },
  3: { icon: '🥉', label: '3rd' },
}

/**
 * A never-fainted Pokémon has an infinite K/D, and `Infinity - Infinity` is
 * NaN, so ratios are compared through a finite stand-in rather than silently
 * losing their ordering.
 */
const finite = (n: number) => (n === Infinity ? Number.MAX_VALUE : n)

/**
 * The ranking shown when no column is sorted. Each step only decides the rows
 * the one before it left tied.
 */
const byPowerRanking = (a: PokemonTotals, b: PokemonTotals) =>
  b.diff - a.diff
  || finite(b.kd) - finite(a.kd)
  || b.killsPerGame - a.killsPerGame
  || b.kills - a.kills
  || b.gamesPlayed - a.gamesPlayed
  || a.deaths - b.deaths

/** The same order, said in words, for the header. */
const POWER_RANKING_NOTE = 'Diff → K/D → KOs/game → KOs → games → fewest deaths'

/**
 * The all-time board leads with the rate rather than the total.
 *
 * Over one season every Pokemon has had roughly the same chance to score, so a
 * differential compares them fairly. Over five it does not: one drafted every
 * year has five seasons of games to pile up a total that one drafted once
 * cannot reach however well it played. Asking how it did per game is the
 * question that survives the difference, with the totals kept as the steps
 * that break the ties underneath it.
 */
const byAllTimeRanking = (a: PokemonTotals, b: PokemonTotals) =>
  b.killsPerGame - a.killsPerGame
  || finite(b.kd) - finite(a.kd)
  || b.gamesPlayed - a.gamesPlayed
  || b.diff - a.diff
  || b.kills - a.kills
  || a.deaths - b.deaths

const ALL_TIME_NOTE = 'KOs/game → K/D → games → Diff → KOs → fewest deaths'

/**
 * Games a Pokemon has to have played to be on the all-time board.
 *
 * A rate ranking rewards a small sample: something brought once, which took
 * three kills and never fainted, reads as the best Pokemon in league history
 * on every column that matters. Four games is the line between a record and
 * an afternoon.
 */
const ALL_TIME_MINIMUM = 4

type StatColumn = Exclude<StatSort, 'name' | 'luck'>

/** The team and the coach that drafted one Pokémon. */
interface Owner { team: string | null; captain: string }

/**
 * Everything the stats table shows about a Pokemon besides its name, each
 * column owning the cell it draws.
 *
 * Held as data rather than written out twice because the order is not fixed:
 * the columns run left to right in the order the ranking applies them, so the
 * table reads as the chain that built it, and the all-time board ranks by a
 * different chain.
 */
const STAT_CELLS: Record<StatColumn, {
  label: string
  cell: (t: PokemonTotals, mon: LeaguePokemon | undefined, by: Owner | undefined) => ReactNode
}> = {
  /*
   * Who drafted it, which the board could not say before.
   *
   * Both the team and the coach, because a season has fourteen of each
   * and only one of them is memorable: half the teams have no name at
   * all, and the ones that do are not always obviously anybody's. The
   * coach is always there, so it is the line that never goes missing.
   */
  owner: {
    label: 'Drafted by',
    cell: (_t, _mon, by) => (
      <td className="col-owner">
        {by ? (
          <>
            {by.team && <span className="owner-team">{by.team}</span>}
            <span className="owner-captain">{by.captain}</span>
          </>
        ) : <em className="none">{'\u2014'}</em>}
      </td>
    ),
  },
  /*
   * What it cost, not what tier it was in.
   *
   * The tier column was the season's opinion of a Pokemon back when a
   * season had tiers. This one drafts on points, and the board was
   * rebuilt from the point list without the tiers being rebuilt with it:
   * Top ran from 8 points to 21 and Low from 1 to 17, so the badge was
   * last season's opinion sitting beside this season's cost. The Draft
   * List had already swapped one for the other; this table had not.
   */
  points: {
    label: 'Pts',
    cell: (_t, mon) => (
      <td className="num">
        {mon?.points != null ? mon.points : <em className="none">{'\u2014'}</em>}
      </td>
    ),
  },
  diff: {
    label: 'Diff',
    cell: (t) => (
      <td className={t.diff > 0 ? 'pos' : t.diff < 0 ? 'neg' : ''}>
        {t.diff > 0 ? `+${t.diff}` : t.diff}
      </td>
    ),
  },
  kd: {
    label: 'K/D',
    // A Pokemon that has never fainted has no ratio to give, which is better
    // said than rounded to a number.
    cell: (t) => (
      <td title={t.deaths ? undefined : 'Never fainted'}>
        {!t.kills && !t.deaths ? '\u2014' : t.kd === Infinity ? '\u221E' : t.kd.toFixed(2)}
      </td>
    ),
  },
  killsPerGame: { label: 'KOs/Game', cell: (t) => <td>{t.killsPerGame.toFixed(2)}</td> },
  kills: { label: 'KOs', cell: (t) => <td>{t.kills}</td> },
  gamesPlayed: { label: 'Games', cell: (t) => <td>{t.gamesPlayed}</td> },
  deaths: { label: 'Deaths', cell: (t) => <td>{t.deaths}</td> },
}

/** Diff, then K/D, then the rest of the power ranking. */
const SEASON_COLUMNS: StatColumn[] =
  ['owner', 'points', 'diff', 'kd', 'killsPerGame', 'kills', 'gamesPlayed', 'deaths']

/**
 * The all-time chain, which leads with the rate.
 *
 * No cost either. A price is a season's opinion of a Pokemon, written on
 * that season's board; across all of them there is no such opinion — Season
 * 3 priced Omanyte for Little Cup and Season 4 never listed it — so the
 * column would be a rule of dashes and a sort by nothing.
 *
 * And no owner, for the same reason twice over: a Pokemon drafted in four
 * seasons was drafted by four people, and "drafted by" has no single
 * answer to give.
 */
const ALL_TIME_COLUMNS: StatColumn[] =
  ['killsPerGame', 'kd', 'gamesPlayed', 'diff', 'kills', 'deaths']

type StatSort =
  | 'kills' | 'deaths' | 'diff' | 'gamesPlayed' | 'killsPerGame' | 'kd' | 'name'
  | 'points' | 'owner' | 'luck'

function Stats({ league, dex }: { league: League; dex: Record<string, LeaguePokemon> }) {
  // dir 0 is the power ranking above; a column cycles through both directions
  // and back to it.
  const [sort, setSort] = useState<{ key: StatSort; dir: 1 | -1 | 0 }>({ key: 'kills', dir: 0 })

  const toggleSort = (key: StatSort) =>
    setSort((prev) => {
      // Numbers open highest-first; the name column opens A-Z.
      const first: 1 | -1 = key === 'name' ? 1 : -1
      if (prev.key !== key) return { key, dir: first }
      if (prev.dir === first) return { key, dir: (first === 1 ? -1 : 1) as 1 | -1 }
      if (prev.dir !== 0) return { key, dir: 0 }
      return { key, dir: first }
    })
  const [query, setQuery] = useState('')
  /**
   * Which board is showing: the computed ranking, or one of the league's own
   * awards. The ranking stays first because it covers every Pokémon — an award
   * only names its podium, so a list of awards alone could not answer "how did
   * mine do".
   */
  const [award, setAward] = useState<string | null>(null)

  const awards = league.awards ?? []
  // With no Ranking tab to fall back to, the first award is what the tab opens
  // on. A season with no awards has nothing to open, and shows the plain
  // ranking instead.
  const showing = awards.find((a) => a.title === award) ?? awards[0] ?? null

  const pickTab = (title: string) => {
    setAward(title)
    // Otherwise a column sorted on one tab silently overrides the next tab's
    // own order, and the award would look like it ranked by something else.
    setSort({ key: 'kills', dir: 0 })
  }

  /**
   * The playoffs always count here.
   *
   * A knockout in a final is a knockout, and a board of what every Pokemon did
   * has no reason to stop at the last week of the regular season. This is the
   * one place the two halves of a season are added together — the coaches'
   * table keeps them apart, because a coach's record is the season they played
   * to reach the playoffs with.
   */
  const extra = league.postseason?.matchStats
  const matches = useMemo(
    () => (extra?.length ? [...(league.matchStats ?? []), ...extra] : league.matchStats ?? []),
    [league.matchStats, extra],
  )
  /**
   * Every move each Pokémon has thrown this season, added across games.
   *
   * Off the schedule rather than off `matchStats`, which is a series total
   * and has never known what a move was — the per-game lines are where
   * they live. A Pokémon with nothing here played only in matches reported
   * before the reader kept moves, and its row says so rather than opening
   * onto nothing.
   */
  const movesByMon = useMemo(() => {
    const by = new Map<string, MoveTally[]>()
    for (const m of league.schedule) {
      for (const g of m.games ?? []) {
        for (const line of [...g.a, ...g.b]) {
          if (!line.moves.length) continue
          const held = by.get(line.pokemon) ?? []
          addTallies(held, line.moves)
          by.set(line.pokemon, held)
        }
      }
    }
    for (const list of by.values()) list.sort(byUse)
    return by
  }, [league.schedule])
  const [openMon, setOpenMon] = useState<string | null>(null)
  // Wanted by the Luck column on every row now, not only by an opened one.
  const moveDex = useMoveDex(true)
  /**
   * What the dice did for each Pokémon, worked out once for the board.
   *
   * Three readers want it — the column, the sort behind the column, and an
   * opened row's breakdown — and it is a Poisson binomial over every roll
   * the Pokémon made, which is not a thing to do three times a render.
   */
  const luckByMon = useMemo(() => {
    const by = new Map<string, ReturnType<typeof scoreFor>>()
    if (!moveDex) return by
    for (const [mon, tallies] of movesByMon) by.set(mon, scoreFor(tallies, moveDex))
    return by
  }, [movesByMon, moveDex])

  const allTime = currentSeason().source === 'all-time'
  /** One everywhere else: every Pokemon that played at all is on the board. */
  const minGames = allTime ? ALL_TIME_MINIMUM : 1
  const columns = allTime ? ALL_TIME_COLUMNS : SEASON_COLUMNS

  /** The whole season, always: a ranking of the season is the point. */
  const totals = useMemo(() => Object.values(totalsFromMatches(matches)), [matches])

  /*
   * Who drafted what, by Pokémon id.
   *
   * Two formes get in the way of a plain roster lookup, and both did on
   * this season's board. A Mega plays the turn before it Mega Evolves
   * under its base name — Charizard on the field, Charizard-Mega-X on the
   * roster — so a Mega also claims the forme it comes from. And a
   * patterned forme plays as itself where the roster names the species —
   * Vivillon-Sun against a drafted Vivillon — so a miss falls back to the
   * base species. A Pokémon drafted outright always wins over either.
   *
   * Season 6 added a third. Mega Tatsugiri is one pick for the Mega of any of
   * its three colours, and so is Tatsugiri, and the two can be on different
   * teams. A Mega that nobody drafted by that name therefore looks for a
   * drafted Mega of its species before it looks for the species — otherwise
   * a Droopy Mega goes to whoever holds the plain Tatsugiri.
   */
  const owners = useMemo(() => {
    const by = new Map<string, Owner>()
    const inferred = new Map<string, Owner>()
    const megas = new Map<string, Owner>()
    for (const player of league.players) {
      const who: Owner = { team: player.team ?? null, captain: player.name }
      for (const pick of league.rosters[player.id] ?? []) {
        by.set(pick.pokemon, who)
        const mon = dex[pick.pokemon]
        if (!mon || !isMega(mon)) continue
        const base = megaBaseId(mon)
        if (base) inferred.set(base, who)
        if (mon.baseSpecies) megas.set(toId(mon.baseSpecies), who)
      }
    }
    const of = (id: string): Owner | undefined => {
      const direct = by.get(id) ?? inferred.get(id)
      if (direct) return direct
      const base = dex[id]?.baseSpecies
      if (!base) return undefined
      const species = toId(base)
      return (isMega(dex[id]) ? megas.get(species) : undefined)
        ?? by.get(species) ?? inferred.get(species)
    }
    return of
  }, [league.players, league.rosters, dex])

  /**
   * An award is a ranking with a different first step, so it replaces the power
   * ranking rather than sitting beside it: on an award tab, "no column sorted"
   * means "in this award's order". Picking a column still works and still wins,
   * exactly as it does on the Ranking tab.
   */
  const rule = showing ? ruleFor(showing) : null

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const pool = showing && rule?.only ? totals.filter(rule.only) : totals
    return pool
      // Not a filter the reader chose, so it comes before the search rather
      // than after it: a Pokemon short of the minimum is not on this board,
      // and looking it up by name should not put it there.
      .filter((t) => t.gamesPlayed >= minGames)
      .filter((t) => !q || dex[t.pokemon]?.name.toLowerCase().includes(q))
      // KOs per game breaks ties: two Pokémon on the same total are separated
      // by how few games it took. The tiebreak keeps its own direction so it
      // stays meaningful when the column is flipped.
      .sort((a, b) => {
        const nameA = dex[a.pokemon]?.name ?? ''
        const nameB = dex[b.pokemon]?.name ?? ''
        if (!sort.dir && rule) return rule.compare(a, b) || nameA.localeCompare(nameB)
        if (!sort.dir) {
          return (allTime ? byAllTimeRanking : byPowerRanking)(a, b) || nameA.localeCompare(nameB)
        }
        if (sort.key === 'name') return nameA.localeCompare(nameB) * sort.dir
        /*
         * By team, then by coach, and a Pokémon nobody owns last either
         * way round — the point of sorting on this column is to read one
         * roster together, and an unowned row belongs to no roster.
         */
        if (sort.key === 'owner') {
          const oa = owners(a.pokemon)
          const ob = owners(b.pokemon)
          if (!oa || !ob) return (oa ? -1 : ob ? 1 : 0) || nameA.localeCompare(nameB)
          const key = (o: Owner) => `${o.team ?? '\uffff'}\u0000${o.captain}`
          return key(oa).localeCompare(key(ob)) * sort.dir || nameA.localeCompare(nameB)
        }
        /*
         * Subtracted in ascending order like every other number in this
         * table, so the arrow on the heading means here what it means in
         * the nine columns beside it. It did not: this one subtracted the
         * other way round and then flipped as well, so clicking Pts under
         * a ▼ put the cheapest Pokemon on the board at the top.
         *
         * A Pokemon with no price on this season's board sorts below
         * every one that has a price, and does so whichever way the
         * column is pointing — which is what the old comment claimed and
         * a −1 standing in for "no price" could not do, being the
         * smallest number rather than no number.
         */
        /*
         * By what the dice gave, with a Pokémon that never rolled for
         * anything last either way round — the same rule the points
         * column follows, and for the same reason: no score is not a
         * low score.
         */
        if (sort.key === 'luck') {
          const al = luckByMon.get(a.pokemon)
          const bl = luckByMon.get(b.pokemon)
          const at = al && al.verdict !== 'none' ? al.points : null
          const bt = bl && bl.verdict !== 'none' ? bl.points : null
          if (at == null || bt == null) {
            return (at == null ? 1 : 0) - (bt == null ? 1 : 0) || nameA.localeCompare(nameB)
          }
          return (at - bt) * sort.dir || nameA.localeCompare(nameB)
        }
        if (sort.key === 'points') {
          const at = dex[a.pokemon]?.points
          const bt = dex[b.pokemon]?.points
          if (at == null || bt == null) {
            return (at == null ? 1 : 0) - (bt == null ? 1 : 0) || nameA.localeCompare(nameB)
          }
          return (at - bt) * sort.dir || nameA.localeCompare(nameB)
        }
        // dir -1 is descending, so subtract in ascending order and flip.
        return (finite(a[sort.key]) - finite(b[sort.key])) * sort.dir
          || b.killsPerGame - a.killsPerGame
          || nameA.localeCompare(nameB)
      })
  }, [totals, sort, query, dex, showing, rule, allTime, minGames, owners, luckByMon])

  if (!matches.length) {
    // Two different situations wearing the same words. An archived season with
    // no stats is a season whose record was never kept, and nothing will change
    // that; a season edited on the site means nobody has played yet.
    return (
      <p className="panel-note">
        {currentSeason().source === 'sheet'
          ? 'No match stats were recorded for this season.'
          : 'No matches played yet. Records show up here once matches are reported.'}
      </p>
    )
  }

  const conflicts = Object.entries(league.pokemonStats ?? {}).filter(([id, s]) => {
    const t = totals.find((x) => x.pokemon === id)
    return t && (s.kills || s.deaths) && (s.kills !== t.kills || s.deaths !== t.deaths)
  }).length

  return (
    <div className="stats-view">
      {/* Only the spreadsheet season has awards; a database season shows the
          ranking on its own rather than an empty row of tabs. */}
      <section className="panel stats-panel">
      {awards.length > 0 && (
        <nav className="award-tabs" aria-label="Awards">
          {awards.map((a) => (
            <button
              key={a.title} type="button"
              className={showing?.title === a.title ? 'is-active' : ''}
              onClick={() => pickTab(a.title)}
            >
              {a.title}
            </button>
          ))}
        </nav>
      )}
        {/* The award's write-up, above the ranking it describes. */}
        {showing?.blurb && <p className="award-blurb">{showing.blurb}</p>}

        <div className="controls stats-search">
          <input
            type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Pokémon…" aria-label="Search stats"
          />
          <span className="count">{rows.length} Pokémon</span>
          {/* What the order actually is, whether that is the power ranking or
              the award whose tab is open. Dropped once a column is picked,
              since the chain would then describe something that is not
              happening — unlike the minimum, which is what the board is made
              of and holds however it is sorted. */}
          {(allTime || !sort.dir) && (
            <p className="sort-note">
              {allTime && (
                <span className="qualifier" title={`Played in fewer than ${minGames} games, and it is not ranked here.`}>
                  {minGames}+ games to qualify
                </span>
              )}
              {!sort.dir && (
                <span>{rule ? rule.note : allTime ? ALL_TIME_NOTE : POWER_RANKING_NOTE}</span>
              )}
            </p>
          )}
        </div>

        <div className="table-scroll">
          <table className="stat-table stats-table">
            <thead>
              <tr>
                <th className="rank-col">#</th>
                {([['name', 'Pokémon'] as [StatSort, string]]
                  .concat(columns.map((k) => [k, STAT_CELLS[k].label]))).map(([key, label]) => (
                  <th
                    key={key}
                    className={`sortable${key === 'name' ? ' col-name' : ''}${
                      key === 'owner' ? ' col-owner-head' : ''}${
                      sort.dir ? (sort.key === key ? ' is-sorted' : '')
                        // With no column picked, the award's own stat is what
                        // the order is by, so it is the one marked.
                        : (rule?.highlight === key ? ' is-sorted' : '')}`}
                    aria-sort={sort.key === key && sort.dir
                      ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                  >
                    <button type="button" onClick={() => toggleSort(key)} title="Click to cycle ascending, descending, off">
                      {label}
                      <span className="sort-arrow">
                        {sort.key === key ? (sort.dir === 1 ? '▲' : sort.dir === -1 ? '▼' : '') : ''}
                      </span>
                    </button>
                  </th>
                ))}
                {/* Sortable like the rest, but no award ranks by it and the
                    board's own order never does: it is a fact about the
                    dice, not about anything a Pokémon did. */}
                <th
                  className={`sortable col-luck${
                    sort.dir && sort.key === 'luck' ? ' is-sorted' : ''}`}
                  aria-sort={sort.key === 'luck' && sort.dir
                    ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                >
                  <button
                    type="button"
                    onClick={() => toggleSort('luck')}
                    title={'Turns the dice handed it, against what the odds called for: '
                      + 'a miss is a turn thrown away, a critical hit or a flinch is one '
                      + 'got for nothing.\nOpen a Pokémon for the whole reckoning.'
                      + '\nClick to cycle ascending, descending, off.'}
                  >
                    Luck
                    <span className="sort-arrow">
                      {sort.key === 'luck' ? (sort.dir === 1 ? '▲' : sort.dir === -1 ? '▼' : '') : ''}
                    </span>
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t, i) => {
                const mon = dex[t.pokemon]
                // Same podium treatment as the standings table.
                const medal = MEDALS[i + 1]
                const moves = movesByMon.get(t.pokemon) ?? []
                const luck = luckByMon.get(t.pokemon)
                const showing = openMon === t.pokemon
                return (
                  <Fragment key={t.pokemon}>
                  <tr
                    className={`${medal ? `medal-row medal-${i + 1} ` : ''}clickable${
                      showing ? ' is-open' : ''}`}
                    onClick={() => setOpenMon(showing ? null : t.pokemon)}
                    // A whole row is the target, which a <tr> cannot be on its
                    // own — so it takes focus and answers the keys a button would.
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setOpenMon(showing ? null : t.pokemon)
                      }
                    }}
                    aria-expanded={showing}
                  >
                    {/* Position under the current sort — the power ranking. */}
                    <td className="rank-col">
                      {medal ? <span className="medal" title={medal.label}>{medal.icon}</span> : i + 1}
                    </td>
                    {/* An inner span does the laying out, not the cell: a `th`
                        told to be a grid stops being a table cell, and so stops
                        growing with the row — which left a short box drawn
                        under the name on every row a long team name made tall. */}
                    <th scope="row" className="col-name">
                      <span className="col-name-inner">
                        {mon && (
                          <PokemonLink id={t.pokemon} title={mon.name}>
                            <Sprite pokemon={mon} width={40} height={32} />
                          </PokemonLink>
                        )}
                        <span className="stats-name">
                          <PokemonLink id={t.pokemon}>{mon?.name ?? t.pokemon}</PokemonLink>
                        </span>
                        {/* Each type gets its own track so the chips line up down
                            the table instead of trailing each name. */}
                        <span className="stats-type">
                          {mon?.types[0] && <TypeChip type={mon.types[0]} />}
                        </span>
                        <span className="stats-type">
                          {mon?.types[1] && <TypeChip type={mon.types[1]} />}
                        </span>
                      </span>
                    </th>
                    {columns.map((key) => (
                      <Fragment key={key}>
                        {STAT_CELLS[key].cell(t, mon, owners(t.pokemon))}
                      </Fragment>
                    ))}
                    <td
                      className={`col-luck detail-luck is-${luck?.verdict ?? 'none'}`}
                      title={luck ? scoreNote(luck) : undefined}
                    >
                      {luck ? luckLabel(luck) : ''}
                    </td>
                  </tr>
                  {showing && (
                    <tr className="moves-row">
                      <td colSpan={3 + columns.length}>
                        {moves.length ? (
                          <table className="detail-table mon-moves">
                            <thead>
                              <tr>
                                <th className="detail-move">Move</th>
                                <th title="Times clicked">Used</th>
                                <th title="Knockouts this move finished">KOs</th>
                                <th title="Percentage points of the other side's health, added across targets">
                                  Damage
                                </th>
                                <th title="That damage spread over the times it was clicked">
                                  Damage/use
                                </th>
                                <th title="The move's listed accuracy">Acc</th>
                                <th title={'How far above or below an ordinary run this '
                                  + 'move\u2019s own dice landed'}
                                >
                                  Luck
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {moves.map((mv) => {
                                const acc = accuracyOf(moveDex, mv.name)
                                const luck = scoreFor([mv], moveDex)
                                return (
                                <tr key={mv.name}>
                                  <th scope="row" className="detail-move">{mv.name}</th>
                                  <td>{mv.used}</td>
                                  <td className={mv.kos ? 'pos' : ''}>{mv.kos || '\u2014'}</td>
                                  <td>{mv.damage ? `${mv.damage}%` : '\u2014'}</td>
                                  <td>{mv.damage ? `${perUse(mv)}%` : '\u2014'}</td>
                                  <td
                                    title={acc == null && moveDex
                                      ? 'Not in this generation\u2019s move data'
                                      : acc === true ? 'This one cannot miss' : undefined}
                                  >
                                    {acc === true ? '\u2014' : acc == null ? '?' : `${acc}%`}
                                  </td>
                                  <td className={`detail-luck is-${luck.verdict}`} title={scoreNote(luck)}>
                                    {luckLabel(luck)}
                                  </td>
                                </tr>
                                )
                              })}
                            </tbody>
                            {/* The season in one line. A move's own luck is
                                thin evidence — four Rock Slides decide
                                nothing — and the Pokemon's whole record is
                                where the odds start to mean something. */}
                            <tfoot>
                              {(() => {
                                const all = moves.reduce((sum, mv) => ({
                                  ...sum,
                                  used: sum.used + mv.used,
                                  kos: sum.kos + mv.kos,
                                  damage: sum.damage + mv.damage,
                                }), {
                                  name: 'all', used: 0, kos: 0, damage: 0, rolls: 0, misses: 0,
                                  expHits: 0, critRolls: 0, crits: 0, expCrits: 0,
                                  procRolls: 0, procs: 0, expProcs: 0,
                                })
                                return (
                                  <tr>
                                    <th scope="row" className="detail-move">Everything</th>
                                    <td>{all.used}</td>
                                    <td className={all.kos ? 'pos' : ''}>{all.kos || '\u2014'}</td>
                                    <td>{all.damage ? `${all.damage}%` : '\u2014'}</td>
                                    <td>{all.damage ? `${perUse(all)}%` : '\u2014'}</td>
                                    <td>{'\u2014'}</td>
                                    <td
                                      className={`detail-luck is-${luck?.verdict ?? 'none'}`}
                                      title={luck ? scoreNote(luck) : undefined}
                                    >
                                      {luck ? luckLabel(luck) : '\u2014'}
                                    </td>
                                  </tr>
                                )
                              })()}
                            </tfoot>
                          </table>
                        ) : (
                          <p className="panel-note">
                            No move record yet. Moves are kept from a match's replays, and
                            this one has only played in matches reported before that started.
                          </p>
                        )}

                        {luck && luck.parts.length > 0 && (
                          <>
                            <h6 className="mon-luck-head">How the dice went</h6>
                            <table className="detail-table mon-moves">
                              <thead>
                                <tr>
                                  <th className="detail-move">Roll</th>
                                  <th title="How often this was going to go its way, on average">
                                    Odds
                                  </th>
                                  <th
                                    title={'What one of these is worth when it comes off: the '
                                      + 'inverse of its odds, since the rest was owed. One '
                                      + 'that does not come off costs the odds themselves.'}
                                  >
                                    Worth
                                  </th>
                                  <th title="Times it rolled">Chances</th>
                                  <th title="Times it went its way">Landed</th>
                                  <th title="Times the odds say it should have">Expected</th>
                                  <th title="Those two differences, added up">Luck</th>
                                </tr>
                              </thead>
                              <tbody>
                                {luck.parts.map((part) => (
                                  <tr key={part.label}>
                                    <th scope="row" className="detail-move">{part.label}</th>
                                    <td>{oddsLabel(part.expected / part.rolls)}</td>
                                    {/* Two decimals, because one rounds a crit's 0.96
                                        and an accuracy roll's 0.04 to the same place
                                        and loses the very thing the column is for. */}
                                    <td>{`+${(1 - part.expected / part.rolls).toFixed(2)}`}</td>
                                    <td>{part.rolls}</td>
                                    <td>{part.good}</td>
                                    <td>{part.expected.toFixed(1)}</td>
                                    <td className={part.points > 0.05 ? 'pos' : part.points < -0.05 ? 'neg' : ''}>
                                      {pointsLabel(part.points)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                              <tfoot>
                                <tr>
                                  <th scope="row" className="detail-move">All told</th>
                                  <td>{'\u2014'}</td>
                                  <td>{'\u2014'}</td>
                                  <td>{luck.rolls}</td>
                                  <td>{luck.good}</td>
                                  <td>{luck.expected.toFixed(1)}</td>
                                  <td
                                    className={`detail-luck is-${luck.verdict}`}
                                    title={scoreNote(luck)}
                                  >
                                    {luckLabel(luck)}
                                  </td>
                                </tr>
                              </tfoot>
                            </table>
                            <p className="panel-note mon-luck-note">
                              A roll that comes off is worth the inverse of its odds,
                              because that is the part of it nobody was owed: land a
                              one-in-ten and it is <strong>+0.9</strong>, land a nine-in-ten
                              and it is <strong>+0.1</strong>, since nine times in ten it
                              was going to happen anyway. A roll that does not come off
                              costs the odds themselves, so missing a nine-in-ten is
                              <strong> −0.9</strong> and failing a one-in-ten is only
                              <strong> −0.1</strong>. Every kind of luck is the same
                              currency that way, and nought is an ordinary run of the same
                              dice.
                            </p>
                            <p className="panel-note mon-luck-note">
                              The odds are the ones the battle gave, not the ones on the
                              move: a Hurricane in rain cannot miss, a Blizzard in snow
                              cannot miss, a burn cannot find a Fire type and a Protect was
                              never a roll at all. Where the log never says which of two
                              abilities a Pokémon brought, or what it was holding, no guess
                              is made and the listed number stands.
                            </p>
                          </>
                        )}
                      </td>
                    </tr>
                  )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="panel-note">
          Totalled from the match log, which is the complete record.
          {conflicts > 0 && ` The sheet's Pokémon Stats tab disagrees on ${conflicts} of these — it is still being filled in.`}
        </p>
      </section>
    </div>
  )
}

function Rules({ league }: { league: League }) {
  const rules = league.rules
  if (!rules?.sections.length) {
    return (
      <p className="panel-note">
        {currentSeason().source === 'all-time'
          ? 'Every season was played under its own rules. They are on its own page.'
          : currentSeason().source === 'sheet'
            ? 'No rules were kept with this season\u2019s archive.'
            : 'No rules written for this season yet.'}
      </p>
    )
  }

  return (
    <div className="rulebook">
      {(rules.title || rules.subtitle) && (
        <section className="panel rulebook-head">
          {rules.title && <h2>{rules.title}</h2>}
          {rules.subtitle && <p className="panel-note">{rules.subtitle}</p>}
        </section>
      )}

      <div className="rulebook-grid">
        {rules.sections.map((section) => (
          <section key={section.heading} className="panel rule-section">
            <h3>{section.heading}</h3>
            {section.notes.map((note) => (
              <p key={note} className="rule-callout">{note}</p>
            ))}
            <dl>
              {section.items.map((item) => (
                <div key={item.label}>
                  <dt>{item.label}</dt>
                  <dd>{item.text}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>

      {rules.footer && <p className="panel-note rulebook-footer">{rules.footer}</p>}
    </div>
  )
}

/**
 * The league's tiebreak order, applied in full.
 *
 * Points are not among the steps because a point is a win, so ranking on both
 * would be ranking on the same number twice.
 *
 * Head-to-head sits last and only separates two players level on everything
 * else, so it is resolved from the schedule rather than stored: whoever won
 * more of the series they played against each other.
 */
function Standings({ league, dex }: { league: League; dex: Record<string, LeaguePokemon> }) {
  const ranked = rankByRecord(league)
  /**
   * The all-time table has no team behind a row to open.
   *
   * A coach's all-time record is four or five seasons of different teams added
   * together, so there is no one roster it could show — those live on the
   * seasons that drafted them. The rows say so by not inviting the click: no
   * caret, no focus, nothing to expand. The column that would name a team
   * names the seasons instead, which is the thing the row actually has.
   */
  const allTime = currentSeason().source === 'all-time'
  /** The bracket, where a season played one. Season 1 named a champion only. */
  const bracket = league.postseason?.matches ?? []
  const finish = useMemo(() => finishingOrder(league, ranked), [league, ranked])
  /**
   * Whether the rank column carries a medal.
   *
   * Only Season 1, which named a champion and played no playoffs to find one:
   * its regular season is the whole season, so this table is the finishing
   * order and the medals belong on it.
   *
   * Nowhere else. A season with a bracket has its podium drawn above, and a
   * second one ranked on the regular season is how gold came to sit beside
   * Sean in a season Bargus won. All Time has a medals column of its own, and
   * the same three medals in the number column beside it would be counting
   * them twice.
   */
  const podiumHere = Boolean(league.postseason && !bracket.length)
  /**
   * Who got out of the regular season.
   *
   * The table's numbers stop at the end of it, so the reason Aadi is eighth on
   * an 8-0 record is not in any column — it is in the bracket above. These
   * rows are marked so the two read as one thing.
   */
  const advanced = new Set(bracket.flatMap((m) => [m.a, m.b]).filter(Boolean) as string[])

  const editable = currentSeason().source === 'database'
  /** Somebody watching does not get the changes a player gets without asking. */
  const [identity, setIdentity] = useState(myPlayerId)
  useEffect(() => subscribeIdentity(setIdentity), [])
  const watching = isSpectator(identity)
  const [managing, setManaging] = useState(false)
  /** Team names are open to everyone, so they get their own door. */
  const [renaming, setRenaming] = useState(false)
  /** A Pokémon belongs to one player, so its league totals are that player's. */
  const totals = useMemo(() => totalsFromMatches(league.matchStats ?? []), [league.matchStats])
  /** Which player's team is open. The ranking is also the way into a roster. */
  const [team, setTeam] = useState<string | null>(null)
  /** A cost column only means something where costs are what limit a team. */
  const onPoints = league.meta.pointsBudget != null
  return (
    <>
    <Podium league={league} dex={dex} finish={finish} />
    <Bracket league={league} finish={finish} />
    <section className="panel">
      <div className="standings-head">
        {editable && (
          <div className="standings-actions">
            {/* Adding and removing asks for the passphrase itself, so the button
                is safe to leave out where renaming is not: a team name is open
                to any player, and somebody watching has not said they are one. */}
            <button type="button" onClick={() => setManaging(true)}>Add / remove players</button>
            {!watching && (
              <button type="button" onClick={() => setRenaming(true)}>Edit team names</button>
            )}
            <span className="count">{league.players.length} players</span>
          </div>
        )}
        {/* The tiebreaks in the order they apply, sitting where the columns they
            refer to are — one line, so it reads as a caption and not a paragraph. */}
        {/* What the numbers are, since the order is something else: the columns
            stop at the last week of the regular season and the ranking does
            not. Said plainly rather than left to be worked out from a row that
            reads 8-0 and eighth. */}
        <p className="table-label">
          Regular season stats
          {/* Not "the top N": Season 3's playoff field was not its best eight
              records. Hunter finished fifth on 9-6 and did not play, Phillip
              tenth on 7-8 and did, so the marked rows are the answer and a
              count of them is all the heading can say. */}
          {advanced.size > 0 && (
            <span className="advanced-note">{advanced.size} advanced to playoffs</span>
          )}
        </p>
        <p className="sort-note">
          <span>
            {allTime && 'Gold → Silver → Bronze → '}
            Match Wins → Match Win % → Game Win % → Games Played → Diff → Head-to-head
          </span>
        </p>
      </div>
      {managing && (
        <ManagePlayers
          league={league}
          onClose={() => setManaging(false)}
          onSaved={() => reloadSeason(currentSeason().id)}
        />
      )}
      {renaming && (
        <TeamNames
          league={league}
          onClose={() => setRenaming(false)}
          onSaved={() => reloadSeason(currentSeason().id)}
        />
      )}
      <div className="table-scroll">
        <table className="stat-table standings-table">
          <thead>
            <tr>
              {/* The record first, then the columns the sort applies, in the
                  order it applies them. Head-to-head has no column — it is read
                  from the schedule. */}
              <th>#</th><th className="col-name">Player</th>
              <th className="col-abil">{allTime ? 'Seasons' : 'Team'}</th>
              {allTime && <th title="First, second and third places across every season">Medals</th>}
              <th title="Matches won">W</th><th title="Matches lost">L</th>
              <th title="Series won as a share of series played">Match Win %</th>
              <th title="Games won">GW</th><th title="Games lost">GL</th>
              <th title="Games won as a share of games played">Game Win %</th>
              <th title="Pokémon remaining differential">Diff</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((s) => {
              const played = s.wins + s.losses
              const medal = podiumHere ? MEDALS[s.rank] : undefined
              const showing = team === s.player
              const picks = [...(league.rosters[s.player] ?? [])].sort(
                (a, b) => byTier(a.tier, b.tier)
                  || (totals[b.pokemon]?.diff ?? 0) - (totals[a.pokemon]?.diff ?? 0)
                  || (dex[a.pokemon]?.name ?? '').localeCompare(dex[b.pokemon]?.name ?? ''),
              )
              return (
                <Fragment key={s.player}>
                <tr
                  className={`${medal ? `medal-row medal-${s.rank} ` : ''}${
                    showing ? 'is-open ' : ''}${
                    allTime ? '' : 'clickable '}${advanced.has(s.player) ? 'to-playoffs' : ''}`}
                  onClick={allTime ? undefined : () => setTeam(showing ? null : s.player)}
                  // The whole row is the target, which a <tr> cannot be on its
                  // own — so it takes focus and answers the keys a button would.
                  tabIndex={allTime ? undefined : 0}
                  onKeyDown={allTime ? undefined : (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setTeam(showing ? null : s.player)
                    }
                  }}
                  aria-expanded={allTime ? undefined : showing}
                >
                  <td className="rank-cell">
                    {medal ? <span className="medal" title={medal.label}>{medal.icon}</span> : s.rank}
                  </td>
                  <th scope="row" className="col-name">
                    {!allTime && (
                      <span className="player-caret" aria-hidden="true">{showing ? '▾' : '▸'}</span>
                    )}
                    <span>{s.name}</span>
                  </th>
                  <td className="col-abil">{s.team ?? <em className="none">TBD</em>}</td>
                  {allTime && (
                    <td className="medals" title={medalTitle(s.medals)}>
                      {medalCount(s.medals)
                        ? (['gold', 'silver', 'bronze'] as const).map((metal) => (
                          <span key={metal}>{MEDAL_ICON[metal].repeat(s.medals![metal])}</span>
                        ))
                        : <em className="none">{'\u2014'}</em>}
                    </td>
                  )}
                  <td>{s.wins}</td>
                  <td>{s.losses}</td>
                  <td>
                    <strong>{played ? `${((s.wins / played) * 100).toFixed(1)}%` : '—'}</strong>
                  </td>
                  <td>{s.gamesWon}</td>
                  <td>{s.gamesLost}</td>
                  <td>
                    {s.gamesWon + s.gamesLost
                      ? `${((s.gamesWon / (s.gamesWon + s.gamesLost)) * 100).toFixed(1)}%`
                      : '—'}
                  </td>
                  <td className={s.monDiff > 0 ? 'pos' : s.monDiff < 0 ? 'neg' : ''}>
                    {s.monDiff > 0 ? `+${s.monDiff}` : s.monDiff}
                  </td>
                </tr>
                {showing && (
                  <tr className="team-row">
                    <td colSpan={allTime ? 11 : 10}>
                      {picks.length === 0
                        ? <p className="panel-note">No team drafted yet.</p>
                        : (
                          <table className="team-table">
                            <thead>
                              <tr>
                                {!onPoints && <th>Tier</th>}
                                {onPoints && <th className="team-col-pts">Pts</th>}
                                <th className="team-col-name">Pokémon</th>
                                <th className="team-col-types">Types</th>
                                <th>Games</th>
                                <th>KOs</th>
                                <th>KOs/Game</th>
                                <th>Deaths</th>
                                <th title="KOs per death">K/D</th>
                                <th title="KOs minus deaths">Diff</th>
                              </tr>
                            </thead>
                            <tbody>
                              {picks.map((pick) => {
                                const mon = dex[pick.pokemon]
                                if (!mon) return null
                                const t = totals[pick.pokemon]
                                return (
                                  <tr key={pick.pokemon}>
                                    {!onPoints && (
                                      <td>
                                        <span className={tierClass(pick.tier)}>{pick.tier}</span>
                                      </td>
                                    )}
                                    {onPoints && (
                                      <td className="team-col-pts">
                                        {pick.points ?? <em className="none">—</em>}
                                      </td>
                                    )}
                                    <th scope="row" className="team-col-name">
                                      <PokemonLink id={pick.pokemon} title={mon.name}>
                                        <Sprite pokemon={mon} width={40} height={32} />
                                      </PokemonLink>
                                      <PokemonLink id={pick.pokemon}>{megaParts(mon).name}</PokemonLink>
                                      {megaParts(mon).badge && (
                                        <span className="mega-badge">{megaParts(mon).badge}</span>
                                      )}
                                    </th>
                                    <td className="team-col-types">
                                      {mon.types.map((ty) => <TypeChip key={ty} type={ty} />)}
                                    </td>
                                    {/* Counts are zero when nothing happened —
                                        that is the answer, not missing data.
                                        The rates are the ones with no answer:
                                        both divide by something that is zero. */}
                                    <td>{t?.gamesPlayed ?? 0}</td>
                                    <td>{t?.kills ?? 0}</td>
                                    <td>{t?.gamesPlayed ? t.killsPerGame.toFixed(2) : '—'}</td>
                                    <td>{t?.deaths ?? 0}</td>
                                    <td>
                                      {!t || (!t.kills && !t.deaths)
                                        ? '—'
                                        : t.kd === Infinity ? '∞' : t.kd.toFixed(2)}
                                    </td>
                                    <td className={t && t.diff > 0 ? 'pos' : t && t.diff < 0 ? 'neg' : ''}>
                                      {t && t.diff > 0 ? `+${t.diff}` : (t?.diff ?? 0)}
                                    </td>
                                  </tr>
                                )
                              })}
                            </tbody>
                            {onPoints && (
                              // The sum is the whole point of a budget, and a
                              // column of costs without one makes the reader
                              // add nine numbers up themselves.
                              <tfoot>
                                <tr>
                                  <td />
                                  <td className="team-col-pts">
                                    {picks.reduce((sum, p) => sum + (p.points ?? 0), 0)}
                                  </td>
                                  <td className="team-col-name">
                                    of {league.meta.pointsBudget} spent
                                  </td>
                                  <td colSpan={7} />
                                </tr>
                              </tfoot>
                            )}
                          </table>
                        )}
                    </td>
                  </tr>
                )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
    </>
  )
}

/**
 * The matches, and the games inside them.
 *
 * A match is a best-of-three, so its 2-1 is a summary of three battles that
 * each had their own story. Any game reported from a replay can be opened to
 * see who knocked out what, and links back to the replay itself.
 *
 * Matches imported from the spreadsheet have no games underneath — the sheet
 * never recorded them — so they render exactly as they always did.
 */
function Matches({ league, dex }: { league: League; dex: Record<string, LeaguePokemon> }) {
  const people = useMemo(() => byId(league.players), [league.players])
  const weeks = useMemo(
    () => [...new Set(league.schedule.map((m) => m.week))].sort((a, b) => a - b),
    [league.schedule],
  )
  /**
   * Weeks the reader has opened. Everything starts folded: a season is eight
   * weeks of five matches, and all of it at once is a wall rather than a page.
   */
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [editing, setEditing] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [scheduleError, setScheduleError] = useState<string | null>(null)
  /** The fixture being built, per week. */
  const [adding, setAdding] = useState<Record<number, { a: string[]; b: string[] }>>({})
  // The spreadsheet season is read at its source, so there is nothing to edit.
  const editable = currentSeason().source === 'database'

  /**
   * The per-Pokémon lines for a match that has no games under it.
   *
   * Matches imported from the spreadsheet only ever recorded series totals —
   * one set of numbers covering all two or three games — so they cannot be
   * split into games without inventing them. They are shown as one row for the
   * match instead, and said to be that.
   *
   * `matchStats` and `schedule` describe the same matches in the same order,
   * which is how the importer joins them.
   */
  const statsFor = useMemo(() => {
    const map = new Map<Match, MatchStat | undefined>()
    league.schedule.forEach((m, i) => map.set(m, league.matchStats?.[i]))
    return map
  }, [league.schedule, league.matchStats])
  const label = (ids: string[]) => ids.map((p) => people[p]?.name ?? p).join(' + ')
  const toggle = (w: number) => setOpen((prev) => {
    const next = new Set(prev)
    if (!next.delete(w)) next.add(w)
    return next
  })

  const refresh = () => reloadSeason(currentSeason().id)

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setScheduleError(null)
    try {
      await action()
      await refresh()
    } catch (e) {
      setScheduleError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const played = league.schedule.filter((m) => m.scoreA !== null).length
  const total = league.schedule.length
  /** A new week goes after the last one, which is where a season grows. */
  const nextWeek = weeks.length ? Math.max(...weeks) + 1 : 1

  return (
    <div className="schedule">
      <div className="matches-head">
        <div className="season-progress">
          {/* Counted from the weeks that exist rather than the season's stated
              length: a week is real once it has a fixture in it. */}
          <span className="season-length">
            {weeks.length} week{weeks.length === 1 ? '' : 's'}
          </span>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: total ? `${Math.round((played / total) * 100)}%` : '0%' }}
            />
          </div>
          <span className="progress-label">
            {played} of {total} matches played
          </span>
        </div>

        {editable && (
          <div className="matches-actions">
            {editing ? (
              <button type="button" className="record-btn is-done" onClick={() => setEditing(false)}>
                Done
              </button>
            ) : (
              <button type="button" className="record-btn" onClick={() => setAsking((v) => !v)}>
                Edit match schedule
              </button>
            )}
          </div>
        )}
      </div>

      {asking && !editing && (
        <PassphraseModal
          title="Edit the schedule"
          note="Adding a fixture is harmless. Removing one takes its games and its results with it, which is why this is asked for."
          action="Edit schedule"
          onClose={() => setAsking(false)}
          onConfirm={async (entered) => {
            if (!await unlock(entered)) throw new Error('That passphrase is not right.')
            setPassphrase(entered)
            setEditing(true)
            setAsking(false)
          }}
        />
      )}
      {scheduleError && <p className="report-error">{scheduleError}</p>}

      {editing && (
        <div className="week-add">
          <button
            type="button" disabled={busy}
            onClick={() => setOpen((prev) => new Set([...prev, nextWeek]))}
          >
            Add week {nextWeek}
          </button>
          <span className="panel-note">
            A week exists once it has a match in it.
          </span>
        </div>
      )}

      {[...new Set([...weeks, ...(editing ? [...open].filter((w) => !weeks.includes(w)) : [])])]
        .sort((a, b) => a - b).map((w) => {
        const isOpen = open.has(w)
        const inWeek = league.schedule.filter((m) => m.week === w)
        const done = inWeek.filter((m) => m.scoreA !== null).length
        const draft = adding[w] ?? { a: [], b: [] }
        const taken = new Set([...draft.a, ...draft.b])
        return (
        <section key={w} className={`panel week-panel${isOpen ? '' : ' is-shut'}`}>
          <button
            type="button"
            className="week-head"
            aria-expanded={isOpen}
            onClick={() => toggle(w)}
          >
            <span className="week-caret" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
            <span className="week-name">Week {w}</span>
            <span className={`week-count${done === inWeek.length && inWeek.length ? ' is-done' : ''}`}>
              {done}/{inWeek.length} matches completed
            </span>
          </button>
          {isOpen && editing && (
            <div className="week-edit">
              <div className="fixture-build">
                {(['a', 'b'] as const).map((side) => (
                  <span key={side} className="fixture-pick">
                    {draft[side].map((id) => (
                      <button
                        key={id} type="button" className="fixture-chip"
                        title="Remove from this side"
                        onClick={() => setAdding({
                          ...adding,
                          [w]: { ...draft, [side]: draft[side].filter((x) => x !== id) },
                        })}
                      >
                        {people[id]?.name ?? id} ✕
                      </button>
                    ))}
                    <select
                      value=""
                      aria-label={side === 'a' ? 'Add to the first side' : 'Add to the second side'}
                      onChange={(e) => {
                        if (!e.target.value) return
                        setAdding({
                          ...adding,
                          [w]: { ...draft, [side]: [...draft[side], e.target.value] },
                        })
                      }}
                    >
                      <option value="">{side === 'a' ? '+ player' : '+ player'}</option>
                      {league.players.filter((p) => !taken.has(p.id)).map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    {side === 'a' && <em>vs</em>}
                  </span>
                ))}
                <button
                  type="button" className="fixture-add"
                  disabled={busy || !draft.a.length || !draft.b.length}
                  onClick={() => run(async () => {
                    await scheduleMatch(passphrase, w, draft.a, draft.b)
                    setAdding({ ...adding, [w]: { a: [], b: [] } })
                  })}
                >
                  Add match
                </button>
              </div>
              {inWeek.length > 0 && (
                <button
                  type="button" className="week-remove" disabled={busy}
                  title={`Remove all ${inWeek.length} matches in week ${w}`}
                  onClick={() => run(() => removeWeek(passphrase, w))}
                >
                  Remove week {w}
                </button>
              )}
            </div>
          )}
          {isOpen && (
          <ul className="match-list">
            {inWeek.map((m, i) => {
              const done = m.scoreA !== null && m.scoreB !== null
              // Outline the result: green on the winner, red on the loser.
              const cls = (isA: boolean) => {
                if (!done) return 'side'
                if (m.scoreA === m.scoreB) return 'side drew'
                const won = isA ? m.scoreA! > m.scoreB! : m.scoreB! > m.scoreA!
                return `side ${won ? 'won' : 'lost'}`
              }
              const games = m.games ? [...m.games].sort((x, y) => x.number - y.number) : []
              /*
               * Whether the games are worth a row each.
               *
               * A match reported from a replay knows who knocked out what in
               * each game. An archived one knows the link to each game and the
               * totals for the match, and nothing in between — so its games
               * are a set of links rather than three rows of empty boxes.
               */
              const perGame = games.some((g) => g.a.length + g.b.length > 0)
              const series = perGame ? null : seriesLines(statsFor.get(m))
              /*
               * An archive is a finished record, so a fixture with no replay
               * link is a link nobody kept, not a match nobody played — and
               * most of them have none: fifteen of Season 1's twenty-four, and
               * every one of Season 4's. Saying so is the point. A fixture
               * whose sheet row was never filled in rendered nothing at all
               * here, which read as "this never happened" even when its
               * replays were sitting in the archive unlinked.
               *
               * A season still being played says nothing, because there the
               * missing link really can mean the match is still to come.
               */
              const archived = !editable
              return (
                <li key={i} className={`match-card${perGame ? ' has-games' : ''}`}>
                  <h4 className="match-title">
                    Match {i + 1}
                    {editing && m.id != null && (
                      <button
                        type="button" className="match-remove" disabled={busy}
                        title="Remove this match"
                        onClick={() => run(() => unscheduleMatch(passphrase, m.id!))}
                      >
                        Remove
                      </button>
                    )}
                  </h4>
                  <div className="match-row">
                    <span className={cls(true)}>{label(m.a)}</span>
                    {/* A forfeit's score is only there so the standings know
                        who won; printing 1 – 0 would read as a game somebody
                        played. */}
                    <span className={`score${m.forfeit ? ' is-dq' : ''}`}>
                      {m.forfeit ? 'DQ' : done ? `${m.scoreA} – ${m.scoreB}` : 'vs'}
                    </span>
                    <span className={cls(false)}>{label(m.b)}</span>
                  </div>

                  {perGame && games.map((g) => (
                    <div key={g.number} className="game-row">
                      <GameTeam lines={g.a} dex={dex} align="left" won={g.winner === 'a'} />
                      <span className="game-label">
                        {g.replayUrl ? (
                          <a
                            className="game-pill"
                            href={g.replayUrl}
                            target="_blank"
                            rel="noreferrer noopener"
                            title="Watch this game on Pokémon Showdown"
                          >
                            Game {g.number}<span className="game-arrow" aria-hidden="true">↗</span>
                          </a>
                        ) : (
                          <span className="game-pill is-plain">Game {g.number}</span>
                        )}
                      </span>
                      <GameTeam lines={g.b} dex={dex} align="right" won={g.winner === 'b'} />
                    </div>
                  ))}

                  {/* No game-by-game record, but the match's own totals are
                      known — and for an archived season, so are the links to
                      the games themselves. Without either, the row is just the
                      replays, or the word that there are none. */}
                  {/* Everything the replays said, behind a toggle: the card
                      above answers who won, which is what most people came
                      for. */}
                  {perGame && (
                    <MatchDetails
                      games={games} dex={dex}
                      aLabel={label(m.a)} bLabel={label(m.b)}
                    />
                  )}

                  {!perGame && (series || archived) && (
                    <div className={`game-row${series ? '' : ' is-bare'}`}>
                      {series && (
                        <GameTeam
                          lines={series.a} dex={dex} align="left"
                          won={m.scoreA !== null && m.scoreB !== null && m.scoreA > m.scoreB}
                        />
                      )}
                      <span className="game-label">
                        {games.length ? games.map((g) => (
                          <a
                            key={g.number}
                            className="game-pill"
                            href={g.replayUrl ?? undefined}
                            target="_blank"
                            rel="noreferrer"
                            title="Watch this game on Pokémon Showdown"
                          >
                            Game {g.number} ↗
                          </a>
                        )) : archived ? (
                          <span
                            className="game-pill is-plain"
                            title="This match has no replay in the league's archive. The totals beside it are what was recorded."
                          >
                            No replay found
                          </span>
                        ) : (
                          <span
                            className="game-pill is-plain"
                            title="Totals for the whole match; the games were not recorded separately"
                          >
                            Match
                          </span>
                        )}
                      </span>
                      {series && (
                        <GameTeam
                          lines={series.b} dex={dex} align="right"
                          won={m.scoreA !== null && m.scoreB !== null && m.scoreB > m.scoreA}
                        />
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          )}
        </section>
        )
      })}
    </div>
  )
}

/**
 * Turns a match's series totals into the same shape a game's lines have.
 *
 * There is no record of who was brought, only of who scored or fainted, so a
 * Pokémon that played the whole series without doing either is counted as
 * benched. Over two or three games that is unlikely but not impossible.
 */
function seriesLines(stat: MatchStat | undefined) {
  if (!stat || (!stat.a.lines.length && !stat.b.lines.length)) return null
  const side = (lines: MatchStat['a']['lines']): GameLine[] =>
    lines.map((l) => ({
      pokemon: l.pokemon, kills: l.kills, deaths: l.deaths,
      brought: Boolean(l.kills || l.deaths),
      // A series total has no record of a revive, or of a move; only a
      // game does. These rows stand in for a season imported without them.
      revived: 0,
      moves: [],
    }))
  return { a: side(stat.a.lines), b: side(stat.b.lines) }
}

/**
 * One side's six Pokémon for one game: the ones brought, a gap, then the bench.
 *
 * A Pokémon that fainted is greyed out, so the state of the team at the end of
 * the game reads at a glance. Brought-but-idle and benched look identical in
 * the numbers — both are 0/0 — which is why the replay's switch-ins are
 * recorded rather than inferred.
 *
 * One brought back by Revival Blessing is drawn once per life: greyed for the
 * knockout it did not stay down from, then again as it finished. Drawn once
 * it would read as having taken one knockout the whole game, which is what
 * its numbers say and not what happened.
 */
function GameTeam({
  lines, dex, align, won,
}: {
  lines: GameLine[]
  dex: Record<string, LeaguePokemon>
  align: 'left' | 'right'
  won: boolean
}) {
  const played = lines.filter((l) => l.brought)
  const bench = lines.filter((l) => !l.brought)
  const mon = (l: GameLine) => {
    const entry = dex[l.pokemon]
    const name = entry?.name ?? l.pokemon
    const lives = (l.revived ?? 0) + 1
    const kos = `${l.kills} KO${l.kills === 1 ? '' : 's'}`
    return (
      <Fragment key={l.pokemon}>
        {Array.from({ length: lives }, (_, i) => {
          // Every life but the last ended in the knockout a revive undid.
          const last = i === lives - 1
          const down = last ? l.deaths > 0 : true
          return (
            <PokemonLink
              key={i}
              id={l.pokemon}
              title={last
                ? `${name} — ${kos}, ${l.deaths ? 'knocked out' : 'survived'}${lives > 1 ? ', revived earlier' : ''}`
                : `${name} — knocked out, then revived`}
            >
              {entry && (
                <Sprite pokemon={entry} className={down ? 'is-fainted' : undefined} width={40} height={33} />
              )}
            </PokemonLink>
          )
        })}
      </Fragment>
    )
  }
  return (
    <div className={`game-team ${align}`}>
      {/* The ones that played are boxed together, in the colour of the result;
          the bench sits outside it. */}
      <span className={`game-brought ${won ? 'won' : 'lost'}`}>{played.map(mon)}</span>
      {bench.length > 0 && <span className="game-bench">{bench.map(mon)}</span>}
    </div>
  )
}

/** Board columns, in display order. `get` returns the value each one sorts on. */
const BOARD_COLUMNS = [
  { key: 'name', label: 'Pokémon', numeric: false },
  { key: 'tier', label: 'Tier', numeric: false },
  // Only on a points season. Beside the tier, because on those seasons the tier
  // is the colour and this is the rule.
  { key: 'points', label: 'Pts', numeric: true },
  { key: 'bst', label: 'BST', numeric: true },
  ...BST_ORDER.map((k) => ({ key: k, label: STAT_LABELS[k], numeric: true })),
  { key: 'draftedBy', label: 'Drafted by', numeric: false },
  { key: 'note', label: 'Note', numeric: false },
] as const

type SortKey = (typeof BOARD_COLUMNS)[number]['key']

/** Draft-board order, best first — matches how the sheet groups its sections. */
const TIER_PILLS = ['Top', 'High', 'Mid', 'Low', 'Banned'] as const

/** The board's resting state: what you can draft, and nothing you cannot. */
/**
 * One filter, one pill: it says what it is showing and a click moves it on.
 *
 * Four pairs of independent toggles could be in sixteen combinations, most of
 * which nobody wants and several of which show nothing at all — Legal and
 * Banned both off was an empty board with two pills lit. A cycle cannot reach
 * those states, takes half the room, and reads as an answer rather than as two
 * questions: the label above says what is being filtered and the pill says
 * what the filter is set to.
 *
 * The first mode is the resting one, so only the others mark themselves.
 */
function ModePill<T extends string>({ label, modes, value, onChange }: {
  label: string
  modes: { key: T; label: string; count?: number }[]
  value: T
  onChange: (value: T) => void
}) {
  const at = Math.max(0, modes.findIndex((m) => m.key === value))
  const now = modes[at]
  const next = modes[(at + 1) % modes.length]
  return (
    <div className="mode-filter">
      <span className="mode-label">{label}</span>
      <button
        type="button"
        className={`pill mode-pill${at > 0 ? ' is-active' : ''}`}
        onClick={() => onChange(next.key)}
        title={`Showing ${now.label}. Click for ${next.label}.`}
      >
        {now.label}{now.count != null && <em>{now.count}</em>}
      </button>
    </div>
  )
}

/**
 * How many rows the board mounts at once.
 *
 * A cap rather than paging: past a few hundred rows the table is being scanned
 * or searched, not read, and the filters above it are the way through. 500
 * clears the 344 a points season can actually draft, so the whole legal board
 * is on the page with nothing cut off.
 */
const BOARD_ROWS = 500

function Board({ league, dex }: { league: League; dex: Record<string, LeaguePokemon> }) {
  const [query, setQuery] = useState('')
  // Empty set means "no filter" rather than "show nothing", so the board starts
  // complete and each pill narrows it.
  const [tiers, setTiers] = useState<Set<string>>(new Set())
  const [avail, setAvail] = useState<'all' | 'available' | 'drafted'>('all')
  /**
   * The one filter that does not start empty.
   *
   * Most of a board can be banned — Season 5 bans 570 of its 914 rows, because
   * the league's list is the pool and everything it does not name comes off —
   * and a board that opens on mostly-unpickable rows answers the wrong
   * question. What people come here to see is what they can draft, so that is
   * what it opens on, and the Banned pill puts the rest back.
   *
   * Both pills on means the same as neither, the way Available and Drafted
   * already work: two halves selected is the whole board.
   */
  const [legality, setLegality] = useState<'legal' | 'banned' | 'all'>('legal')
  /**
   * Megas against everything else.
   *
   * Season 5 drafts a Mega apart from the Pokémon it evolves from, so they are
   * 93 entries of their own spread through the board rather than a tier you can
   * sort to. Empty is no filter, the way Available and Drafted work — this one
   * is a question you ask, not the shape the board rests in.
   */
  const [megas, setMegas] = useState<'all' | 'mega' | 'plain'>('all')
  /**
   * The dex's own search, over this board.
   *
   * Types, ability, move and stats — the questions the bar above cannot ask.
   * Behind a toggle because they are a second row of controls on a bar that is
   * already pinned to the top of a nine-hundred-row board, and most visits
   * want the search box and the pills and nothing else.
   *
   * Shared with the dex rather than rebuilt: one filter, asked of all 1,379
   * Pokemon there and of one season's board here.
   */
  const [advanced, setAdvanced] = useState(false)
  const adv = useAdvanced('board')
  /**
   * How tall the pinned filters are, so the table's header can pin under them.
   *
   * Measured rather than assumed because it changes: the advanced row doubles
   * it, and the whole lot wraps to three lines on a phone.
   */
  const [barRef, barHeight] = useElementHeight<HTMLDivElement>()
  useEffect(() => {
    document.documentElement.style.setProperty('--board-bar-h', `${barHeight ?? 0}px`)
  }, [barHeight])
  // dir 0 is the board's own order — best tier first, strongest within it —
  // rather than "unsorted". It is what the board looks like before anyone
  // touches a column, so no column is marked as doing it.
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 | 0 }>({ key: 'tier', dir: 0 })

  /** A cost column only means something where costs are what limit a team. */
  const onPoints = league.meta.pointsBudget != null
  // On a points season the cost is the whole ranking, so the tier goes: it is
  // not a second opinion to weigh, it is the thing points replaced. `Banned`
  // still lives in the column underneath — it is what stops a pick — and shows
  // as a badge on the row instead.
  const columns = useMemo(
    () => BOARD_COLUMNS.filter((c) => (c.key === 'points' ? onPoints : c.key !== 'tier' || !onPoints)),
    [onPoints],
  )

  const toggleSort = (key: SortKey) =>
    setSort((prev) => {
      // Numbers are most useful highest-first; text reads better A–Z.
      const first: 1 | -1 = BOARD_COLUMNS.find((c) => c.key === key)?.numeric ? -1 : 1
      if (prev.key !== key) return { key, dir: first }
      if (prev.dir === first) return { key, dir: (first === 1 ? -1 : 1) as 1 | -1 }
      if (prev.dir !== 0) return { key, dir: 0 }
      return { key, dir: first }
    })

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = Object.entries(league.board)
      .filter(([id, e]) => {
        if (tiers.size && !tiers.has(e.tier)) return false
        if (legality !== 'all' && (e.tier === 'Banned' ? 'banned' : 'legal') !== legality) return false
        if (megas !== 'all' && (isMega(dex[id]) ? 'mega' : 'plain') !== megas) return false
        if (avail !== 'all' && (e.draftedBy ? 'drafted' : 'available') !== avail) return false
        // Whether or not the row is open. Folding it away is about screen
        // space, not about the search — a board that silently widened when you
        // collapsed the panel would be a different answer to the same question.
        // The ON beside the toggle is what says a closed row is still working.
        if (dex[id] && !adv.matches(id, dex[id])) return false
        if (!q) return true
        return e.name.toLowerCase().includes(q) || dex[id]?.types.some((t) => t.toLowerCase() === q)
      })
      .map(([id, e]) => ({ id, entry: e, mon: dex[id] }))

    const { key, dir } = sort
    // Dearest first where points are the ranking; best tier first where they
    // are not. Either way it is "strongest at the top" in that season's terms.
    const byBoardOrder = (a: typeof list[number], b: typeof list[number]) =>
      (onPoints
        ? (b.entry.points ?? -1) - (a.entry.points ?? -1)
        : byTier(a.entry.tier, b.entry.tier))
      || (b.mon?.bst ?? 0) - (a.mon?.bst ?? 0)
      || a.entry.name.localeCompare(b.entry.name)
    if (!dir) return list.sort(byBoardOrder)
    return list.sort((a, b) => {
      // Within a tier the strongest first, and that tiebreak keeps its own
      // direction — flipping the tier order should not also flip BST.
      if (key === 'tier') {
        return byTier(a.entry.tier, b.entry.tier) * dir
          || (b.mon?.bst ?? 0) - (a.mon?.bst ?? 0)
      }
      if (key === 'points') {
        // Priceless is not free: a Banned Pokemon has no cost because it cannot
        // be drafted at all, so it sorts to the end either way.
        const av = a.entry.points, bv = b.entry.points
        if ((av == null) !== (bv == null)) return av == null ? 1 : -1
        return ((av ?? 0) - (bv ?? 0)) * dir || a.entry.name.localeCompare(b.entry.name)
      }
      if (key === 'bst') return ((a.mon?.bst ?? 0) - (b.mon?.bst ?? 0)) * dir
      if (key === 'name') return a.entry.name.localeCompare(b.entry.name) * dir
      if (key === 'draftedBy' || key === 'note') {
        // Empty cells sort last regardless of direction; they carry no signal.
        const av = a.entry[key] ?? '', bv = b.entry[key] ?? ''
        if (!av !== !bv) return av ? -1 : 1
        return av.localeCompare(bv) * dir
      }
      return ((a.mon?.baseStats[key] ?? 0) - (b.mon?.baseStats[key] ?? 0)) * dir
    })
  }, [league.board, dex, query, tiers, legality, megas, avail, sort, onPoints, adv])

  const counts = useMemo(() => {
    const c: Record<string, number> = {
      available: 0, drafted: 0, legal: 0, banned: 0, mega: 0, plain: 0,
    }
    for (const [id, e] of Object.entries(league.board)) {
      c[e.tier] = (c[e.tier] ?? 0) + 1
      c[e.draftedBy ? 'drafted' : 'available']++
      // Lower-case keys, so they cannot collide with the `Banned` tier's own.
      c[e.tier === 'Banned' ? 'banned' : 'legal']++
      c[isMega(dex[id]) ? 'mega' : 'plain']++
    }
    return c
  }, [league.board, dex])

  return (
    <>
      {/* Everything that narrows the board, pinned together. The advanced row
          is part of the same search as the bar under it, so it stays with it
          rather than scrolling away and leaving a board filtered by controls
          nobody can see. */}
      <div className="board-bar" ref={barRef}>
      {advanced && (
        <div className="filters board-advanced">
          {adv.controls}
          {adv.pending.length > 0 && (
            <p className="panel-note">Loading {adv.pending.join(', ')}…</p>
          )}
        </div>
      )}
      {/* Search and its filters share one row, so the whole control set reads
          left to right instead of stacking. */}
      <div className="board-controls">
        <input
          type="search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Search the board…" aria-label="Search draft board"
        />
        {/* Beside the search it extends, rather than out among the filters:
            it is more of the same question, and the filters are a different
            one. Styled apart from them for the same reason — it opens a panel
            where they each set a value. Marked when something in there is
            narrowing the board, because the row can be closed over a filter
            that is still on. */}
        <button
          type="button"
          className={`board-advanced-toggle${advanced ? ' is-open' : ''}${adv.active ? ' is-on' : ''}`}
          aria-pressed={advanced}
          aria-expanded={advanced}
          onClick={() => setAdvanced((v) => !v)}
        >
          <span className="chev" aria-hidden="true">{advanced ? '▾' : '▸'}</span>
          Advanced{adv.active && <em>on</em>}
        </button>
        <span className="pill-divider" aria-hidden="true" />
        {/* One tier at a time, or all of them. Five toggles that could be in
            any combination made a board nobody could describe; a tier is the
            thing people actually want to look at.

            Gone on a points season, which has no tiers to filter by. Sorting
            the Pts column is what narrows the board there. */}
        {!onPoints && (
          <div className="mode-filter">
            <span className="mode-label">Tier</span>
            <DropPicker
              className="tier-picker"
              ariaLabel="Filter by draft tier"
              items={[
                { id: '', label: 'All tiers', note: `${Object.keys(league.board).length} Pokémon` },
                ...TIER_PILLS.map((t) => ({
                  id: t, label: t, note: `${counts[t] ?? 0} Pokémon`,
                })),
              ]}
              value={[...tiers][0] ?? ''}
              onPick={(item) => setTiers(item.id ? new Set([item.id]) : new Set())}
            />
          </div>
        )}
        {/* What you may draft, against what the league has taken off the table.
            A banned row is kept on the board rather than removed so a search
            for it answers "you cannot have that" instead of returning nothing,
            and this is the same answer given up front for the whole board.

            Legal first, and not All, because most of a board can be banned —
            Season 5 bans 570 of its 914 rows — and a board that opens on
            mostly-unpickable rows answers the wrong question. */}
        <ModePill
          label="Legality" value={legality} onChange={setLegality}
          modes={[
            { key: 'legal', label: 'Legal', count: counts.legal },
            { key: 'banned', label: 'Banned', count: counts.banned },
            { key: 'all', label: 'All', count: counts.legal + counts.banned },
          ]}
        />
        {/* A Mega is not a tier and never appears in `board.tier`, so nothing
            else on this row can single them out. */}
        <ModePill
          label="Megas" value={megas} onChange={setMegas}
          modes={[
            { key: 'all', label: 'All' },
            { key: 'mega', label: 'Megas only', count: counts.mega },
            { key: 'plain', label: 'Non-Megas', count: counts.plain },
          ]}
        />
        <ModePill
          label="Status" value={avail} onChange={setAvail}
          modes={[
            { key: 'all', label: 'All' },
            { key: 'available', label: 'Available', count: counts.available },
            { key: 'drafted', label: 'Drafted', count: counts.drafted },
          ]}
        />
        {/* Clear puts the board back to how it opens rather than to nothing
            filtered: legal-only is the resting state, not something chosen, so
            it is neither a reason to offer Clear nor something Clear undoes. */}
        {(tiers.size > 0 || avail !== 'all' || megas !== 'all' || legality !== 'legal' || adv.active) && (
          <button
            type="button" className="pill pill-clear"
            onClick={() => {
              setTiers(new Set()); setAvail('all'); setMegas('all'); setLegality('legal')
              adv.reset()
            }}
          >
            Clear
          </button>
        )}
        {/* Explains the row colouring in the table below. */}
        <dl className="board-key">
          <div><dt className="swatch-open" /><dd>available</dd></div>
          <div><dt className="swatch-taken" /><dd>taken</dd></div>
        </dl>
        <span className="count">{rows.length} shown</span>
        {/* Opening and closing the draft used to sit here too. It belongs
            beside the "draft mode enabled" marker in the bar above, which is
            the thing it turns on and off — and this row is filters. */}
      </div>
      </div>

      <section className="panel">
        <div className="table-scroll board-scroll">
          <table className="stat-table board-table">
            <thead>
              <tr>
                {columns.map((c) => {
                  const active = sort.key === c.key && sort.dir !== 0
                  return (
                    <th
                      key={c.key}
                      className={`sortable${c.key === 'name' ? ' col-name' : ''}${c.key === 'draftedBy' || c.key === 'note' ? ' col-abil' : ''}${active ? ' is-sorted' : ''}`}
                      aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                    >
                      <button type="button" onClick={() => toggleSort(c.key)} title="Click to cycle ascending, descending, off">
                        {c.label}
                        <span className="sort-arrow">{active ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, BOARD_ROWS).map(({ id, entry, mon }) => (
                <tr key={id} className={entry.draftedBy ? 'row-taken' : 'row-open'}>
                  <th scope="row" className="col-name">
                    {mon && (
                      <PokemonLink id={id} title={entry.name}>
                        <Sprite pokemon={mon} width={40} height={32} />
                      </PokemonLink>
                    )}
                    <span>
                      {/* Season 5 drafts a Mega apart from what it evolves
                          from, so the board holds both. The badge carries the
                          forme so the name does not have to say it twice.

                          Its own row, because the cell stacks its children —
                          left alone the badge would sit on a line of its own
                          between the name and the types. */}
                      <span className="pick-name-row">
                        <PokemonLink id={id} className="pick-name">
                          {mon ? megaParts(mon).name : entry.name}
                        </PokemonLink>
                        {mon && megaParts(mon).badge && (
                          <span className="mega-badge">{megaParts(mon).badge}</span>
                        )}
                      </span>
                      {mon && (
                        <span className="row-types">
                          {mon.types.map((t) => <TypeChip key={t} type={t} />)}
                        </span>
                      )}
                    </span>
                  </th>
                  {!onPoints && (
                    <td><span className={tierClass(entry.tier)}>{entry.tier}</span></td>
                  )}
                  {onPoints && (
                    <td className="board-points">
                      {entry.tier === 'Banned'
                        ? <span className="banned-badge">Banned</span>
                        : entry.points ?? <em className="none">—</em>}
                    </td>
                  )}
                  <td>{mon?.bst ?? '—'}</td>
                  {BST_ORDER.map((k) => <td key={k}>{mon?.baseStats[k] ?? '—'}</td>)}
                  <td className="col-abil">{entry.draftedBy ?? <em className="none">available</em>}</td>
                  <td className="col-abil">{entry.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length > BOARD_ROWS && (
          <p className="panel-note">
            Showing the first {BOARD_ROWS} of {rows.length}. Narrow your search to see more.
          </p>
        )}
      </section>
    </>
  )
}
