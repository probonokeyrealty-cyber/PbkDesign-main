import { bridgeRequest } from './runtimeBridge';

type EvidenceRevision = { id: string; recordedAt: string; source: 'staff_verified' };
type EvidenceField<T> =
  | { status: 'confirmed' | 'unresolved'; value: T; revision: EvidenceRevision }
  | { status: 'missing' | 'conflicting' | 'unverified' };

export type SetterHandoff = {
  id: string;
  leadId: string;
  leadName: string;
  time: string;
  zone: string;
  participants: string;
  contactPlan: string;
  reviewEvidence?: {
    leadId: string;
    askingPrice: EvidenceField<number>;
    authority: EvidenceField<'confirmed' | 'unresolved'>;
  } | null;
  status: 'proposed' | 'reviewed' | 'accepted';
  proposedBy: string;
  proposedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  acceptedBy: string | null;
  acceptedAt: string | null;
};

type Proposal = Pick<
  SetterHandoff,
  'id' | 'leadId' | 'leadName' | 'time' | 'zone' | 'participants' | 'contactPlan'
> & {
  agreement: boolean;
  simulation: true;
};

const handoffsPath = '/api/ava/setter-handoffs';

export const setterHandoffInbox = (id: string) =>
  `/inbox?setterHandoff=${encodeURIComponent(id)}#inbox-setter-handoffs`;

export async function listSetterHandoffs(leadId?: string, signal?: AbortSignal) {
  const result = await bridgeRequest<{ handoffs: SetterHandoff[] }>({
    path: leadId ? `${handoffsPath}?leadId=${encodeURIComponent(leadId)}` : handoffsPath,
    signal,
  });
  if (!Array.isArray(result?.handoffs)) {
    throw new Error('The bridge did not return appointment handoffs.');
  }
  return result;
}

export function readSetterHandoff(id: string, signal?: AbortSignal) {
  return bridgeRequest<{ handoff: SetterHandoff }>({
    path: `${handoffsPath}/${encodeURIComponent(id)}`,
    signal,
  });
}

export function submitSetterHandoff(body: Proposal) {
  return bridgeRequest<{ handoff: SetterHandoff }>({ method: 'POST', path: handoffsPath, body });
}

export function decideSetterHandoff(id: string, action: 'review' | 'accept') {
  return bridgeRequest<{ handoff: SetterHandoff }>({
    method: 'PATCH',
    path: `${handoffsPath}/${encodeURIComponent(id)}`,
    body: { action },
  });
}
