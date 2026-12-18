// Shared shape for a row from the `my_achievements` RPC: one achievement tier
// with the caller's progress on it.
//
// The Achievements page renders the whole row; the root layout polls the same
// RPC for the launch digest, and AchievementDigestModal draws a slice of the row
// (`UnlockedAchievement`). One declaration here keeps the three from drifting,
// the way constants/trade_types.ts holds the `my_tickle_trades` row.
//
// The nullable columns are spelled out by hand on purpose: the generated
// Database types mark every column of a function's returned table non-null.
export interface AchievementRow {
	id: string;
	category: string;
	display_category: string;
	tier: number;
	name: string;
	description: string | null;
	threshold: number;
	reward_title_id: string | null;
	reward_item_id: string | null;
	reward_snouts: number;
	icon: string | null;
	display_order: number;
	is_top_tier: boolean;
	progress: number;
	claimed: boolean;
	level: number;
	viewed_at: string | null;
}
