const MAX_EDGE = 2048;
const QUALITY = 0.92;

/** The photo turned a quarter clockwise, as a JPEG at most `MAX_EDGE` across. */
export async function rotatePhoto(photo: Blob): Promise<Blob> {
	const bitmap = await createImageBitmap(photo);
	const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
	const width = Math.round(bitmap.width * scale);
	const height = Math.round(bitmap.height * scale);
	const canvas = document.createElement("canvas");
	canvas.width = height;
	canvas.height = width;
	const context = canvas.getContext("2d");
	if (context === null) throw new Error("No 2D context");
	context.translate(height, 0);
	context.rotate(Math.PI / 2);
	context.drawImage(bitmap, 0, 0, width, height);
	bitmap.close();
	return new Promise((resolve, reject) =>
		canvas.toBlob(
			(blob) =>
				blob === null
					? reject(new Error("Couldn't encode the photo"))
					: resolve(blob),
			"image/jpeg",
			QUALITY,
		),
	);
}
