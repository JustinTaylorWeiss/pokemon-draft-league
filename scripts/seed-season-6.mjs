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
 * league's point list is the pool and it was written for M-C. THE PRICES ARE
 * THE LEAGUE'S, from the list it sent on 2026-12-27 — `NEW_PRICES` for what
 * arrived, `ADJUSTED` for what it moved — and "for now": the league expects to
 * revise them once people have read them. Each adjustment names the price it
 * moves from, and a board that disagrees stops the run rather than being
 * overwritten: the list was written against Season 5's board, and if the two
 * have drifted apart somebody has to say which is right.
 *
 * The same list folds every forme of a Pokémon that only differs in colour or
 * size into one pick — see `ONE_PICK`.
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
 * Tatsugiri is one of the 24 and three ids: Curly, Droopy and Stretchy are the
 * same Pokémon in three colours — same stats, same abilities, same moves — but
 * Showdown files them apart, and a replay names whichever one was brought.
 */
const NEW_FORMES = ['tatsugiridroopy', 'tatsugiristretchy']

/**
 * The four Megas, which are six ids for the same reason: there is no
 * `tatsugirimega`, only the Mega of each colour. Latias, Latios and Heatran
 * have been on the board since Season 5 opened — it carries every Mega Showdown
 * had — and banned on it, because Champions had not released them.
 */
const NEW_MEGAS = [
  'latiasmega', 'latiosmega', 'heatranmega',
  'tatsugiricurlymega', 'tatsugiridroopymega', 'tatsugiristretchymega',
]

/**
 * What the league put on each arrival: 23 Pokémon and four Megas.
 *
 * The 24th Pokémon is Battle Bond Greninja, which the list does not price
 * apart — it raises Greninja instead, "got battle bond" — so it is under
 * `ADJUSTED` and `ONE_PICK` rather than here. "Tatsugiri" is the plain one,
 * which is Curly, and "Mega Tatsugiri" is the Mega of that.
 */
const NEW_PRICES = {
  tatsugiri: 16,
  dondozo: 14,
  tatsugiricurlymega: 17,
  flamigo: 10,
  grafaiai: 9,
  regidrago: 17,
  regieleki: 17,
  virizion: 8,
  terrakion: 14,
  cobalion: 11,
  cryogonal: 5,
  regigigas: 7,
  heatranmega: 19,
  heatran: 18,
  porygonz: 12,
  latiosmega: 18,
  latios: 16,
  latiasmega: 18,
  latias: 16,
  registeel: 10,
  regice: 7,
  regirock: 8,
  kecleon: 4,
  seviper: 2,
  zangoose: 13,
  flygon: 7,
  grumpig: 4,
}

/**
 * What the league moved, as [from, to]. "Indeedee-M" is plain Indeedee, who is
 * the male. Squawkabilly was "2/3": Green and Blue at 3, Yellow and White at 2,
 * and the row that stays is Green.
 */
const ADJUSTED = {
  greninja: [7, 9],
  salamencemega: [21, 18],
  kangaskhanmega: [18, 17],
  glimmoramega: [16, 15],
  lopunnymega: [16, 15],
  dragapult: [15, 16],
  scizormega: [15, 13],
  annihilape: [14, 15],
  indeedee: [12, 13],
  floetteeternal: [11, 12],
  scizor: [11, 10],
  sableye: [11, 12],
  manectricmega: [10, 9],
  gliscor: [3, 5],
  malamar: [3, 4],
  ariados: [2, 4],
  squawkabilly: [3, 7],
}

/**
 * One pick, several formes.
 *
 * "Squawkabilly and Gourgeists are condensed into 1 mon (otherwise we would
 * have 6 tatsugiri's available)". Season 5 put every colour and every size on
 * the board as a row of its own, and four coaches each held a Squawkabilly.
 * From here the plain forme is the pick and stands for all of them, and the
 * others are on the board as `Banned` with a note saying whose they are —
 * banned from being drafted apart, not from being played.
 *
 * Nothing else needs telling. The site already credits a forme it finds in a
 * replay to whoever drafted the species (`owners` in `LeagueView.tsx`), which
 * is how a Vivillon-Sun has always found its coach, and a Mega already claims
 * the forme it comes from.
 *
 * Battle Bond Greninja is here on the strength of the same message: the league
 * priced it by raising Greninja, so Greninja is the pick.
 */
const ONE_PICK = {
  squawkabilly: {
    formes: ['squawkabillyblue', 'squawkabillyyellow', 'squawkabillywhite'],
    note: 'One pick: bring any of the four colours.',
  },
  gourgeist: {
    formes: ['gourgeistsmall', 'gourgeistlarge', 'gourgeistsuper'],
    note: 'One pick: bring any of the four sizes.',
  },
  tatsugiri: {
    formes: ['tatsugiridroopy', 'tatsugiristretchy'],
    note: 'Added for this regulation. One pick: bring any of the three colours.',
  },
  tatsugiricurlymega: {
    formes: ['tatsugiridroopymega', 'tatsugiristretchymega'],
    note: 'Added for this regulation. One pick: the Mega of any of the three colours.',
  },
  greninja: {
    formes: ['greninjabond'],
    note: 'Battle Bond Greninja, added for this regulation, comes with this pick.',
  },
}

