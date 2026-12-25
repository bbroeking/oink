-- Earlier fixtures use an XP ledger stub and only part of the rewarded-ad schema.
-- Restore the production XP and sponsored Home RPCs for the Season 3 checks.
DROP FUNCTION public.grant_season_xp(uuid, integer);
ALTER TABLE public.user_items ADD COLUMN IF NOT EXISTS sponsor_tickle_count integer NOT NULL DEFAULT 0;
