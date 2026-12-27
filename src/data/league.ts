/** Shapes produced by scripts/import-league.mjs from the master spreadsheet. */
import { toId } from './load'
import { onWrite, setDbSeason } from './supabase'
import type { BaseStats, Pokemon, PokemonDex } from './types'

export type DraftTier = 'Banned' | 'Top' | 'High' | 'Mid' | 'Low'

/** Board order, worst to best, for sorting and color ramps. */
export const TIER_ORDER: DraftTier[] = ['Low', 'Mid', 'High', 'Top', 'Banned']

export interface LeagueMeta {
  name: string | null
  regulation: string | null
  format: string | null
  weeks: number | null
  picksPerPlayer: number | null
  seriesLength: string | null
  /** Max picks allowed from each tier, e.g. { Top: 2, High: 2, Mid: 2, Low: 1 }. */
  /**
   * How many of each a team may hold. Keyed by tier, plus `Mega` — which is not
   * a tier and never appears in `board.tier`, but is capped the same way: a
   * Mega carries its own tier and counts against this as well.
   */
  tierLimits: Partial<Record<DraftTier | 'Mega', number>>
  /**
   * What a coach may spend in total. Null for a season drafted on tier counts
   * rather than a budget, which is every season before Season 5.
   */
  pointsBudget: number | null
}

export interface Player {
  id: string
  seed: number
  name: string
  /** Null when the player has not named their team yet. */
  team: string | null
  /**
   * Where they pick in the snake draft, drawn at random when it opened. Null
   * before a draft has ever been opened, and on a season read from the sheet.
   */
  draftOrder?: number | null
}

export interface BoardEntry {
  name: string
  tier: DraftTier
  note: string | null
  draftedBy: string | null
  /** What it costs to draft. Null on a season not drafted on points. */
  points?: number | null
  /** Present when the sheet lists stats; these override the Showdown dex. */
  baseStats?: BaseStats
  bst?: number | null
}

export interface RosterPick {
  /** Dex id, joinable against pokemon.json. */
  pokemon: string
  tier: DraftTier
  /**
   * What was paid, at the time it was drafted — not what the board asks now.
   * Re-pricing is a decision about future picks, not a rewrite of settled ones.
   */
  points?: number | null
}

export interface DraftPick {
  round: number
  pick: number
  player: string
  pokemon: string
  tier: DraftTier
}

/** One 2v2 partner match: two players per side. */
/** One Pokémon's line in one game. */
export interface GameLine {
  pokemon: string
  kills: number
  deaths: number
  /** Whether it was sent out: six are previewed, four are usually played. */
  brought: boolean
  /**
   * How many times it was brought back after fainting — Revival Blessing, and
   * nothing else. Nearly always 0, and 0 for anything recorded before the
   * column existed, which is indistinguishable from a game with no revive
   * because a game with no revive is overwhelmingly the likely one.
   */
  revived: number
  /**
   * What it clicked in this game, and what came of it.
   *
   * Empty for anything reported before the reader started keeping moves,
   * which is indistinguishable from a Pokémon that never moved — so the
   * match view says "no move record" for a game where nothing has any,
   * rather than drawing a table of blanks.
   */
  moves: MoveTally[]
}

/** One move a Pokémon used in one game. */
export interface MoveTally {
  name: string
  used: number
  kos: number
  /** Percentage points of the other side's health, added across targets. */
  damage: number
  /**
   * Accuracy checks it made, per target — not the same as `used`, since a
   * Protect or an immunity stops a move before it ever rolls. Zero on
   * anything recorded before the reader started counting them.
   */
  rolls: number
  /** How many of those rolls missed. */
  misses: number
  /**
   * The hits the odds said to expect over those rolls.
   *
   * Added up one roll at a time, because the odds are not the same twice:
   * a Hurricane in rain cannot miss and the same Hurricane in sun is a
   * coin flip. Only the battle knows which it was, so only the reader can
   * work it out.
   */
  expHits: number
  /** Hits where a critical hit was possible at all. */
  critRolls: number
  /** Critical hits it landed. */
  crits: number
  /** The critical hits those rolls were worth. */
  expCrits: number
  /** Hits where its extra effect had somewhere to land. */
  procRolls: number
  /** Times that effect fired — a burn, a flinch, a stat drop. */
  procs: number
  /** The effects those rolls were worth. */
  expProcs: number
}

