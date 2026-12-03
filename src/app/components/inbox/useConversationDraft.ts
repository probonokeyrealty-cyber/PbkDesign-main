import { useMemo, useState, useSyncExternalStore } from 'react';
import { conversationDrafts, type ConversationDraftScope } from './conversationDraftStore';

export function useConversationDraft(scope: ConversationDraftScope) {
  const { namespace, threadId, leadId, channel, recipient } = scope;
  const entry = useMemo(() => {
    const store = conversationDrafts.get({ namespace, threadId, leadId, channel, recipient });
    const draft = store.getSnapshot().draft;
    return { store, recovered: Boolean(draft.body || draft.subject || draft.sendLater || draft.scheduledFor) };
  }, [namespace, threadId, leadId, channel, recipient]);
  const snapshot = useSyncExternalStore(entry.store.subscribe, entry.store.getSnapshot, entry.store.getSnapshot);
  const [reviewedEntry, setReviewedEntry] = useState<typeof entry | null>(null);
  return {
    store: entry.store,
    snapshot,
    reviewRequired: entry.recovered && reviewedEntry !== entry,
    confirmRecipient: () => setReviewedEntry(entry),
  };
}
