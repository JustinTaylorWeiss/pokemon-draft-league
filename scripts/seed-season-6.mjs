/**
 * Fills in Season 6 (Regulation Set M-D) from Season 5.
 *
 * The season row itself comes from migration 0034. This copies across what is
 * the league's and carries over — the settings, and the board with every price
 * the league put on it — and then adds what the new regulation brought. Nobody
 * is copied: the season starts with no players, and people arrive through
 * `add_player` on the site.
 *
 * The rules are not copied. Season 5's were Season 4's, describing a league of
 * weekly partners on Regulation F run from a spreadsheet; this season's are in
 * `season-6-rules.mjs`, written from how Season 5 was actually played.
 *
 * WHAT M-D ADDED is written out below rather than worked out, because it is a
 * fact about a game and not about this database: 24 Pokémon and four Mega
 * Evolutions, live in Pokémon Champions from 2026-12-01 18:00 PST to
 * 2027-03-02 17:59 PST. Checked two ways that agree exactly — Serebii's
 * regulation page, and a diff of Showdown's Champions legality table from
 * before the change against after it, which is where the ids come from.
 *
 * Every one of those was banned or missing on Season 5's board, because the
 * league's point list is the pool and it was written for M-C. So each needs a
 * price, and THE PRICES HERE ARE A FIRST PASS, NOT A RULING. What a Pokémon is
 * worth is the league's call. Each arrival is given the median of the eleven
 * Season 5 prices nearest it in base stat total — Megas against Megas, the rest
 * against the rest — which is the league's own scale applied by the one number
 * available for a Pokémon it has never priced. It says nothing about what a
 * thing does in doubles: it puts Tatsugiri at 1 and Regigigas at 15. Every such
 * row says "Provisional" in its note, which the board shows, and the league's
 * next point list replaces all of it:
 *
 *   node scripts/import-points.mjs <reg_md_points.csv> --season mega-md
 *
 * Writes only into the new season. Nothing here touches Season 5, and nothing
 * here touches the spreadsheet.
 *
 *   node scripts/seed-season-6.mjs [--dry]
 */
import { readFile } from 'node:fs/promises'
import { RULES } from './season-6-rules.mjs'

const URL_ = process.env.SUPABASE_URL ?? 'https://skborcymmwraaycgygga.supabase.co'
const KEY = process.env.SUPABASE_KEY ?? 'sb_publishable_oGfMOvaA4kh1tvmws_iA7Q_PMbZUjPq'
const ACTOR = process.env.SUPABASE_ACTOR ?? 'import'

const FROM = 'mega-mc'
const SEASON = 'mega-md'
const LABEL = 'Season 6'
const REGULATION = 'M-D (Mega Evolution)'

const DRY = process.argv.includes('--dry')

/**
 * The 24, as Showdown ids them.
 *
 * "Greninja (Battle Bond)" is `greninjabond`, a forme of its own beside the
 * Greninja that has been legal since M-A and that Season 5 priced.
 */
const NEW_POKEMON = [
  'grumpig', 'flygon', 'zangoose', 'seviper', 'kecleon', 'regirock', 'regice',
  'registeel', 'latias', 'latios', 'porygonz', 'heatran', 'regigigas',
  'cryogonal', 'cobalion', 'terrakion', 'virizion', 'greninjabond',
  'regieleki', 'regidrago', 'grafaiai', 'flamigo', 'dondozo', 'tatsugiri',
]

/**
 * Tatsugiri is one of the 24 and three rows.
 *
 * Curly, Droopy and Stretchy are the same Pokémon in three colours — same
 * stats, same abilities, same moves — but Showdown files them apart, and a
 * replay names whichever one was brought. So all three go on at one price, the
 * way the league's list put every size of Gourgeist on at one. Whether three
 * coaches should each be able to hold one is the league's to say.
 */
const NEW_FORMES = ['tatsugiridroopy', 'tatsugiristretchy']

/**
 * The four Megas, which are six rows for the same reason: there is no
 * `tatsugirimega`, only the Mega of each colour. Latias, Latios and Heatran
 * have been on the board since Season 5 opened — it carries every Mega Showdown
 * has — and banned on it, because Champions had not released them.
 */
const NEW_MEGAS = [
  'latiasmega', 'latiosmega', 'heatranmega',
  'tatsugiricurlymega', 'tatsugiridroopymega', 'tatsugiristretchymega',
]

/**
 * Priced as something the league has already priced, where there is such a
 * thing. Battle Bond Greninja has Greninja's stats and Greninja's moves and
 * differs by its ability alone, so the league's own figure for Greninja is a
 * better guess at it than a median of strangers.
 */
const PRICED_AS = { greninjabond: 'greninja' }

/** How many of the nearest prices the median is taken over. */
const NEIGHBOURS = 11

/** The same bands `import-points.mjs` uses for a row arriving without a tier. */
const tierFor = (points) =>
  points >= 17 ? 'Top' : points >= 12 ? 'High' : points >= 8 ? 'Mid' : 'Low'

