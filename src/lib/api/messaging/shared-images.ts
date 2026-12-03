import z from "zod";

import { fetchRest } from "#lib/api/transport.ts";
import { mediaUrlSchema } from "#lib/model/media.ts";
import { unixTimestampMsSchema } from "#lib/model/types.ts";

const sharedImageSchema = z.object({
	mediaId: z.int().nonnegative(),
	// Null once the photo is gone; one such entry shouldn't fail the whole list.
	url: mediaUrlSchema.nullable(),
	takenOnGrindr: z.boolean().optional(),
	createdTs: unixTimestampMsSchema.nullable().optional(),
});

// Every photo they sent in this conversation, in one request.
export async function getImagesSharedWithMe(conversationId: string) {
	return await fetchRest(
		`/v5/chat/media/shared/images/with-me/${conversationId}`,
	).then((res) => {
		res.assertOk();
		const { images } = res.jsonParsed(
			z.object({ images: z.array(sharedImageSchema) }),
		);
		return images.flatMap(({ url, ...rest }) =>
			url === null ? [] : [{ ...rest, url }],
		);
	});
}
