#!/usr/bin/env bash
# Focused tests for the Season 2 extension (20261213190000_extend_the_feast_to_0301.sql).
# Uses only a disposable local database: no published ports, no network, no mounted
# files, no production credentials. The official image must already be available locally.
set -euo pipefail
cd "$(dirname "$0")/../.."

migration=supabase/migrations/20261213190000_extend_the_feast_to_0301.sql
task_container="ttp-extend-feast-tests-$$"
task_image="${EXTEND_FEAST_TEST_IMAGE:-postgres:15-alpine}"

cleanup() {
	docker rm --force "$task_container" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker run --detach --rm --pull=never --network none \
	--name "$task_container" -e POSTGRES_HOST_AUTH_METHOD=trust \
	"$task_image" >/dev/null

task_ready=false
for _attempt in {1..80}; do
	# The image briefly starts a temporary initialization server. Wait until
	# PostgreSQL replaces the entrypoint as PID 1 before accepting readiness.
	if docker exec "$task_container" sh -c \
		'test "$(cat /proc/1/comm)" = postgres && pg_isready -U postgres' \
		>/dev/null 2>&1; then
		task_ready=true
		break
	fi
	sleep 0.25
done
if [[ "$task_ready" != true ]]; then
	echo 'Extend-the-Feast test database did not become ready.' >&2
	exit 1
fi

psql_in() {
	docker exec -i "$task_container" psql -q -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
}
apply() {
	psql_in < "$1"
}
# Production's season rows, read 2026-12-13 (supabase db query --linked, read-only).
seed_production() {
	psql_in <<'SQL'
SET client_min_messages = warning;
TRUNCATE public.seasons CASCADE;
INSERT INTO public.seasons
	(id, name, starts_at, ends_at, total_tiers, xp_per_tier, premium_price_cents, premium_plus_price_cents)
VALUES
	('snout_season_0', 'Snout Season 0',   '2026-05-02 00:00:00+00',     '2026-07-12 00:20:10.715+00', 30, 100, 299, 999),
	('snout_season_1', 'The Great Hunger', '2026-07-12 00:20:10.715+00', '2026-11-09 00:00:00+00',     30, 100, 299, 999),
	('snout_season_2', 'The Feast',        '2026-11-09 00:00:00+00',     '2027-01-04 00:00:00+00',     30, 100, 299, 999);
DROP TABLE IF EXISTS b1_before;
CREATE TABLE b1_before AS SELECT * FROM public.seasons;
SQL
}
expect_feast_end() {
	psql_in -v want="$1" -v why="$2" <<'SQL'
SELECT set_config('b1.want', :'want', false), set_config('b1.why', :'why', false) \g /dev/null
DO $check$
DECLARE got timestamptz;
BEGIN
	SELECT ends_at INTO got FROM public.seasons WHERE id = 'snout_season_2';
	IF got IS DISTINCT FROM current_setting('b1.want')::timestamptz THEN
		RAISE EXCEPTION 'B1 (%): The Feast ends %, expected %',
			current_setting('b1.why'), got, current_setting('b1.want');
	END IF;
END
$check$;
SQL
}

apply scripts/db-harness/00_stub.sql >/dev/null

# 1. Production today: extend, then apply again (a re-run is a no-op), then the contract.
seed_production
apply "$migration"
apply "$migration"
apply scripts/db-harness/B1_extend_the_feast_smoke.sql
echo 'ok 1 production rows: The Feast extended to 2027-03-01, nothing else changed, re-run is a no-op'

# 2. Never shorten a newer out-of-band extension.
seed_production
psql_in -c "UPDATE public.seasons SET ends_at = '2027-04-05 00:00:00+00' WHERE id = 'snout_season_2'"
apply "$migration"
expect_feast_end '2027-04-05 00:00:00+00' 'never shorten'
echo 'ok 2 a later cutoff already in place is kept'

# 3. A Season 3 already flipped (both rows meet at the flip instant): do not reopen The Feast.
seed_production
psql_in <<'SQL'
UPDATE public.seasons SET ends_at = '2027-02-01 00:00:00+00' WHERE id = 'snout_season_2';
INSERT INTO public.seasons (id, name, starts_at, ends_at)
VALUES ('snout_season_3', 'Season Three', '2027-02-01 00:00:00+00', '2027-03-29 00:00:00+00');
SQL
apply "$migration"
expect_feast_end '2027-02-01 00:00:00+00' 'successor flipped'
echo 'ok 3 a flipped successor keeps The Feast closed'

# 4. A dark Season 3 at the far-future placeholder (the Season 2 seeding pattern) does not block.
seed_production
psql_in -c "INSERT INTO public.seasons (id, name, starts_at, ends_at) VALUES ('snout_season_3', 'Season Three', '2099-01-01 00:00:00+00', '2099-02-26 00:00:00+00')"
apply "$migration"
expect_feast_end '2027-03-01 00:00:00+00' 'dark successor'
echo 'ok 4 a dark placeholder successor does not block the extension'

# 5. The season is missing: the migration must fail, not silently succeed.
seed_production
psql_in -c "DELETE FROM public.seasons WHERE id = 'snout_season_2'"
if out=$(apply "$migration" 2>&1); then
	echo 'B1: the migration succeeded with snout_season_2 missing' >&2
	exit 1
fi
grep -q 'snout_season_2 is missing' <<<"$out" || { echo "B1: unexpected failure: $out" >&2; exit 1; }
echo 'ok 5 a missing season fails loudly'

echo 'Extend-the-Feast database contracts passed.'