/** By segment of the forme, never by prefix or by name — see `build-data.mjs`. */
const isMega = (entry) => /(^|-)(Mega|Primal)(-|$)/.test(entry?.forme ?? '')

const headers = {
  apikey: KEY,
  Authorization: `Bearer ${KEY}`,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
}

async function read(table, query) {
  const rows = []
  for (let off = 0; ; off += 1000) {
    const res = await fetch(`${URL_}/rest/v1/${table}?${query}&limit=1000&offset=${off}`, { headers })
    if (!res.ok) throw new Error(`GET ${table} -> ${res.status} ${await res.text()}`)
    const page = await res.json()
    rows.push(...page)
    if (page.length < 1000) return rows
  }
}

async function insert(table, rows) {
  if (DRY || !rows.length) return rows
  // Re-runnable: an earlier attempt that died part-way leaves rows behind, and
  // this is a seeding script, not a merge.
  const existing = await read(table, `select=season_id&season_id=eq.${SEASON}`)
  if (existing.length) {
    console.log(`  ${table}: ${existing.length} rows already there, left alone`)
    return existing
  }
  return post(table, rows)
}

async function post(table, rows) {
  if (DRY || !rows.length) return rows
  const out = []
  // Sent in batches: one request with a thousand board rows in it is large
  // enough to be refused, and a partial failure is easier to read this way.
  for (let i = 0; i < rows.length; i += 500) {
    const res = await fetch(`${URL_}/rest/v1/${table}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(rows.slice(i, i + 500).map((r) => ({ ...r, edited_by: ACTOR }))),
    })
    if (!res.ok) throw new Error(`POST ${table} -> ${res.status} ${await res.text()}`)
    out.push(...(await res.json()))
  }
  return out
}

const dexFile = JSON.parse(await readFile(new URL('../public/data/pokemon.json', import.meta.url), 'utf8'))
const dex = dexFile.pokemon ?? dexFile

const arrivals = [...NEW_POKEMON, ...NEW_FORMES, ...NEW_MEGAS]
const unknown = arrivals.filter((id) => !dex[id])
if (unknown.length) {
  throw new Error(`Not in the dex: ${unknown.join(', ')}. Run \`npm run build:data\` first.`)
}
const misfiled = [
  ...NEW_MEGAS.filter((id) => !isMega(dex[id])),
  ...[...NEW_POKEMON, ...NEW_FORMES].filter((id) => isMega(dex[id])),
]
if (misfiled.length) throw new Error(`Listed as the wrong kind: ${misfiled.join(', ')}.`)

// ---- what already exists --------------------------------------------------

// A dry run is allowed to get ahead of the migration, so the board it would
// write can be read before anything exists to write it into. A real run is not.
const seasons = await read('seasons', 'select=id')
const exists = seasons.some((s) => s.id === SEASON)
if (!exists && !DRY) {
  throw new Error(
    `Season "${SEASON}" does not exist. It is created by migration 0034, not by this script.`,
  )
}

// Only ever a season nobody has drafted from. Once a pick exists the board is
// the league's, and this has no business near it.
const picks = await read('rosters', `select=pokemon_id&season_id=eq.${SEASON}`)
if (picks.length) {
  throw new Error(`Season "${SEASON}" has ${picks.length} picks on it already. Nothing written.`)
}

/**
 * What an earlier run left behind, if one stopped part-way.
 *
 * The board goes in as two requests, and nothing here can delete a row, so a
 * run that died between them leaves half a board with no way to start over.
 * Rows already there are therefore kept exactly as they are — somebody may
 * have edited one since — and only the ones missing are added.
 */
const have = new Set(
  (await read('board', `select=pokemon_id&season_id=eq.${SEASON}`)).map((b) => b.pokemon_id),
)

const [meta] = await read('league_meta', `select=*&season_id=eq.${FROM}`)
const board = await read('board', `select=*&season_id=eq.${FROM}`)

if (!meta || !board.length) throw new Error(`Nothing to copy from "${FROM}".`)
if (meta.points_budget == null) throw new Error(`"${FROM}" is not a points season; nothing to price against.`)

// ---- the board ------------------------------------------------------------

/**
 * Season 5's board, undrafted, at the prices the league gave it.
 *
 * One note does not come along. "Added for this regulation." was written about
 * M-C, on the 61 rows the league's M-C list added, and under a season on M-D it
 * would point at the wrong thing.
 */
const rows = new Map(board.map((b) => [b.pokemon_id, {
  season_id: SEASON,
  pokemon_id: b.pokemon_id,
  name: b.name,
  tier: b.tier,
  points: b.points,
  note: b.note === 'Added for this regulation.' ? null : b.note,
  drafted_by: null,
  base_stats: b.base_stats,
  bst: b.bst,
}]))

const priced = board.filter((b) => b.points != null && b.tier !== 'Banned')

/** The middle of the nearest prices, among rows of the same kind. */
function byNeighbours(id) {
  const mon = dex[id]
  const mega = isMega(mon)
  const nearest = priced
    .filter((b) => isMega(dex[b.pokemon_id]) === mega)
    .map((b) => ({ gap: Math.abs((b.bst ?? 0) - mon.bst), points: b.points, name: b.name }))
    .sort((a, b) => a.gap - b.gap || a.name.localeCompare(b.name))
    .slice(0, NEIGHBOURS)
  if (nearest.length < NEIGHBOURS) throw new Error(`Too few priced rows to place ${mon.name}.`)
  const sorted = nearest.map((n) => n.points).sort((a, b) => a - b)
  return sorted[(NEIGHBOURS - 1) / 2]
}

const report = []
const leftAlone = []

for (const id of arrivals) {
  const mon = dex[id]
  const was = rows.get(id)

  // The league has already said what this costs. Not expected — every arrival
  // was banned or absent when this was written — but a price it set is a
  // ruling, and a guess does not go over the top of one.
  if (was && was.tier !== 'Banned' && was.points != null) {
    leftAlone.push(`${was.name} (${was.points})`)
    continue
  }

  const like = PRICED_AS[id] && rows.get(PRICED_AS[id])
  const points = like?.points ?? byNeighbours(id)
  const how = like?.points != null
    ? `priced as ${like.name}`
    : `the median of the ${NEIGHBOURS} Season 5 prices nearest its ${mon.bst} BST`

  rows.set(id, {
    season_id: SEASON,
    pokemon_id: id,
    name: was?.name ?? mon.name,
    tier: tierFor(points),
    points,
    note: `Provisional: new in Reg M-D, ${how}.`,
    drafted_by: null,
    base_stats: was?.base_stats ?? mon.baseStats,
    bst: was?.bst ?? mon.bst,
  })
  report.push({ name: was?.name ?? mon.name, points, was: was ? 'banned' : 'not on the board' })
}

const out = [...rows.values()]

// ---- write ----------------------------------------------------------------

const counts = {}

counts.league_meta = (await insert('league_meta', [{
  season_id: SEASON,
  name: LABEL,
  regulation: REGULATION,
  // Two settings Season 5 carried from Season 4 and never played by: it says
  // "Doubles (2v2 Partner)" and 8 picks, over a hundred 1v1 matches between
  // coaches holding ten Pokémon each. Nothing on the site reads either, which
  // is how they stayed wrong, but the rules now say what was played and these
  // should not contradict them. The weeks are carried as they are: how long
  // this season runs is not known until it has coaches.
  format: 'Doubles (1v1)',
  weeks: meta.weeks,
  picks_per_player: 10,
  series_length: meta.series_length,
  tier_limits: meta.tier_limits,
  points_budget: meta.points_budget,
}])).length

const missing = out.filter((r) => !have.has(r.pokemon_id))
if (have.size) console.log(`  board: ${have.size} rows already there, left alone; ${missing.length} to add`)
counts.board = have.size + (await post('board', missing)).length

// This season's own text, in the order it is written. The site keys a section
// by its heading and a rule by its label, so a repeat would draw one of the
// pair and silently drop the other.
const headings = RULES.map((r) => r.heading)
const repeated = [
  ...headings.filter((h, i) => headings.indexOf(h) !== i),
  ...RULES.flatMap((r) => r.items.map((i) => i.label).filter((l, i, all) => all.indexOf(l) !== i)),
]
if (repeated.length) throw new Error(`Rules repeat a heading or a label: ${repeated.join(', ')}.`)

counts.rules_sections = (await insert('rules_sections', RULES.map((r, position) => ({
  season_id: SEASON,
  position,
  heading: r.heading,
  items: r.items,
  notes: r.notes,
})))).length

// No matches, no rosters, no picks, and no players: `players` refuses a direct
// insert in any case, and this season is meant to open empty.
counts.players = exists ? (await read('players', `select=id&season_id=eq.${SEASON}`)).length : 0

// ---- report ---------------------------------------------------------------

console.log(DRY ? '--- dry run, nothing written ---' : `--- seeded "${SEASON}" ---`)
if (!exists) console.log(`("${SEASON}" does not exist yet: run migration 0034 before the real thing.)`)
console.log(counts)
console.log(`\n${LABEL} · ${REGULATION} · Doubles (1v1) · ${meta.series_length}`)
console.log(`budget ${meta.points_budget} over 10 picks`)

const draftable = out.filter((r) => r.tier !== 'Banned')
console.log(`\nboard: ${out.length} rows — ${draftable.length} draftable, ${out.length - draftable.length} banned`)
console.log(`       (Season 5: ${board.length} rows, ${priced.length} draftable)`)

console.log(`\nNew in M-D, provisionally priced (${report.length}):`)
for (const r of [...report].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))) {
  console.log(`  ${String(r.points).padStart(2)}  ${r.name.padEnd(24)} was ${r.was}`)
}
if (leftAlone.length) {
  console.log(`\nAlready priced by the league, left at that: ${leftAlone.join(', ')}`)
}

console.log(`\nrules: ${RULES.length} sections, ${RULES.reduce((n, r) => n + r.items.length, 0)} rules`)
