import { createContext } from "svelte";

import type { MessageDraft } from "#lib/model/messaging/messages.ts";
import type { ConversationProfile } from "../conversation-state.svelte";
import type { VoiceMessageComposer } from "./voice-message/voice-message-composer.svelte";

export type MessageComposerContext = () => {
	conversationId: string;
	disabled: boolean;
	sendMessages: (drafts: MessageDraft[]) => void | Promise<void>;
	voice: VoiceMessageComposer;
	recipient?: ConversationProfile | null;
};

export const [getMessageComposerContext, setMessageComposerContext] =
	createContext<MessageComposerContext>();
