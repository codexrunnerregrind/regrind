import { createDetached } from "#lib/util/detached.svelte.ts";

const resets = new Set<() => void>();

let epoch = 0;

export function registerAccountCache({ reset }: { reset: () => void }): void {
	resets.add(reset);
}

/**
 * Wrap a per-account state constructor so one instance is shared and torn down
 * when the account changes. The returned getter also carries `peek`, which
 * answers with the existing instance or `null` — never constructing one, so a
 * passive reader (the notification service) cannot trigger a network load.
 */
export function accountScoped<T extends { destroy(): unknown }>(
	create: (profileId: number) => T,
): ((profileId: number) => T) & { peek: () => T | null } {
	let cached: { profileId: number; value: T; release: () => void } | null =
		null;
	const drop = () => {
		const dropped = cached;
		cached = null;
		void dropped?.value.destroy();
		dropped?.release();
	};
	registerAccountCache({ reset: drop });
	const get = (profileId: number): T => {
		if (cached?.profileId === profileId) return cached.value;
		drop();
		cached = { profileId, ...createDetached(() => create(profileId)) };
		return cached.value;
	};
	return Object.assign(get, { peek: (): T | null => cached?.value ?? null });
}

export function accountEpoch(): number {
	return epoch;
}

export function isAccountEpochCurrent(captured: number): boolean {
	return captured === epoch;
}

export class AccountChangingError extends Error {
	constructor() {
		super("The account changed before the request went out");
		this.name = "AccountChangingError";
	}
}

let changing = 0;
let settle: (() => void) | null = null;
let settled: Promise<void> = Promise.resolve();

/** Runs an account switch; grid requests wait until it settles. */
export async function changingAccount<T>(work: () => Promise<T>): Promise<T> {
	if (changing === 0)
		settled = new Promise((resolve) => {
			settle = resolve;
		});
	changing += 1;
	try {
		return await work();
	} finally {
		changing -= 1;
		if (changing === 0) settle?.();
	}
}

export function accountChanging(): boolean {
	return changing > 0;
}

export function accountSettled(): Promise<void> {
	return settled;
}

export function clearAccountCaches(): void {
	epoch += 1;
	for (const reset of resets) {
		try {
			reset();
		} catch (error) {
			console.error("Account cache reset failed", error);
		}
	}
}
