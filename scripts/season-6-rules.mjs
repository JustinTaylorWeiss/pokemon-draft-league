/**
 * Season 6's rules, as text.
 *
 * Season 5 was handed Season 4's rulebook word for word, and Season 4 was a
 * different league: partners drawn weekly, six Pokémon to a coach, tier limits,
 * Regulation F, and a spreadsheet with a Setup tab. None of that is what Season
 * 5 turned out to be, and the page said it for the whole season anyway.
 *
 * So this is written from what Season 5 actually did, read off its own record
 * rather than remembered: a hundred matches, every one of them one coach
 * against one; best of three; ten Pokémon to a coach, none over a hundred
 * points; six shown at team preview and four brought. The standings order is
 * the one the Players tab applies, and the differential is the one migration
 * 0029 computes. Regulation F is M-D, and the spreadsheet is the site.
 *
 * Kept as the league wrote it, wherever it still describes the league: the
 * twelve-hour pick clock, proxy picks, the scheduling window, what happens when
 * a match is not played, and how a disqualification counts.
 *
 * Left out rather than guessed at:
 *
 *   - How many weeks. Season 5 ran ten; this one has no coaches yet.
 *   - The Top Tier bring limit. It was a rule about tiers, and a season drafted
 *     on points has none to speak of.
 *   - The restricted list at 99 points, which was Regulation F's.
 *   - Which Showdown format to queue in. Most of Season 5 used the regulation's
 *     own VGC format and a third of it a Draft format, and four Megas the
 *     league prices are not in Champions yet, so there is no one right answer
 *     to write down.
 *
 * A rule here is a row in `rules_sections`, and the site draws exactly this:
 * a heading, any notes as call-outs above, then label and text pairs. Labels
 * are the list keys, so no two in a section may match.
 */