/**
 * A single game inside a match.
 *
 * Only present for matches reported from replays. A season imported from the
 * spreadsheet knows its series scores and nothing about the games underneath,
 * so this is empty there rather than wrong.
 */
export interface Game {
  number: number
  /** Which side of the *match* won, not which side of the Showdown log. */
  winner: 'a' | 'b' | null
  replayUrl: string | null
  survivors: number | null
  a: GameLine[]
  b: GameLine[]
}

export interface Match {
  /**
   * The database row, when there is one. Absent for a season read from the
   * spreadsheet, which has no ids — and which is why removing a fixture is
   * only offered where one exists.
   */
  id?: number
  week: number
  match: string | number
  a: string[]
  b: string[]
  scoreA: number | null
  scoreB: number | null
  /**
   * Won by disqualification, with no games played. The score still says who
   * won, because the standings read it; nothing else should print it.
   */
  forfeit?: boolean
  games?: Game[]
}

export interface Standing {
  rank: number
  player: string
  name: string
  team: string | null
  wins: number
  losses: number
  gamesWon: number
  gamesLost: number
  monDiff: number
  points: number
  /**
   * Podium finishes across every season. Only the all-time table has any — a
   * single season's table is already about the season it would be counting.
   */
  medals?: Medals
}

export interface Medals {
  gold: number
  silver: number
  bronze: number
}

export const medalCount = (m: Medals | undefined) =>
  (m ? m.gold + m.silver + m.bronze : 0)

export interface RuleSection {
  heading: string
  items: { label: string; text: string }[]
  /** Callouts that belong to the section but have no label/value split. */
  notes: string[]
}

export interface Rulebook {
  title: string | null
  subtitle: string | null
  footer: string | null
  sections: RuleSection[]
}

/** One Pokémon's line in a match: what it brought down and what it lost. */
export interface MatchLine {
  pokemon: string
  kills: number
  deaths: number
}

export interface MatchSide {
  /** Raw pair label from the sheet, e.g. "Pr3dixtion / Kaleb Clark". */
  team: string
  result: string | null
  score: number | null
  lines: MatchLine[]
}

export interface MatchStat {
  week: number
  a: MatchSide
  b: MatchSide
}

/** The sheet's own per-Pokémon totals, which are still being filled in. */
export interface PokemonStat {
  player: string
  gamesPlayed: number
  kills: number
  deaths: number
}

/** Totals derived from the match log, which is the complete record. */
export interface PokemonTotals {
  pokemon: string
  gamesPlayed: number
  kills: number
  deaths: number
  diff: number
  /** KOs per game — the rate behind the total, and the sort tiebreaker. */
  killsPerGame: number
  /**
   * KOs per death. `Infinity` for a Pokémon that has never fainted, which is
   * the honest value and sorts it above everything with a finite ratio; the
   * table shows that as ∞ rather than a number.
   */
  kd: number
}

/**
 * One of the league's awards, as written in the sheet's MVP Race tab.
 *
 * The numbers behind each award differ — "most kills" and "best ratio" are not
 * argued from the same figures — so the columns come along with the winners
 * rather than being fixed here.
 */
export interface Award {
  title: string
  blurb: string | null
  columns: string[]
  winners: {
    /** "First", "Second", "Third" — several can share a place. */
    place: string
    pokemon: string
    /** As the sheet writes it: "Justin / Numeral". A caption, not a join. */
    coach: string
    values: (number | string | null)[]
  }[]
}

/**
 * How a season actually ended, where it ended with a playoff.
 *
 * A regular season decides who is good and a postseason decides who won, and
 * the site was showing the first under the heading of the second — Season 2's
 * table had Hunter on top of a season Sean won. `placement` covers only the
 * coaches who reached the playoffs; everybody else keeps the order the regular
 * season put them in.
 *
 * Written by `scripts/import-postseason.mjs` out of the league's archive
 * document, which says who the champion was and links the replays the rest is
 * read from.
 */
