-- Season 6, on Regulation Set M-D, with nobody in it yet.
--
-- Only the two rows nothing else can make. `seasons` has no insert policy —
-- 0017 closed it, because every other table cascades from it — and `draft_state`
-- has never had one, so the seeding script, which holds only the browser's key,
-- can create neither. Everything else about the season goes in through the
-- ordinary policies: `scripts/seed-season-6.mjs` copies Season 5's settings,
-- rules and board across and adds what M-D brought.
--
-- No players. 0018 copied the league into Season 5 because the same people were
-- carrying straight on; this season starts empty on purpose and fills up
-- through `add_player`, behind the passphrase, as people sign up.
--
-- The id says the regulation, the way `mega-mc` does, and appears nowhere on
-- screen. Position 0 puts it ahead of Season 5 (1) and the Test Season (2).
--
-- Safe to run twice: both inserts step aside for a row already there.

insert into seasons (id, label, position, edited_by)
values ('mega-md', 'Season 6', 0, 'migration')
on conflict (id) do nothing;

-- Not started, and it should stay that way until the league has settled what
-- M-D added costs: the seeding script puts the league's first list on, which
-- it sent as "for now", and a draft that opened before the review would be
-- drafting from a draft.
insert into draft_state (season_id, status, current_round, current_pick, edited_by)
values ('mega-md', 'not_started', null, null, 'migration')
on conflict (season_id) do nothing;