/** What the board says beside something this regulation brought. */
const ADDED = 'Added for this regulation.'

/** The same bands `import-points.mjs` uses for a row arriving without a tier. */
const tierFor = (points) =>
  points >= 17 ? 'Top' : points >= 12 ? 'High' : points >= 8 ? 'Mid' : 'Low'

/** By segment of the forme, never by prefix or by name — see `build-data.mjs`. */
const isMega = (entry) => /(^|-)(Mega|Primal)(-|$)/.test(entry?.forme ?? '')

/** "Mega Tatsugiri" for `tatsugiricurlymega`, the way the league writes one. */
const megaName = (id) => (isMega(dex[id]) ? `Mega ${dex[id].baseSpecies}` : dex[id].name)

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

const row = (id, was, fields) => ({
  season_id: SEASON,
  pokemon_id: id,
  name: was?.name ?? dex[id].name,
  drafted_by: null,
  base_stats: was?.base_stats ?? dex[id].baseStats,
  bst: was?.bst ?? dex[id].bst,
  ...fields,
})

// The league's list has to account for everything M-D brought, and for nothing
// that is not a Pokémon. A name it missed would otherwise sit banned without
// anybody having decided that.
const folded = new Map(
  Object.entries(ONE_PICK).flatMap(([pick, { formes }]) => formes.map((f) => [f, pick])),
)
const named = [...Object.keys(NEW_PRICES), ...Object.keys(ADJUSTED), ...Object.keys(ONE_PICK), ...folded.keys()]
const strangers = named.filter((id) => !dex[id])
if (strangers.length) throw new Error(`Not in the dex: ${strangers.join(', ')}.`)
const unpriced = arrivals.filter((id) => !(id in NEW_PRICES) && !folded.has(id))
if (unpriced.length) throw new Error(`New in M-D and not on the league's list: ${unpriced.join(', ')}.`)
const notNew = Object.keys(NEW_PRICES).filter((id) => !arrivals.includes(id))
if (notNew.length) throw new Error(`Priced as new, and not new in M-D: ${notNew.join(', ')}.`)

const report = { added: [], moved: [], folded: [] }

// What arrived, at the league's price. A stale note goes with the ban it
// explained: three of these Megas carried "Provisional: one tier above…" from
// before Season 5 had a point list at all.
for (const [id, points] of Object.entries(NEW_PRICES)) {
  const was = rows.get(id)
  if (was && was.tier !== 'Banned') {
    throw new Error(`${was.name} is listed as new and Season 5 already has it at ${was.points}. Nothing written.`)
  }
  rows.set(id, row(id, was, { tier: tierFor(points), points, note: ADDED }))
  report.added.push({ name: was?.name ?? dex[id].name, points })
}

// What moved. The tier is left where it was, as `import-points.mjs` leaves it:
// on a points season only `Banned` means anything.
const drifted = []
for (const [id, [from, to]] of Object.entries(ADJUSTED)) {
  const was = rows.get(id)
  if (!was || was.tier === 'Banned' || was.points !== from) {
    drifted.push(`${dex[id].name}: the list says ${from}, Season 5 says ${was?.tier === 'Banned' ? 'Banned' : was?.points ?? 'nothing'}`)
    continue
  }
  rows.set(id, { ...was, points: to })
  report.moved.push({ name: was.name, from, to })
}
if (drifted.length) {
  throw new Error(`The league's adjustments do not start from Season 5's prices. Nothing written.\n  ${drifted.join('\n  ')}`)
}

// One pick for several formes: the pick says so, and the rest stand behind it.
for (const [pick, { formes, note }] of Object.entries(ONE_PICK)) {
  const kept = rows.get(pick)
  if (!kept || kept.tier === 'Banned') throw new Error(`${dex[pick].name} stands for its formes and is not draftable.`)
  rows.set(pick, { ...kept, note })
  for (const id of formes) {
    const was = rows.get(id)
    rows.set(id, row(id, was, {
      tier: 'Banned',
      points: null,
      note: `Not a pick of its own: drafted as ${megaName(pick)}.`,
    }))
    report.folded.push({ name: was?.name ?? dex[id].name, into: megaName(pick), was: was && was.tier !== 'Banned' ? was.points : null })
  }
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

console.log(`\nNew in M-D, at the league's price (${report.added.length}):`)
for (const r of [...report.added].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))) {
  console.log(`  ${String(r.points).padStart(2)}  ${r.name}`)
}

console.log(`\nMoved by the league (${report.moved.length}):`)
for (const r of report.moved) console.log(`  ${String(r.from).padStart(2)} -> ${String(r.to).padStart(2)}  ${r.name}`)

console.log(`\nNo longer a pick of its own (${report.folded.length}):`)
for (const r of report.folded) {
  console.log(`  ${r.name.padEnd(24)} drafted as ${r.into}${r.was != null ? ` (was ${r.was})` : ''}`)
}

console.log(`\nrules: ${RULES.length} sections, ${RULES.reduce((n, r) => n + r.items.length, 0)} rules`)
