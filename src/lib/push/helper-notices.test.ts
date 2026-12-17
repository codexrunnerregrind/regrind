import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PSEUDO_MESSAGE } from "#lib/i18n/fixtures/pseudo-message.ts";
import { setLocale, SOURCE_LOCALE } from "#lib/i18n/index.ts";
import { resetPlatform, runningOn } from "#lib/test/platform.ts";
import { offerHelperSetup, watchHelperNotices } from "./helper-notices";

const mocks = vi.hoisted(() => ({
	listen: vi.fn(),
	unlisten: vi.fn(),
	toastError: vi.fn(),
	toastInfo: vi.fn(),
	invoke: vi.fn(),
	goto: vi.fn(),
	handlers: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("svelte-sonner", () => ({
	toast: { error: mocks.toastError, info: mocks.toastInfo },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("$app/navigation", () => ({ goto: mocks.goto }));

const STOPPED =
	"Push notifications stopped because Open Grind’s server failed its security check.";
const OUTDATED = "Update ReGrind to keep push notifications.";
const DAMAGED = "Push notifications stopped working. Set them up again.";
const MISSING = "Open Grind Notifications isn’t installed";

const SET_UP = { label: "Set up", onClick: expect.any(Function) };

function shown(id: string) {
	return { id, action: SET_UP };
}

function deliver(event: string): void {
	const handler = mocks.handlers.get(event);
	if (handler === undefined) throw new Error(`Nothing listens to ${event}`);
	handler({ payload: null });
}

beforeEach(() => {
	vi.resetAllMocks();
	mocks.handlers.clear();
	mocks.listen.mockImplementation(
		(event: string, handler: (event: { payload: unknown }) => void) => {
			mocks.handlers.set(event, handler);
			return Promise.resolve(mocks.unlisten);
		},
	);
	runningOn("ios");
});

afterEach(async () => {
	resetPlatform();
	await setLocale({ locale: SOURCE_LOCALE });
});

describe("the helper notices on iOS", () => {
	it("says push notifications stopped when the helper’s server fails its security check", () => {
		watchHelperNotices();

		deliver("push-helper-stopped");

		expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
			STOPPED,
			shown("push-helper-stopped"),
		);
	});

	it("asks for an update when the helper’s server runs an unapproved image", () => {
		watchHelperNotices();

		deliver("push-helper-outdated");

		expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
			OUTDATED,
			shown("push-helper-outdated"),
		);
	});

	it("asks to set push notifications up again when its ledger was damaged", () => {
		watchHelperNotices();

		deliver("push-helper-damaged");

		expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
			DAMAGED,
			shown("push-helper-damaged"),
		);
	});

	it("says the helper isn’t installed when push notifications can’t be turned on again without it", () => {
		watchHelperNotices();

		deliver("push-helper-missing");

		expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
			MISSING,
			shown("push-helper-missing"),
		);
	});

	it("keeps each notice under its own toast", () => {
		watchHelperNotices();

		deliver("push-helper-stopped");
		deliver("push-helper-outdated");
		deliver("push-helper-damaged");
		deliver("push-helper-missing");
		deliver("push-helper-stopped");

		expect(mocks.toastError.mock.calls).toEqual([
			[STOPPED, shown("push-helper-stopped")],
			[OUTDATED, shown("push-helper-outdated")],
			[DAMAGED, shown("push-helper-damaged")],
			[MISSING, shown("push-helper-missing")],
			[STOPPED, shown("push-helper-stopped")],
		]);
	});

	it("stops listening to every notice when released", async () => {
		const release = watchHelperNotices();

		release();

		await vi.waitFor(() => expect(mocks.unlisten).toHaveBeenCalledTimes(4));
	});

	it("words each notice in the active locale", async () => {
		watchHelperNotices();
		await setLocale({ locale: "en-XA" });

		deliver("push-helper-stopped");
		deliver("push-helper-outdated");
		deliver("push-helper-damaged");
		deliver("push-helper-missing");

		expect(mocks.toastError).toHaveBeenCalledTimes(4);
		for (const [message] of mocks.toastError.mock.calls)
			expect(message).toMatch(PSEUDO_MESSAGE);
	});
});

describe("the helper notice button", () => {
	it("opens the notification settings", () => {
		watchHelperNotices();

		deliver("push-helper-damaged");
		const options = mocks.toastError.mock.lastCall?.[1] as ReturnType<
			typeof shown
		>;
		options.action.onClick();

		expect(mocks.goto).toHaveBeenCalledExactlyOnceWith(
			"/settings/app#push-notifications",
		);
	});
});

describe("the first-run setup offer", () => {
	beforeEach(() => localStorage.clear());

	function answering(state: string): void {
		mocks.invoke.mockResolvedValue({ state });
	}

	it.each(["off", "notInstalled"])(
		"points to the setting when push is %s",
		async (state) => {
			answering(state);

			offerHelperSetup();

			await vi.waitFor(() =>
				expect(mocks.toastInfo).toHaveBeenCalledExactlyOnceWith(
					"Push notifications",
					expect.objectContaining({ action: SET_UP }),
				),
			);
		},
	);

	it("stays quiet when push is already on", async () => {
		answering("paired");

		offerHelperSetup();

		await vi.waitFor(() =>
			expect(
				localStorage.getItem("push-helper-setup-offered"),
			).not.toBeNull(),
		);
		expect(mocks.toastInfo).not.toHaveBeenCalled();
	});

	it("offers only once", async () => {
		answering("off");

		offerHelperSetup();
		await vi.waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledOnce());
		offerHelperSetup();
		await Promise.resolve();

		expect(mocks.invoke).toHaveBeenCalledOnce();
		expect(mocks.toastInfo).toHaveBeenCalledOnce();
	});

	it("offers nothing once released before the state arrives", async () => {
		answering("off");

		offerHelperSetup()();
		await Promise.resolve();
		await Promise.resolve();

		expect(mocks.toastInfo).not.toHaveBeenCalled();
		expect(localStorage.getItem("push-helper-setup-offered")).toBeNull();
	});

	it.each(["android", "linux", "macos", "windows"] as const)(
		"never asks on %s",
		(platform) => {
			runningOn(platform);

			offerHelperSetup()();

			expect(mocks.invoke).not.toHaveBeenCalled();
		},
	);
});

describe("the helper notices elsewhere", () => {
	it.each(["android", "linux", "macos", "windows"] as const)(
		"listen for nothing on %s",
		(platform) => {
			runningOn(platform);

			watchHelperNotices()();

			expect(mocks.listen).not.toHaveBeenCalled();
			expect(mocks.unlisten).not.toHaveBeenCalled();
		},
	);
});