export interface Postseason {
  /** The player id the archive names as champion. */
  champion: string | null
  matches: {
    round: string | null
    a: string | null
    b: string | null
    scoreA: number
    scoreB: number
    /** Null for a series whose replays do not settle it. */
    winner: string | null
    replays: string[]
  }[]
  /**
   * Player id to finishing position, 1 first. Playoff coaches only. Absent on
   * the all-time table, which has records from every bracket but no bracket of
   * its own to finish in.
   */
  placement?: Record<string, number>
  /**
   * One per series, in the shape the stats views already read.
   *
   * A coach's table stays the regular season, because that is the season they
   * played to get there and mixing seven playoff matches into it would flatter
   * whoever went furthest twice over. A Pokemon's does not: a knockout in a
   * final is a knockout, and there is no reason for the board to forget it.
   */
  matchStats: MatchStat[]
}

export interface League {
  meta: LeagueMeta
  players: Player[]
  board: Record<string, BoardEntry>
  rosters: Record<string, RosterPick[]>
  draft: DraftPick[]
  schedule: Match[]
  standings: Standing[]
  rules?: Rulebook
  matchStats?: MatchStat[]
  pokemonStats?: Record<string, PokemonStat>
  /** Only ever from the spreadsheet: a league writes its own awards. */
  awards?: Award[]
  /** Absent on a season still being played, and on one that had no playoffs. */
  postseason?: Postseason
}

/**
 * The seasons the site can show.
 *
 * `sheet` reads the JSON built from the spreadsheet, with a live read of the
 * sheet on top. `database` reads Supabase, where editing happens on the site.
 * Views never learn which they are looking at — switching republishes through
 * the same channel a refresh uses, so everything re-renders as it already does.
 */
export interface Season {
  id: string
  label: string
  /**
   * Where the season is read from. `sheet` is a file in the build, `database`
   * is Supabase, and `all-time` is neither — it is every other season added
   * together, read from wherever each of them lives.
   */
  source: 'sheet' | 'database' | 'all-time'
  /**
   * The file in the build this season is served from, for the ones that are
   * records rather than live. Season 4's is `league.json` because it was the
   * only one when it was written.
   */
  file?: string
}

/**
 * The seasons the site offers, newest first. Which one it opens on is
 * `OPENS_ON`, below.
 *
 * The Test Season is no longer among them. It was Season 4 imported into the
 * database to build the database-backed half of the site against real data, and
 * it did that job; with Season 5 live and being drafted, a second copy of a
 * finished season is a thing to pick by mistake rather than a thing to use.
 *
 * Taken off the list and not deleted. Its rows are still there, and `seasons`
 * is the table every other one cascades from — a single DELETE against it took
 * 2,925 rows across eleven tables in August, which is why it now has no delete
 * policy and why `supabase/README.md` says there must never be a
 * `delete_season`. Putting it back is this line again.
 *
 * Season 6 is Regulation M-D: migration 0034 makes the row and
 * `scripts/seed-season-6.mjs` fills in its board. It is listed before either
 * has to have run, and reads as an empty league until they have.
 */
export const SEASONS: Season[] = [
  { id: 'mega-md', label: 'Season 6', source: 'database' },
  { id: 'mega-mc', label: 'Season 5', source: 'database' },
  { id: 'season-4', label: 'Season 4', source: 'sheet', file: 'league.json' },
  { id: 'season-3', label: 'Season 3', source: 'sheet', file: 'season-3.json' },
  { id: 'season-2', label: 'Season 2', source: 'sheet', file: 'season-2.json' },
  { id: 'season-1', label: 'Season 1', source: 'sheet', file: 'season-1.json' },
  { id: 'all-time', label: 'All Time', source: 'all-time' },
]

/** How a season is written in the all-time table's Seasons column. */
const shortLabel = (s: Season) => s.label.replace(/^Season (\d+)$/, 'S$1')

const SEASON_KEY = 'league:season'

/**
 * The season a first visit lands on, which is not always the newest.
 *
 * Season 6 exists so that people can be added to it, and until they have been
 * it is a board and nothing else: no coaches, no draft, no matches. Season 5 is
 * where the league still is — its last match was unplayed when this was
 * written — so that is what somebody arriving with no saved choice is shown.
 * The picker still lists Season 6 first, and anyone who picks it stays on it.
 *
 * Point this at `mega-md` when Season 6 is the one people come for.
 */
