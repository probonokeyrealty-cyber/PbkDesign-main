import { bridgeRequest } from './runtimeBridge';
export type SetupAction = {
  action: string;
  label: string;
  provider: string;
  handoff: string;
  executionAvailable: boolean;
  reason: string;
};
export type SetupStatus = {
  ok: boolean;
  storageAvailable: boolean;
  canRequestApproval: boolean;
  nativeWritesBlocked: boolean;
  actions: SetupAction[];
};
export type SetupEvidence = {
  checkedAt: string;
  email?: {
    state: string;
    inventoryComplete: boolean;
    senders: { target: string; state: string; issue: string | null; nextStep: string }[];
  };
  phone?: { state: string; numbers: { target: string; state: string }[] };
  registrar?: { state: string; reason: string };
  website?: { state: string; reason: string };
};
export type SetupJob = {
  id: string;
  version: number;
  action: string;
  target: string;
  status: string;
  reason?: string;
  quote?: {
    currency: string;
    additionalMinor: number;
    recurringMinor: number;
    term: string;
    expiresAt: string;
    taxIncluded: boolean;
  } | null;
  approvalId?: string;
  updatedAt: string;
  history: { status: string; actor: string; at: string }[];
};
export const fetchSetupStatus = () =>
  bridgeRequest<SetupStatus>({ path: '/api/channel-setup/status' });
export const inspectSetup = () =>
  bridgeRequest<{ ok: boolean; evidence: SetupEvidence }>({ path: '/api/channel-setup/inspect' });
export const listSetupJobs = () =>
  bridgeRequest<{ ok: boolean; jobs: SetupJob[] }>({ path: '/api/channel-setup/jobs' });
export const createSetupJob = (action: string, target: string) =>
  bridgeRequest<{ ok: boolean; job: SetupJob }>({
    method: 'POST',
    path: '/api/channel-setup/jobs',
    body: { action, target },
  });
export const advanceSetupJob = (
  job: SetupJob,
  step: 'quote' | 'approval' | 'resume' | 'verify' | 'reconcile' | 'cancel',
  ceilingMinor?: number
) =>
  bridgeRequest<{ ok: boolean; job: SetupJob }>({
    method: 'POST',
    path: `/api/channel-setup/jobs/${encodeURIComponent(job.id)}/${step}`,
    body: { version: job.version, ceilingMinor },
  });