export const RULES = [
  {
    heading: '1. FORMAT & OVERVIEW',
    notes: [],
    items: [
      {
        label: 'Game format',
        text: 'Doubles battles on Pokémon Showdown, under Pokémon Champions Regulation Set M-D rules. '
          + 'Show 6 of your Pokémon at team preview and bring 4 to each game.',
      },
      {
        label: 'Regulation M-D',
        text: 'New this season: 24 Pokémon, four Mega Evolutions (Latias, Latios, Heatran and '
          + 'Tatsugiri) and eight held items — Choice Band, Choice Specs, Assault Vest, Weakness '
          + 'Policy, Toxic Orb, Flame Orb, Mirror Herb and Adrenaline Orb. Everything legal last '
          + 'season still is.',
      },
      {
        label: 'Match structure',
        text: 'Each match is one coach against another, each playing the team they drafted. '
          + 'A match is a Best-of-3 series.',
      },
      {
        label: 'Season length',
        text: 'One match per week. The weeks and who plays whom are posted on the Matches tab '
          + 'once the league is full.',
      },
    ],
  },
  {
    heading: '2. THE DRAFT',
    notes: [],
    items: [
      {
        label: 'Budget',
        text: 'Each coach has 100 points. Every Pokémon on the Draft List has a price, and a team '
          + 'may not cost more than 100 in total.',
      },
      { label: 'Pool size', text: 'Each coach drafts 10 Pokémon.' },
      {
        label: 'Mega Evolutions',
        text: 'A Mega is drafted and priced apart from the Pokémon it evolves from: Venusaur and '
          + 'Mega Venusaur are two picks at two prices. There is no separate limit on Megas — '
          + 'the budget is the limit.',
      },
      {
        label: 'Draft order',
        text: 'Randomised snake draft. The order is drawn when the draft is opened.',
      },
      {
        label: 'Draft format',
        text: 'Asynchronous. Once the previous player submits their pick, the next player has '
          + '12 hours to make their selection. Pick ASAP to keep things moving.',
      },
      {
        label: 'Proxy picks',
        text: 'If you can\'t be available, tell the commissioner (or a readily available member) '
          + 'which Pokémon you want and they will submit on your behalf.',
      },
    ],
  },
  {
    heading: '3. THE DRAFT LIST',
    notes: [],
    items: [
      {
        label: 'Prices',
        text: 'A Pokémon costs what the Draft List says it costs when you pick it. The price '
          + 'you paid stays with your team even if the list changes afterwards.',
      },
      {
        label: 'Banned Pokémon',
        text: 'Anything marked Banned on the Draft List cannot be drafted. The league\'s point '
          + 'list is the pool: a Pokémon it does not price is banned.',
      },
      {
        label: 'One of each',
        text: 'A Pokémon can be on one team only. Once it is drafted it is off the list until '
          + 'it is released.',
      },
      {
        label: 'Colours and sizes',
        text: 'Squawkabilly, Gourgeist and Tatsugiri are each one pick, whichever colour or size '
          + 'you bring to a game, and Mega Tatsugiri is one pick for the Mega of any of the three. '
          + 'Drafting Greninja covers Battle Bond Greninja too. Their other formes read Banned on '
          + 'the Draft List only because they cannot be drafted apart.',
      },
    ],
  },
  {
    heading: '4. WEEKLY MATCHES',
    notes: [],
    items: [
      {
        label: 'Scheduling window',
        text: 'You have 1 week to schedule and complete your match. Extensions can be granted '
          + 'if genuinely needed — communicate early.',
      },
      {
        label: 'Not playing',
        text: 'A coach who does not play inside the scheduling window, where the other side made '
          + 'a genuine effort to arrange it, forfeits the match as a disqualification. If neither '
          + 'side tried, both take the loss. Ask for an extension before the week ends rather than '
          + 'after — one asked for early is usually given.',
      },
      {
        label: 'Team building',
        text: 'Your team for a match comes only from the Pokémon you drafted.',
      },
      {
        label: 'Platform',
        text: 'All matches are played on Pokémon Showdown. Save the replay of every game — the '
          + 'replays are how the result is recorded.',
      },
    ],
  },
  {
    heading: '5. SCORING & STANDINGS',
    notes: [],
    items: [
      {
        label: 'Series result',
        text: 'The coach who wins the most games in the Best-of-3 series wins the match and '
          + 'receives 1 Win; the other receives 1 Loss.',
      },
      {
        label: 'Standings order',
        text: 'Coaches are ordered by Match Wins. Ties are broken in order by Match Win % — '
          + 'series won as a share of series played — then by Game Win %, then by games played, '
          + 'then by Pokémon Differential, then head-to-head. Pokémon Differential is the total '
          + 'Pokémon you had left alive in the games you won, minus the Pokémon your opponents had '
          + 'left in the games they won against you, summed across the season.',
      },
      {
        label: 'Disqualifications',
        text: 'A disqualified match is a win for one coach and a loss for the other, and no games '
          + 'for either. Nothing was played, so it adds no game wins, no game losses and no Pokémon '
          + 'Differential to either record — it moves the W–L column and nothing else. The Matches '
          + 'tab shows it as DQ rather than a score.',
      },
      {
        label: 'Recording results',
        text: 'After the match, either coach opens Record a match and pastes the Showdown replay '
          + 'link for each game. The score, the Pokémon brought and the knockouts are read from '
          + 'the replays, and the standings update on their own. Reporting the same match again '
          + 'replaces the first report, which is how a mistake is corrected.',
      },
    ],
  },
  {
    heading: '6. HOW TO USE THIS SITE',
    notes: [],
    items: [
      {
        label: 'Who you are',
        text: 'Choose your name beside the season at the top. You can only edit your own team, '
          + 'and every change is recorded against the name that made it.',
      },
      {
        label: 'My Team',
        text: 'Your drafted Pokémon and what you have spent of your 100 points. This is where '
          + 'you add and release picks while the draft is open.',
      },
      {
        label: 'Draft List',
        text: 'Every Pokémon with its price, its stats and who holds it. Filter by legality, '
          + 'by Megas, and by what is still available.',
      },
      {
        label: 'Players',
        text: 'The standings, in the order section 5 describes. Adding or removing a coach is '
          + 'done here and asks for the league passphrase.',
      },
      {
        label: 'Matches',
        text: 'Each week\'s matches and their results, game by game, with the replays. The '
          + 'schedule is set by the commissioner.',
      },
      {
        label: 'Pokémon Awards',
        text: 'Knockouts, faints and differential for every Pokémon that has played, built from '
          + 'the recorded replays.',
      },
      {
        label: 'Matchup and Dex',
        text: 'For preparing: Matchup sets two teams against each other — type coverage, speed '
          + 'tiers and a damage calculator — and Dex is every Pokémon with its moves, abilities '
          + 'and common sets.',
      },
      {
        label: 'History',
        text: 'Every change anyone has made, newest first, with who made it. A change can be '
          + 'reverted from here with the league passphrase.',
      },
    ],
  },
]
