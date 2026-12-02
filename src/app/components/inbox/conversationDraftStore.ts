export type ConversationDraft = {
  body: string;
  subject: string;
  sendLater: boolean;
  scheduledFor: string;
};

export type ConversationDraftScope = {
  namespace: string;
  threadId: string;
  leadId: string;
  channel: 'sms' | 'email';
  recipient: string;
};

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type DraftSnapshot = {
  draft: ConversationDraft;
  held: string[];
  revision: number;
  warning: string | null;
};

const emptyDraft = (): ConversationDraft => ({ body: '', subject: '', sendLater: false, scheduledFor: '' });
const recoveryWarning = 'Draft recovery is unavailable. Keep this conversation open to protect your work.';

export function createMemoryDraftNamespaces() {
  const contexts = new Map<string, string>();
  return {
    get(context: string) {
      let namespace = contexts.get(context);
      if (!namespace) {
        namespace = `memory:${globalThis.crypto?.randomUUID?.() || Math.random()}`;
        contexts.set(context, namespace);
      }
      return namespace;
    },
  };
}

export async function conversationDraftNamespace(endpoint: string, credential: string): Promise<string | null> {
  if (!endpoint || !credential || !globalThis.crypto?.subtle) return null;
  const input = new TextEncoder().encode(JSON.stringify([endpoint, credential]));
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function conversationDraftKey(scope: ConversationDraftScope): string | null {
  if (!/^[a-f0-9]{64}$/.test(scope.namespace) || !scope.threadId || !scope.leadId || !scope.recipient) return null;
  return `pbk:conversation-draft:v1:${JSON.stringify([
    scope.namespace, scope.threadId, scope.leadId, scope.channel, scope.recipient,
  ])}`;
}

function validDraft(value: unknown): value is ConversationDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const draft = value as Record<string, unknown>;
  return typeof draft.body === 'string' && typeof draft.subject === 'string' &&
    typeof draft.sendLater === 'boolean' && typeof draft.scheduledFor === 'string';
}

function submissionKey(draft: ConversationDraft) {
  return JSON.stringify([draft.body.trim(), draft.subject.trim(), draft.sendLater, draft.sendLater ? draft.scheduledFor : '']);
}

function createStore(scope: ConversationDraftScope, accessStorage: () => DraftStorage | null) {
  const key = conversationDraftKey(scope);
  const listeners = new Set<() => void>();
  let snapshot: DraftSnapshot = { draft: emptyDraft(), held: [], revision: 0, warning: null };
  let invalidSavedSlot = false;
  try {
    const storage = key ? accessStorage() : null;
    if (!storage) snapshot.warning = recoveryWarning;
    const raw = storage && key ? storage.getItem(key) : null;
    if (raw !== null) {
      const saved = JSON.parse(raw);
      if (saved?.version !== 1 || saved?.key !== key || !validDraft(saved?.draft) ||
        !Array.isArray(saved.held) || !saved.held.every((item: unknown) => typeof item === 'string')) {
        throw new Error('Invalid saved draft');
      }
      snapshot = { ...snapshot, draft: { ...saved.draft }, held: [...saved.held] };
    }
  } catch {
    // Keep unreadable saved bytes intact rather than replacing an unknown draft.
    invalidSavedSlot = true;
    snapshot.warning = recoveryWarning;
  }

  function publish(draft: ConversationDraft, held: string[], revision: number) {
    let warning: string | null = null;
    try {
      const storage = !invalidSavedSlot && key ? accessStorage() : null;
      if (!storage || !key) throw new Error('Draft storage unavailable');
      if (!draft.body && !draft.subject && !draft.sendLater && !draft.scheduledFor && !held.length) storage.removeItem(key);
      else storage.setItem(key, JSON.stringify({ version: 1, key, draft, held }));
    } catch { warning = recoveryWarning; }
    snapshot = { draft, held, revision, warning };
    listeners.forEach(listener => listener());
    return !warning;
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(patch: Partial<ConversationDraft>) {
      publish({ ...snapshot.draft, ...patch }, snapshot.held, snapshot.revision + 1);
    },
    isSubmissionHeld: () => snapshot.held.includes(submissionKey(snapshot.draft)),
    beginSubmission() {
      const fingerprint = submissionKey(snapshot.draft);
      if (snapshot.held.includes(fingerprint)) return null;
      const revision = snapshot.revision;
      // Record uncertainty before dispatch, including renderer loss before the response.
      publish(snapshot.draft, [...snapshot.held, fingerprint], revision);
      let finished = false;
      return {
        finish(hold: boolean, clearAcceptedRevision: boolean) {
          if (finished) return;
          finished = true;
          if (hold) return;
          const clear = clearAcceptedRevision && snapshot.revision === revision;
          publish(clear ? emptyDraft() : snapshot.draft,
            snapshot.held.filter(item => item !== fingerprint), snapshot.revision + (clear ? 1 : 0));
        },
      };
    },
  };
}

export function createConversationDraftRegistry(accessStorage: () => DraftStorage | null) {
  const stores = new Map<string, ReturnType<typeof createStore>>();
  return {
    get(scope: ConversationDraftScope) {
      const identity = JSON.stringify([scope.namespace, scope.threadId, scope.leadId, scope.channel, scope.recipient]);
      let store = stores.get(identity);
      if (!store) {
        store = createStore(scope, accessStorage);
        stores.set(identity, store);
      }
      return store;
    },
  };
}

export const conversationDrafts = createConversationDraftRegistry(() =>
  typeof window === 'undefined' ? null : window.sessionStorage);
