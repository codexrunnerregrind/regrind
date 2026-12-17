export type CaptureKind = "image" | "video" | "media";

const ACCEPT: Record<CaptureKind, string> = {
	image: "image/*",
	video: "video/*",
	media: "image/*,video/*",
};

let open: HTMLInputElement | null = null;

/**
 * Opens the system camera through the WebView's own capture input. Call it
 * straight from the tap: the input only opens under a user gesture. iOS offers
 * photo and video in one camera; Android opens video capture whenever video is
 * accepted, so it asks for one kind.
 */
export function captureMedia(kind: CaptureKind): Promise<File[]> {
	open?.remove();
	const input = document.createElement("input");
	input.type = "file";
	input.accept = ACCEPT[kind];
	input.capture = "environment";
	input.hidden = true;
	document.body.append(input);
	open = input;
	return new Promise((resolve) => {
		const done = (files: File[]) => {
			input.remove();
			if (open === input) open = null;
			resolve(files);
		};
		input.onchange = () => done(Array.from(input.files ?? []));
		input.oncancel = () => done([]);
		input.click();
	});
}