const OPENS_ON = 'mega-mc'

const firstSeason = () => SEASONS.find((s) => s.id === OPENS_ON) ?? SEASONS[0]

function storedSeason(): Season {
  try {
    const id = localStorage.getItem(SEASON_KEY)
    const saved = SEASONS.find((s) => s.id === id)
    if (saved) return saved
    // A season that is not offered any more — anyone who was last looking at
    // the Test Season has one of these. Cleared rather than left to sit there
    // naming something the picker cannot show.
    if (id) localStorage.removeItem(SEASON_KEY)
    return firstSeason()
  } catch {
    return firstSeason()
  }
}

let season: Season = storedSeason()

export const currentSeason = () => season

/**
 * Tells the database layer which season it is reading and writing.
 *
 * Kept in step in one place rather than at each call site: a season the site is
 * showing but the database has not been told about would read one season's
 * standings while saving into another's, and nothing on screen would say so.
 * The spreadsheet season names no database rows, so it is passed as null and
 * the database layer falls back.
 */
function tellDatabase(s: Season) {
  setDbSeason(s.source === 'database' ? s.id : null)
}

tellDatabase(season)

let pending: Promise<League> | null = null
const listeners = new Set<(l: League) => void>()

/**
 * When the data in hand was produced. Taken from league.json's Last-Modified
 * rather than stamped into the file itself — a timestamp inside the JSON would
 * change on every import, and the sync workflow only commits when the data
 * actually differs.
 */
let dataTimestamp: Date | null = null

export const leagueTimestamp = () => dataTimestamp

/**
 * A refresh saved by an older build, left behind in browsers that visited
 * before Season 4 was frozen. Nothing writes one now and nothing reads one, so
 * the only thing left to do with it is stop it sitting there — it is a whole
 * league's JSON, and a big one against a 5MB quota.
 */
function dropStaleRefresh() {
  try { localStorage.removeItem('league:refreshed') } catch { /* nothing to clean up */ }
}

/**
 * Season 4, as it finished.
 *
 * It used to be the spreadsheet's latest word: read live on every visit, with a
 * copy of the last read saved over the file the site shipped with. The season
 * is over, so there is no later word to wait for. The record is the JSON in the
 * build, it does not change, and nothing reaches out to Google to ask whether
 * it has.
 */
async function loadShipped(from: Season): Promise<League> {
  dropStaleRefresh()
  const file = from.file ?? 'league.json'
  const res = await fetch(`${import.meta.env.BASE_URL}data/${file}`)
  if (!res.ok) throw new Error(`Failed to load ${file}: HTTP ${res.status}`)
  const modified = res.headers.get('last-modified')
  const builtAt = modified ? new Date(modified) : null
  if (builtAt && !Number.isNaN(builtAt.getTime())) dataTimestamp = builtAt
  return res.json() as Promise<League>
}

/**
 * Every other season, added together.
 *
 * Read the same way each of them is read on its own — the archives from their
 * files, Seasons 5 and 6 from the database — rather than generated into a file
 * of its own, so a match reported this afternoon is in the all-time table this
 * afternoon. Four are static files the browser has usually cached already, and
 * the other two are the round trip any season costs. A season nobody has joined
 * adds nothing: no standings rows, no matches.
 */
async function loadAllTime(): Promise<League> {
  const { combineSeasons } = await import('./allTime')
  const parts = await Promise.all(
    SEASONS.filter((s) => s.source !== 'all-time').map(async (s) => ({
      label: shortLabel(s),
      league: s.source === 'database' ? await loadFromDatabase(s.id) : await loadShipped(s),
    })),
  )
  dataTimestamp = new Date()
  return combineSeasons(parts)
}

const loadFor = (s: Season): Promise<League> =>
  s.source === 'database' ? loadFromDatabase(s.id)
    : s.source === 'all-time' ? loadAllTime()
      : loadShipped(s)

export function loadLeague(): Promise<League> {
  if (!pending) {
    pending = loadFor(season)
    pending.catch(() => { pending = null })
  }
  return pending
}

/** Named rather than assumed, so the all-time table can read Season 5 from a
 *  season that is not it. */
