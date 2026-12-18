-- Keep The Feast alive past its 2027-01-04 cutoff (decision 2026-12-13, SKILL.md
-- log "The Feast runs to March 1"). flip_season_2('2026-11-09', 8) gave
-- snout_season_2 eight weeks, so it lapses at Monday 2027-01-04 00:00 UTC, and
-- there is no Season 3 row and no flip scheduled. An empty active_season() reads
-- as "no season" everywhere: digs refused, standings empty.
--
-- Extend the cutoff to Monday 2027-03-01 00:00 UTC, on the drum's week boundary.
-- This is a ceiling, not a schedule: a Season 3 flip sets both rows to the same
-- instant (the flip_season_2 pattern), so Season 3 may start any Monday before it.
-- If this is pushed after the lapse, it reopens The Feast on the same rows.
--
-- Updating only the cutoff preserves XP, tiers, premium access, claims, and
-- Wallow progress. Never shorten a newer out-of-band extension, never reopen a
-- season that a successor has already replaced, and fail if the season is absent.
-- (Pattern carried from 20261029175000_extend_great_hunger_to_1130.sql.)

UPDATE public.seasons s2
SET ends_at = '2027-03-01 00:00:00+00'::timestamptz
WHERE s2.id = 'snout_season_2'
	AND s2.starts_at < '2027-03-01 00:00:00+00'::timestamptz
	AND s2.ends_at < '2027-03-01 00:00:00+00'::timestamptz
	AND NOT EXISTS (
		SELECT 1
		FROM public.seasons nxt
		WHERE nxt.id <> s2.id
			AND nxt.starts_at > s2.starts_at
			AND nxt.starts_at < '2027-03-01 00:00:00+00'::timestamptz
	);

DO $migration$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM public.seasons WHERE id = 'snout_season_2') THEN
		RAISE EXCEPTION 'snout_season_2 is missing; nothing to extend';
	END IF;
	IF NOT EXISTS (
		SELECT 1
		FROM public.seasons s2
		WHERE s2.id = 'snout_season_2'
			AND (
				s2.ends_at >= '2027-03-01 00:00:00+00'::timestamptz
				OR EXISTS (
					SELECT 1
					FROM public.seasons nxt
					WHERE nxt.id <> s2.id
						AND nxt.starts_at > s2.starts_at
						AND nxt.starts_at < '2027-03-01 00:00:00+00'::timestamptz
				)
			)
	) THEN
		RAISE EXCEPTION 'snout_season_2 was not extended to the required cutoff';
	END IF;
END
$migration$;
