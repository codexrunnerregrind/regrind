// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { HelperState } from "#lib/push/helper.ts";
import HelperFastModeSetting from "./HelperFastModeSetting.svelte";

const mocks = vi.hoisted(() => ({
	helperState: vi.fn<() => Promise<HelperState>>(),
	turnOnHelper: vi.fn<() => Promise<HelperState>>(),
	cancelHelperPairing: vi.fn<() => Promise<HelperState>>(),
	turnOffHelper: vi.fn<() => Promise<HelperState>>(),
	followHelperState:
		vi.fn<(handler: (state: HelperState) => void) => () => void>(),
	showErrorToast: vi.fn(),
}));

vi.mock("#lib/push/helper.ts", () => ({
	helperState: mocks.helperState,
	turnOnHelper: mocks.turnOnHelper,
	cancelHelperPairing: mocks.cancelHelperPairing,
	turnOffHelper: mocks.turnOffHelper,
	followHelperState: mocks.followHelperState,
}));
vi.mock("#lib/api/error-toast.ts", () => ({
	showErrorToast: mocks.showErrorToast,
}));

beforeEach(() => {
	for (const mock of Object.values(mocks)) mock.mockReset();
	mocks.followHelperState.mockReturnValue(() => {});
});

afterEach(cleanup);

describe("HelperFastModeSetting", () => {
	it("turns Fast Mode on and shows the pairing state", async () => {
		mocks.turnOnHelper.mockResolvedValue("pairing");
		render(HelperFastModeSetting, { initialState: "off" });

		await fireEvent.click(screen.getByRole("button", { name: "Turn on" }));

		expect(mocks.turnOnHelper).toHaveBeenCalledOnce();
		await waitFor(() =>
			expect(
				screen.getByText("Waiting for Open Grind Notifications"),
			).toBeTruthy(),
		);
		expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
	});

	it("offers no action until the helper app is installed", () => {
		render(HelperFastModeSetting, { initialState: "notInstalled" });

		expect(
			screen.getByText("Needs the Open Grind Notifications app"),
		).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
	});

	it("follows the states Rust publishes", async () => {
		let publish: (state: HelperState) => void = () => {};
		mocks.followHelperState.mockImplementation((handler) => {
			publish = handler;
			return () => {};
		});
		render(HelperFastModeSetting, { initialState: "pairing" });

		publish("paired");

		await waitFor(() =>
			expect(
				screen.getByText("Delivered by Open Grind Notifications"),
			).toBeTruthy(),
		);
		expect(screen.getByRole("button", { name: "Turn off" })).toBeTruthy();
	});

	it("reports a failed turn-on and reads the state again", async () => {
		mocks.turnOnHelper.mockRejectedValue(new Error("no"));
		mocks.helperState.mockResolvedValue("off");
		render(HelperFastModeSetting, { initialState: "off" });

		await fireEvent.click(screen.getByRole("button", { name: "Turn on" }));

		await waitFor(() =>
			expect(mocks.showErrorToast).toHaveBeenCalledOnce(),
		);
		expect(mocks.helperState).toHaveBeenCalledOnce();
	});
});