async function loadFromDatabase(seasonId?: string): Promise<League> {
  const { loadLeagueFromSupabase } = await import('./leagueFromSupabase')
  const league = await loadLeagueFromSupabase(seasonId)
  dataTimestamp = new Date()
  return league
}

/**
 * Switches season and republishes, so every view updates in place.
 *
 * A database season is read fresh each time rather than from the saved refresh
 * or the shipped JSON, both of which belong to the spreadsheet season.
 */
export async function setSeason(id: string): Promise<void> {
  const next = SEASONS.find((s) => s.id === id)
  if (!next || next.id === season.id) return
  season = next
  tellDatabase(next)
  try { localStorage.setItem(SEASON_KEY, next.id) } catch { /* private browsing */ }

  pending = null
  try {
    const league = await loadFor(next)
    pending = Promise.resolve(league)
    for (const fn of listeners) fn(league)
  } finally {
  }
}

/**
 * Re-reads the season already showing, for the refresh button and for the
 * automatic re-read below.
 *
 * Two callers asking at once get the same read. The automatic one fires a
 * moment after a write, which is often a moment after a screen has asked for
 * the same thing itself, and two full reads of a league is a second of
 * everything flickering for one set of numbers.
 */
let reloading: { id: string; done: Promise<void> } | null = null
export function reloadSeason(id: string): Promise<void> {
  if (reloading?.id === id) return reloading.done
  const target = SEASONS.find((s) => s.id === id)
  if (!target) return Promise.resolve()
  tellDatabase(target)
  const done = (async () => {
    try {
      const league = await loadFor(target)
      pending = Promise.resolve(league)
      for (const fn of listeners) fn(league)
    } finally {
      reloading = null
    }
  })()
  reloading = { id, done }
  return done
}

/**
 * Anything this browser writes, it re-reads.
 *
 * Every screen used to refresh itself after the actions it knew about, which
 * left the ones it did not know about stale until the page was reloaded — a
 * claim on the draft board updated the board and not the roster beside it.
 * The write layer now says when it has written and this answers, so a screen
 * cannot forget and a new kind of write is covered before anyone adds one.
 *
 * Held a moment first, because a single action can be several writes: a
 * delete stamps the row before removing it, and a burst should be one read.
 * Only for a season that lives in the database — the others are files.
 */
const REREAD_DELAY = 120
let rereadTimer: ReturnType<typeof setTimeout> | null = null
onWrite(() => {
  if (season.source !== 'database') return
  if (rereadTimer) clearTimeout(rereadTimer)
  rereadTimer = setTimeout(() => {
    rereadTimer = null
    void reloadSeason(season.id).catch(() => {
      // A failed re-read leaves the last good data on screen, which is better
      // than an error over work that did land.
    })
  }, REREAD_DELAY)
})

