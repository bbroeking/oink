// The rpc door for modules whose pure rules must stay importable without
// native modules.
//
// utils/rpc imports the supabase client, and loading that drags native modules
// into every unit suite that imports the module holding the call. Feature
// modules that keep pure rules beside their RPC wrappers reach the rpc chain
// through this wrapper instead: it require()s utils/rpc when a call is made,
// never at module scope (the config cell's idiom, utils/configCell). A test's
// jest.mock("@/utils/rpc") still intercepts the call, because the require
// resolves through jest's module registry at that moment.
import type { RpcName, RpcResult } from "@/utils/rpc";

/** utils/rpc's rpcAction, loaded on the first call rather than on import. */
export function rpcAction<T = Record<string, never>>(
	name: RpcName,
	params?: Record<string, unknown>,
): Promise<RpcResult<T>> {
	// eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy, see above
	const { rpcAction: call } = require("@/utils/rpc") as typeof import("@/utils/rpc");
	return call<T>(name, params);
}
