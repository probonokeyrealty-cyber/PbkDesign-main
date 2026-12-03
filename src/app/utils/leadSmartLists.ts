import { resolveLeadWorkflowDisplay } from './leadTriage';

export const leadSmartLists = [
  ['all', 'All'],
  ['realtors', 'Realtors'],
  ['investors', 'Investors'],
  ['ava', 'Ava'],
  ['jv-partners', 'JV Partners'],
  ['homeowners', 'Homeowners'],
] as const;

export type LeadSmartList = (typeof leadSmartLists)[number][0];

const audienceLabels: Record<Exclude<LeadSmartList, 'all' | 'ava'>, readonly string[]> = {
  realtors: [
    'agent',
    'realtor',
    'realtors',
    'broker',
    'real estate agent',
    'real estate broker',
    'listing agent',
    'buyer agent',
  ],
  investors: ['investor', 'investors', 'real estate investor', 'cash buyer', 'cash buyers'],
  'jv-partners': [
    'jv',
    'jv partner',
    'jv partners',
    'joint venture partner',
    'joint venture partners',
  ],
  homeowners: [
    'homeowner',
    'homeowners',
    'home owner',
    'owner',
    'property owner',
    'owner occupant',
    'seller',
  ],
};

type LeadFields = Record<string, unknown>;

function fields(value: unknown): LeadFields {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as LeadFields) : {};
}

function normalizeLabel(value: unknown) {
  return typeof value === 'string'
    ? value
        .toLowerCase()
        .trim()
        .replace(/[_\s-]+/g, ' ')
    : '';
}

export function readLeadSmartList(value: string | null): LeadSmartList {
  return leadSmartLists.find(([id]) => id === value)?.[0] ?? 'all';
}

export function matchesLeadSmartList(lead: LeadFields, list: LeadSmartList) {
  if (list === 'all') return true;
  if (list === 'ava') return resolveLeadWorkflowDisplay(lead).assignment.isAva;

  const relationship = fields(lead.ghlRelationship);
  if (Array.isArray(relationship.roles) && relationship.roles.includes(list)) return true;

  const profile = fields(lead.leadProfile ?? lead.lead_profile);
  const tags = [lead.tags, profile.tags].flatMap((value) =>
    Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []
  );
  const labels = [lead, profile].flatMap((value) => {
    const seller = fields(value.seller);
    return [
      value.participantRole,
      value.participant_role,
      value.ownerType,
      value.owner_type,
      value.relationship,
      seller.relationshipToProperty,
      seller.relationship_to_property,
    ];
  });
  return [...labels, ...tags].some((label) => audienceLabels[list].includes(normalizeLabel(label)));
}