/** Notified when the league is replaced — a season change — so views re-render. */
export function subscribeLeague(fn: (l: League) => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export const playerLabel = (p: Player) => (p.team ? `${p.name} — ${p.team}` : p.name)

/** Draft tiers get their own color ramp, distinct from the Smogon tier chips. */
export const tierClass = (tier: DraftTier | string) => `tier tier-${String(tier).toLowerCase()}`

/** Index players by id for the many places that only carry the key. */
export const byId = (players: Player[]) =>
  Object.fromEntries(players.map((p) => [p.id, p])) as Record<string, Player>

/** A dex entry with the league's own tier attached. */
/**
 * Whether this is a Mega or Primal forme.
 *
 * Season 5 drafts these apart from the Pokémon they evolve from — Venusaur and
 * Venusaur-Mega are two separate picks off the board — so a Mega carries a tier
 * like anything else *and* a tag of its own. Read off the forme rather than the
 * name: "Meganium" and "Yanmega" both contain the word.
 *
 * Matched as a whole segment anywhere in the forme rather than as a prefix. Six
 * Megas evolve from a forme rather than from a species and are named for both —
 * Meowstic's "M-Mega" and "F-Mega", Tatsugiri's "Curly-Mega" and its siblings,
 * Magearna's "Original-Mega" — and an anchored test called none of them a Mega.
 */
export const isMega = (p: { forme?: string } | null | undefined) =>
  /(^|-)(Mega|Primal)(-|$)/.test(p?.forme ?? '')

/**
 * The id of the forme a Mega evolves from.
 *
 * Usually the base species, and for four of them not: Meowstic-F-Mega comes
 * from Meowstic-F and Meowstic-M-Mega from plain Meowstic, who is the male, and
 * both say only "Meowstic" in `baseSpecies`. Worked out at build time and read
 * back here, so the rule for it lives in one place.
 */
export const megaBaseId = (p: { baseSpecies?: string; megaBase?: string }) =>
  p.megaBase ?? (p.baseSpecies ? toId(p.baseSpecies) : null)

/**
 * How a Mega reads on the board: the Pokémon it evolves from, and a badge for
 * the forme.
 *
 * Showdown names them "Venusaur-Mega", so printing the full name beside a badge
 * saying Mega says it twice. Splitting it also keeps the distinction that
 * matters — "Charizard, Mega X" and "Charizard, Mega Y" are two different picks
 * and both are on the board.
 */
export function megaParts(p: { name: string; baseSpecies?: string; forme?: string }) {
  if (!isMega(p)) return { name: p.name, badge: null }
  return {
    name: p.baseSpecies ?? p.name,
    badge: (p.forme ?? 'Mega').replace(/-/g, ' '),
  }
}

export interface LeaguePokemon extends Pokemon {
  draftTier: DraftTier | null
  note: string | null
  draftedBy: string | null
  /** What it costs to draft. Null on a season not drafted on points. */
  points: number | null
  /** False when the sheet does not list this Pokémon at all. */
  onBoard: boolean
}

/**
 * The spreadsheet is the source of truth. Where it and the Showdown dataset
 * disagree, the sheet wins: its display name, stats, and tier are taken as
 * given, and the dex only fills in what the sheet has no opinion about — types,
 * abilities, learnsets, sprites.
 *
 * Returns a dex-shaped object so every existing panel keeps working unchanged.
 */
/** The dex with the league's view of each Pokémon folded in. */
export type LeagueDex = Record<string, LeaguePokemon>

export function mergeDex(dex: PokemonDex, league: League | null): LeagueDex {
  const out: Record<string, LeaguePokemon> = {}
  for (const [id, mon] of Object.entries(dex)) {
    const entry = league?.board[id]
    const baseStats = entry?.baseStats ?? mon.baseStats
    out[id] = {
      ...mon,
      name: entry?.name ?? mon.name,
      baseStats,
      bst: entry?.bst ?? (entry?.baseStats
        ? baseStats.hp + baseStats.atk + baseStats.def + baseStats.spa + baseStats.spd + baseStats.spe
        : mon.bst),
      draftTier: entry?.tier ?? null,
      note: entry?.note ?? null,
      draftedBy: entry?.draftedBy ?? null,
      points: entry?.points ?? null,
      onBoard: Boolean(entry),
    }
  }
  return out
}

/**
 * Per-Pokémon totals from the match log rather than the sheet's Pokémon Stats
 * tab: that tab is still being filled in, so most of its rows read zero even
 * where the games were recorded.
 */
/**
 * A season's coaches in the order its own columns put them: match wins, match
 * win rate, game win rate, games played, differential, then head-to-head.
 *
 * Wins lead rather than the rate. Mid-season people have not all played the
 * same number of matches, and a rate puts somebody who is 2-0 above somebody
 * who is 5-1. Counting wins asks who has actually done more; the rate then
 * separates equal win counts, which is the same as fewer losses.
 *
 * Gold before any of it, which is a no-op inside a season — nobody has a medal
 * there — and the whole point of the all-time table, where the medals are the
 * ranking and the record only separates coaches level on them.
 */
export function rankByRecord(league: League): Standing[] {
  const headToHead = (a: Standing, b: Standing) => {
    let wins = 0
    for (const m of league.schedule) {
      if (m.scoreA === null || m.scoreB === null) continue
      const aOnA = m.a.includes(a.player), bOnB = m.b.includes(b.player)
      const aOnB = m.b.includes(a.player), bOnA = m.a.includes(b.player)
      if (aOnA && bOnB) wins += m.scoreA > m.scoreB ? 1 : m.scoreA < m.scoreB ? -1 : 0
      else if (aOnB && bOnA) wins += m.scoreB > m.scoreA ? 1 : m.scoreB < m.scoreA ? -1 : 0
    }
    return wins
  }
  const rate = (won: number, total: number) => (total ? won / total : 0)
  const medal = (s: Standing, key: keyof Medals) => s.medals?.[key] ?? 0
  /*
   * The share of games won, which is a rate rather than a pile.
   *
   * It used to be the count of game wins, then the count of game losses.
   * Counts only compare two coaches fairly when they have played the same
   * number of games, and a disqualification guarantees they have not: a
   * forfeit is a win with no games under it, so the coach who received one
   * has a match more and no games more.
   *
   * Games played breaks a tie between equal rates, so somebody who has won
   * two of two does not sit above somebody who has won four of four. That
   * is the one thing the old count did well and it is kept.
   */
  const gameRate = (s: Standing) => rate(s.gamesWon, s.gamesWon + s.gamesLost)
  const played = (s: Standing) => s.gamesWon + s.gamesLost

  return [...league.standings]
    .sort((a, b) =>
      medal(b, 'gold') - medal(a, 'gold')
      || medal(b, 'silver') - medal(a, 'silver')
      || medal(b, 'bronze') - medal(a, 'bronze')
      || b.wins - a.wins
      || rate(b.wins, b.wins + b.losses) - rate(a.wins, a.wins + a.losses)
      || gameRate(b) - gameRate(a)
      || played(b) - played(a)
      || b.monDiff - a.monDiff
      || headToHead(b, a)
      || a.name.localeCompare(b.name))
    .map((s, i) => ({ ...s, rank: i + 1 }))
}

/**
 * Where everyone finished, best first.
 *
 * How far they got in the bracket comes first, which is what a postseason is
 * for. A bracket cannot separate two coaches who both went out in the
 * semi-finals and no third-place match was ever played, so those are level on
 * the archive's own evidence and the tie goes to the regular season — in
 * Season 3 that is Sean's 13-2 over Bray's 8-7. Everyone the bracket never saw
 * follows in the order their record puts them.
 *
 * Season 1 is the whole thing in miniature: no playoffs at all, a champion the
 * archive simply names, and a finishing order that is therefore its regular
 * season. It still has a first, second and third.
 */
export function finishingOrder(league: League, ranked: Standing[]): Map<string, number> {
  const placement = league.postseason?.placement ?? {}
  const byRecord = new Map(ranked.map((s) => [s.player, s.rank]))
  const placed = Object.keys(placement).sort((a, b) =>
    placement[a] - placement[b]
    || (byRecord.get(a) ?? Infinity) - (byRecord.get(b) ?? Infinity))
  const rest = ranked.map((s) => s.player).filter((id) => !(id in placement))
  return new Map([...placed, ...rest].map((id, i) => [id, i + 1]))
}

export function totalsFromMatches(matches: MatchStat[]): Record<string, PokemonTotals> {
  const out: Record<string, PokemonTotals> = {}
  for (const match of matches) {
    for (const side of [match.a, match.b]) {
      for (const line of side.lines) {
        const t = (out[line.pokemon] ??= {
          pokemon: line.pokemon, gamesPlayed: 0, kills: 0, deaths: 0, diff: 0,
          killsPerGame: 0, kd: 0,
        })
        t.gamesPlayed++
        t.kills += line.kills || 0
        t.deaths += line.deaths || 0
        t.diff = t.kills - t.deaths
        t.killsPerGame = t.gamesPlayed ? t.kills / t.gamesPlayed : 0
        // Never fainted is not a ratio of zero, it is a ratio without a bottom.
        t.kd = t.deaths ? t.kills / t.deaths : t.kills ? Infinity : 0
      }
    }
  }
  return out
}

/** Best-to-worst, for sorting rosters and board listings. */
const TIER_RANK: Record<string, number> = { Top: 0, High: 1, Mid: 2, Low: 3, Banned: 4 }

export const byTier = (a: string | null, b: string | null) =>
  (TIER_RANK[a ?? ''] ?? 99) - (TIER_RANK[b ?? ''] ?? 99)
