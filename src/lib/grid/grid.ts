import type z from "zod";

import {
	AccountChangingError,
	accountEpoch,
	accountSettled,
	isAccountEpochCurrent,
	registerAccountCache,
} from "#lib/api/account-caches.ts";
import { getCascadeV4 } from "#lib/api/browse/grid.ts";
import { updateLocation } from "#lib/api/browse/location.ts";
import { TtlCache } from "#lib/api/cache.ts";
import { isProfileViewable } from "#lib/api/users/profile-viewability.ts";
import { clearProfileCaches, getProfiles } from "#lib/api/users/profiles.ts";
import { awaitEntitlementGrant } from "#lib/entitlements/expiring-media-entitlement.ts";
import { notePhotos } from "#lib/interest/viewer-matches.ts";
import { coarsenGeohash } from "#lib/model/geohash.ts";
import { now } from "#lib/util/clock.ts";
import type { cascadeV4ResponseFullProfileV1Schema } from "#lib/model/browse/grid/cascade/response/v4.ts";
import type { RightNowStatus } from "#lib/model/right-now/index.ts";

type CascadeProfileData = z.infer<
	typeof cascadeV4ResponseFullProfileV1Schema
>["data"];

function primaryImageHashes(url: string | null | undefined): string[] | null {
	const hash = url?.split("/").pop();
	return hash ? [hash] : null;
}

export type RenderedGridProfile = {
	type: "rendered";
	id: number;
	displayName: string | null;
	age: number | null | undefined;
	distance: number | null;
	profilePhotosHashes: string[] | null;
	unread: number | null;
	onlineUntil: number | null;
	seen: number | null;
	isFavorite: boolean;
	isVisiting: boolean;
	hasChattedInLast24Hrs: boolean;
	rightNow: RightNowStatus | null;
};

export type LazyGridProfile = {
	type: "lazy";
	id: number;
	unread: number | null;
	isVisiting: boolean;
};

export type GridProfile = RenderedGridProfile | LazyGridProfile;

function lazyProfile(profile: {
	profileId: number;
	unreadCount?: number | null;
	isVisiting?: boolean | null;
}): LazyGridProfile {
	return {
		type: "lazy",
		id: profile.profileId,
		unread: profile.unreadCount ?? null,
		isVisiting: profile.isVisiting ?? false,
	};
}

// v4 sends `favorite`/`chatted` on every profile item; their absence marks a
// base-shaped payload, which carries no photo to render from either.
function gridProfile({
	profile,
	carriesAge,
}: {
	profile: CascadeProfileData;
	carriesAge: boolean;
}): GridProfile {
	const { favorite, chatted } = profile;
	if (favorite === undefined || chatted === undefined) {
		return lazyProfile(profile);
	}
	return {
		type: "rendered",
		id: profile.profileId,
		displayName: profile.displayName ?? null,
		age: carriesAge ? (profile.age ?? null) : undefined,
		distance: profile.distanceMeters ?? null,
		profilePhotosHashes: primaryImageHashes(profile.primaryImageUrl),
		unread: profile.unreadCount ?? null,
		onlineUntil: profile.onlineUntil ?? null,
		seen: profile.lastOnline ?? null,
		isFavorite: favorite,
		isVisiting: profile.isVisiting ?? false,
		hasChattedInLast24Hrs: chatted,
		rightNow: profile.rightNow ?? null,
	};
}

export async function loadCascade(query: Parameters<typeof getCascadeV4>[0]) {
	const epoch = accountEpoch();
	// Hold off until an in-flight handover has moved back, so this
	// real-location request never lands mid-handover.
	await awaitEntitlementGrant();
	// A query built before a switch carries the other account's location, and
	// the cascade would store it on this one.
	await accountSettled();
	if (!isAccountEpochCurrent(epoch)) throw new AccountChangingError();
	// The cascade answers from the location stored before it, so a moved one
	// (or a fresh account) is stored first.
	const moved = coarsenGeohash(query.nearbyGeoHash) !== storedGeohash;
	if (!query.pageNumber && (query.favorites || moved)) {
		await updateLocation({ geohash: query.nearbyGeoHash }).then(
			() => recordStoredLocation(query.nearbyGeoHash),
			(error: unknown) => console.error(error),
		);
		if (!isAccountEpochCurrent(epoch)) throw new AccountChangingError();
	}
	const response = await getCascadeV4(query);
	if (!query.favorites) recordStoredLocation(query.nearbyGeoHash);
	return response;
}

