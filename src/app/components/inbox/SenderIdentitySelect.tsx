import {
  Check,
  ChevronDown,
  Mail,
  MessageSquare,
  Phone,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { CommunicationSenderIdentity } from '../../utils/runtimeBridge';
import { getSenderRestrictionReason } from '../../routes/conversationRuntimeLogic.js';

type SenderIdentitySelectProps = {
  identities: CommunicationSenderIdentity[];
  selectedId: string;
  recommendedId?: string;
  presentationChannel?: 'sms' | 'email' | 'call';
  loading?: boolean;
  disabled?: boolean;
  onChange: (identityId: string) => void;
};

function providerLabel(provider = '') {
  const normalized = provider.toLowerCase();
  if (normalized === 'telnyx') return 'Telnyx';
  if (normalized === 'instantly') return 'Instantly';
  return provider || 'Provider';
}

function accountLabel(channel = '') {
  return channel === 'call' ? 'Calling line' : channel === 'sms' ? 'Texting line' : 'Email account';
}

export function SenderIdentitySelect({
  identities,
  selectedId,
  recommendedId = '',
  presentationChannel,
  loading = false,
  disabled = false,
  onChange,
}: SenderIdentitySelectProps) {
  const selected = identities.find((identity) => identity.id === selectedId) || null;
  const selectedRestriction = selected ? getSenderRestrictionReason(selected) : '';
  const senderLabel = selected
    ? `Send from: ${selected.address || selected.label}`
    : 'Choose a sending account or number';

  return (
    <div className="pbk-sender-select">
      <span className="pbk-sender-select-label">From</span>
      <label
        className={`pbk-sender-select-control ${selectedRestriction ? 'restricted' : ''}`}
        title={selectedRestriction || senderLabel}
      >
        <span className="pbk-sender-provider-icon" aria-hidden="true">
          {(presentationChannel || selected?.channel) === 'call' ? (
            <Phone size={14} />
          ) : (presentationChannel || selected?.channel) === 'email' ? (
            <Mail size={14} />
          ) : (
            <MessageSquare size={14} />
          )}
        </span>
        <span className="pbk-sender-select-copy">
          <strong>
            {loading
              ? 'Loading senders'
              : selected?.address || 'Choose a sender'}
          </strong>
          <small>
            {selected
              ? `${accountLabel(presentationChannel || selected.channel)} - ${
                  selectedRestriction || selected.healthStatus || 'status not confirmed'
                }`
              : 'Connected phone numbers and email accounts'}
          </small>
        </span>
        <span className="pbk-sender-select-badges" aria-hidden="true">
          {selected?.id === recommendedId && (
            <span title="Recommended for this conversation">
              <Sparkles size={12} />
              Recommended
            </span>
          )}
          {selected?.isWorkspaceDefault && <span>Default</span>}
          {selectedRestriction ? <ShieldAlert size={14} /> : selected ? <Check size={14} /> : null}
        </span>
        <ChevronDown size={14} aria-hidden="true" />
        <select
          id="conversation-sender-identity"
          name="senderIdentityId"
          aria-label={senderLabel}
          value={selectedId}
          disabled={disabled || loading}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">
            {loading
              ? 'Loading connected senders'
              : identities.length
                ? 'Choose a sender'
                : 'No connected sending accounts'}
          </option>
          {identities.map((identity) => {
            const restriction = getSenderRestrictionReason(identity);
            const recommended = identity.id === recommendedId;
            return (
              <option key={identity.id} value={identity.id} disabled={Boolean(restriction)}>
                {recommended ? 'Recommended - ' : ''}
                {identity.address || identity.label} - {accountLabel(presentationChannel || identity.channel)}
                {restriction ? ` - ${restriction}` : ''}
              </option>
            );
          })}
        </select>
      </label>
      {identities.length > 0 && (
        <details className="pbk-sender-source-details">
          <summary>Source details</summary>
          <ul>
            {identities.map(identity => (
              <li key={identity.id}>{identity.address} - {providerLabel(identity.provider)}{identity.label ? ` - ${identity.label}` : ''}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