export async function getGrid(query: Parameters<typeof getCascadeV4>[0]) {
	const response = await loadCascade(query);
	const items: GridProfile[] = [];
	const outOfOrderIds: number[] = [];
	const topPicks: GridProfile[] = [];
	let topPicksRefreshAt: number | null = null;

	for (const item of response.items) {
		if (item.type === "top_picks_v1") {
			topPicksRefreshAt = item.data.refreshTimestamp ?? null;
			for (const pick of item.data.items) {
				topPicks.push(
					gridProfile({
						profile: pick.profileItem,
						carriesAge: true,
					}),
				);
			}
		} else if (
			item.type === "full_profile_v1" ||
			item.type === "partial_profile_v1" ||
			item.type === "smart_boost_profile_v1"
		) {
			if (item.type === "smart_boost_profile_v1")
				outOfOrderIds.push(item.data.profileId);
			items.push(
				gridProfile({
					profile: item.data,
					carriesAge: item.type !== "partial_profile_v1",
				}),
			);
		} else if (item.type === "sponsored_profile_v1") {
			outOfOrderIds.push(item.data.alternativeProfile.profileId);
			items.push(
				gridProfile({
					profile: item.data.alternativeProfile,
					carriesAge: true,
				}),
			);
		}
	}

	// Recommendations can carry distances from an older location. Read them
	// from the same profile endpoint used when opening a profile instead.
	const pickIds = [...new Set(topPicks.map((pick) => pick.id))].filter(
		isProfileViewable,
	);
	const resolvedPicks = pickIds.length
		? await getProfiles(pickIds).catch((error: unknown) => {
				console.error(error);
				return [];
			})
		: [];
	const distances = new Map(
		resolvedPicks.map((profile) => [profile.profileId, profile.distance]),
	);
	const viewablePicks = topPicks
		.filter((pick) => isProfileViewable(pick.id))
		.map((pick) =>
			pick.type === "rendered"
				? { ...pick, distance: distances.get(pick.id) ?? null }
				: pick,
		);

	notePhotos(
		[...items, ...viewablePicks].flatMap((item) =>
			item.type === "rendered"
				? [
						{
							profileId: item.id,
							hash: item.profilePhotosHashes?.[0],
							displayName: item.displayName,
						},
					]
				: [],
		),
	);
	return {
		items: items.filter((item) => isProfileViewable(item.id)),
		topPicks: viewablePicks,
		topPicksRefreshAt,
		nextPage: response.nextPage,
		shuffled: response.shuffled,
		// Boosts Grindr slots in out of distance order.
		outOfOrderIds,
	};
}

const profileCache = new TtlCache<number, RenderedGridProfile>({
	ttlMs: 60_000,
});

let storedGeohash: string | null = null;

registerAccountCache({
	reset: () => {
		storedGeohash = null;
	},
});

export async function storeLocation({
	geohash,
}: {
	geohash: string;
}): Promise<void> {
	await updateLocation({ geohash }).then(
		() => recordStoredLocation(geohash),
		(error: unknown) => console.error(error),
	);
}

function recordStoredLocation(geohash: string): void {
	const coarse = coarsenGeohash(geohash);
	if (coarse === storedGeohash) return;
	storedGeohash = coarse;
	clearProfileCaches();
	profileCache.clear();
}

export function getCachedProfile(id: number): RenderedGridProfile | null {
	return profileCache.get(id);
}

export function setCachedProfile(profile: RenderedGridProfile): void {
	profileCache.set(profile.id, profile);
}

export function patchCachedProfile({
	id,
	patch,
}: {
	id: number;
	patch: Partial<RenderedGridProfile>;
}): void {
	profileCache.update(id, (profile) => ({ ...profile, ...patch }));
}

export async function resolveLazyProfile(
	profile: LazyGridProfile,
): Promise<RenderedGridProfile | null> {
	const [resolved] = await getProfiles([profile.id]);
	if (!resolved || resolved.profileId !== profile.id) return null;
	return {
		type: "rendered",
		id: resolved.profileId,
		displayName: resolved.displayName ?? null,
		age: resolved.age,
		distance: resolved.distance ?? null,
		profilePhotosHashes: resolved.medias?.map((m) => m.mediaHash) ?? null,
		unread: profile.unread,
		onlineUntil: resolved.onlineUntil ?? null,
		seen: resolved.seen,
		isFavorite: resolved.isFavorite,
		isVisiting: profile.isVisiting,
		hasChattedInLast24Hrs:
			resolved.lastChatTimestamp !== null &&
			now() - resolved.lastChatTimestamp < 24 * 60 * 60 * 1000,
		rightNow: resolved.rightNow,
	};
}
