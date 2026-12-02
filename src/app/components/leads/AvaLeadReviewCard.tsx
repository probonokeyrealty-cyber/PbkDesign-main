import { useState, type MouseEvent } from 'react';
import { Link, useHref, type LinkProps } from 'react-router';
import { ArrowRight, ClipboardCheck, Copy, RefreshCw } from 'lucide-react';
import { copyToClipboard } from '../../utils/fileExport';
import { fetchAvaLeadReviewRequest, type AvaLeadReview } from '../../utils/runtimeBridge';

const CONTACT_LABELS = {
  restricted: 'Contact blocked',
  recorded: 'Consent and DNC status on file',
  needs_review: 'Needs verification',
} as const;

const CONTACT_ROLE_LABELS = { seller: 'Seller', buyer: 'Buyer', agent: 'Agent' } as const;

const REVIEW_SECTIONS: Readonly<Record<string, { id: string; label: string }>> = {
  hold_contact: { id: 'lead-contactability', label: 'View contact restriction' },
  review_contact: { id: 'lead-contactability', label: 'Check consent and DNC' },
  confirm_property: { id: 'lead-property', label: 'Open property details' },
  review_qualification: { id: 'lead-timeline', label: 'Review seller timeline' },
  review_offer: { id: 'lead-numbers', label: 'Open saved underwriting' },
};

const CONSULTATION_REASONS = {
  contact_restricted: 'Skipped because the lead had a contact restriction.',
  property_address_missing: 'Skipped because the property address was missing.',
  elevated_score: 'Consulted because the lead score met the review threshold.',
  score_below_threshold: 'Skipped because the lead score was below the review threshold.',
  score_unavailable: 'Skipped because no lead score was available.',
  no_recognized_signal: 'Skipped because intake found no recognized risk signal.',
  probate_or_estate: 'Consulted because intake flagged an estate issue.',
  tenant_pressure: 'Consulted because intake flagged a tenancy issue.',
  debt_deadline: 'Consulted because intake flagged a possible debt deadline.',
} as const;

function consultationPath(directory: string, recordId: string) {
  return `${directory.replace(/\/$/, '')}/${encodeURIComponent(recordId)}`;
}

function ConsultationLinks({ path, specialist }: { path: string; specialist: 'Rex' | 'Hermes' }) {
  const href = useHref(path);
  const [copyStatus, setCopyStatus] = useState<string>();

  async function copyLink() {
    setCopyStatus(undefined);
    const copied = await copyToClipboard(new URL(href, window.location.href).href);
    setCopyStatus(copied ? 'Link copied' : 'Could not copy link');
  }

  return (
    <dd className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Link
        className="inline-flex min-h-11 items-center text-[var(--sky)] underline underline-offset-4"
        to={path}
        target="_blank"
        rel="noopener noreferrer"
      >
        View saved {specialist} consultation
      </Link>
      <button
        type="button"
        className="pbk-btn pbk-btn-ghost min-h-11"
        aria-label={`Copy link to saved ${specialist} consultation`}
        onClick={copyLink}
      >
        <Copy size={15} aria-hidden="true" />
        Copy link
      </button>
      <span role="status" className="text-xs text-[var(--text-secondary)]">
        {copyStatus}
      </span>
    </dd>
  );
}

export function AvaLeadReviewCard({
  leadId,
  analyzerLink,
  onJumpToSection,
  onEditRelationship,
  pipelineStages,
  onSuggestPipelineStage,
}: {
  leadId: string;
  analyzerLink: Pick<LinkProps, 'to' | 'state'>;
  onJumpToSection: (event: MouseEvent<HTMLAnchorElement>, sectionId: string) => void;
  onEditRelationship: () => void;
  pipelineStages?: { id: string; label: string; avaNextStepCode?: string }[];
  onSuggestPipelineStage?: (stageId: string) => void;
}) {
  const [review, setReview] = useState<AvaLeadReview>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [copyAllStatus, setCopyAllStatus] = useState<string>();
  const consultationDirectory = `/leads/${encodeURIComponent(leadId)}/consultations`;
  const consultationHref = useHref(consultationDirectory);

  async function runReview() {
    setReview(undefined);
    setError(false);
    setCopyAllStatus(undefined);
    setLoading(true);
    try {
      setReview(await fetchAvaLeadReviewRequest(leadId));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  const evidence = review?.evidence;
  const contactRole = evidence?.contact.role;
  const roleNames = contactRole?.roles.map((role) => CONTACT_ROLE_LABELS[role]).join(' / ');
  const showSellerQualification =
    evidence?.contact.status !== 'restricted' &&
    (!contactRole || (contactRole.status === 'recorded' && contactRole.roles[0] === 'seller'));
  const qualificationQuestions = evidence?.qualification.questions ?? [];
  const remainingQualification =
    evidence?.qualification.missing.filter(
      (field) => !qualificationQuestions.some((question) => question.field === field)
    ) ?? [];
  const intakeRecordedAt = review?.intakeReceipt?.createdAt;
  const nextStepCode = review?.nextStep.code;
  const pipelineStage = nextStepCode
    ? pipelineStages?.find((stage) => stage.avaNextStepCode === nextStepCode)
    : undefined;
  const reviewSection =
    nextStepCode && Object.hasOwn(REVIEW_SECTIONS, nextStepCode)
      ? REVIEW_SECTIONS[nextStepCode]
      : undefined;
  const decisions = review?.consultationDecisions;
  const consultationRecords = review?.consultationRecords ?? [];
  const specialists = (['Rex', 'Hermes'] as const).map((specialist) => ({
    specialist,
    reason: specialist === 'Rex' ? decisions?.rex : decisions?.hermes,
    record: consultationRecords.find((item) => item.specialist === specialist),
  }));
  const analysisDate = evidence?.underwriting.recordedAt
    ? new Date(evidence.underwriting.recordedAt)
    : null;

  async function copyAllLinks() {
    setCopyAllStatus(undefined);
    const lines = specialists.flatMap(({ specialist, record }) => {
      if (!record) return [];
      const savedAt = new Date(record.createdAt);
      const timestamp = Number.isFinite(savedAt.getTime())
        ? savedAt.toISOString()
        : 'Timestamp unavailable';
      const url = new URL(consultationPath(consultationHref, record.id), window.location.href);
      return `${specialist} consultation (${timestamp}) — ${url.href}`;
    });
    const copied = await copyToClipboard(lines.join('\n'));
    setCopyAllStatus(copied ? 'Links copied' : 'Could not copy links');
  }

  return (
    <section className="pbk-lead-portal-card space-y-3" aria-labelledby="ava-lead-review-heading">
      <header>
        <h2 id="ava-lead-review-heading">Ava lead review</h2>
        <ClipboardCheck size={19} aria-hidden="true" />
      </header>
      <p className="text-sm text-[var(--text-secondary)]">
        Review saved lead evidence and get a recommended next step. Calls, texts, and other provider
        actions require approval.
      </p>
      <button
        type="button"
        className="pbk-btn pbk-btn-ghost min-h-11"
        disabled={loading}
        onClick={runReview}
      >
        <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} aria-hidden="true" />
        {loading
          ? 'Reviewing lead…'
          : error
            ? 'Retry review'
            : review
              ? 'Run review again'
              : 'Run read-only review'}
      </button>
      <div aria-live="polite" aria-busy={loading}>
        {error && <p role="alert">The review couldn’t load for this lead. Try again.</p>}
        {review && evidence && (
          <>
            <div
              className="pbk-contact-record-status [overflow-wrap:anywhere]"
              data-blocked={evidence.contact.status === 'restricted'}
            >
              <span>Your next step</span>
              <strong>{review.nextStep.title}</strong>
              <span>{review.nextStep.detail}</span>
            </div>
            {reviewSection && (
              <a
                href={`#${reviewSection.id}`}
                className="pbk-btn pbk-btn-ghost mt-2 min-h-11"
                onClick={(event) => onJumpToSection(event, reviewSection.id)}
              >
                {reviewSection.label}
                <ArrowRight size={15} aria-hidden="true" />
              </a>
            )}
            {nextStepCode === 'clarify_contact_role' && (
              <button
                type="button"
                className="pbk-btn pbk-btn-ghost mt-2 min-h-11"
                onClick={onEditRelationship}
              >
                Edit contact relationship
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            )}
            {pipelineStage && onSuggestPipelineStage && (
              <a
                href="#lead-next-step"
                className="pbk-btn pbk-btn-ghost mt-2 min-h-11"
                onClick={(event) => {
                  onSuggestPipelineStage(pipelineStage.id);
                  onJumpToSection(event, 'lead-next-step');
                }}
              >
                Choose {pipelineStage.label} for review
              </a>
            )}
            {nextStepCode === 'review_underwriting' && (
              <Link {...analyzerLink} className="pbk-btn pbk-btn-ghost mt-2 min-h-11">
                Open Analyzer
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            )}
            <dl className="grid gap-2 text-sm [overflow-wrap:anywhere]">
              <div>
                <dt className="text-[var(--text-secondary)]">CRM property address</dt>
                <dd>{evidence.property.recorded ? 'On file' : 'Missing'}</dd>
              </div>
              <div>
                <dt className="text-[var(--text-secondary)]">Contact records</dt>
                <dd>{CONTACT_LABELS[evidence.contact.status]}</dd>
              </div>
              {contactRole && (
                <div>
                  <dt className="text-[var(--text-secondary)]">Contact role</dt>
                  <dd>
                    {contactRole.status === 'recorded'
                      ? `${roleNames} · Saved relationship`
                      : roleNames
                        ? `${roleNames} · Needs review`
                        : 'Needs review'}
                  </dd>
                </div>
              )}
              {intakeRecordedAt && (
                <div>
                  <dt className="text-[var(--text-secondary)]">Intake recorded</dt>
                  <dd>
                    <time dateTime={intakeRecordedAt}>
                      {new Date(intakeRecordedAt).toLocaleString()}
                    </time>
                  </dd>
                </div>
              )}
              {showSellerQualification && (
                <div>
                  <dt className="text-[var(--text-secondary)]">Seller qualification</dt>
                  <dd>
                    {qualificationQuestions.length ? (
                      <>
                        <ul className="list-disc space-y-1 pl-4">
                          {qualificationQuestions.map(({ field, text }) => (
                            <li key={field}>{text}</li>
                          ))}
                        </ul>
                        {remainingQualification.length > 0 && (
                          <span>Also missing {remainingQualification.join(', ')}</span>
                        )}
                      </>
                    ) : remainingQualification.length ? (
                      `Missing ${remainingQualification.join(', ')}`
                    ) : (
                      'Details on file'
                    )}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-[var(--text-secondary)]">Saved underwriting</dt>
                <dd>
                  {evidence.underwriting.recorded
                    ? 'ARV and MAO on file'
                    : 'Complete numbers unavailable'}
                  {analysisDate && Number.isFinite(analysisDate.getTime()) && (
                    <span> · {analysisDate.toLocaleDateString()}</span>
                  )}
                </dd>
              </div>
            </dl>
            {review.priceObjectionHistory && (
              <section
                className="mt-3 space-y-2 text-sm [overflow-wrap:anywhere]"
                aria-label="Ava price objection receipts"
              >
                <h3 className="font-semibold">Price objection decision receipts</h3>
                {review.priceObjectionHistory.status === 'unavailable' ? (
                  <p>Saved decision receipts are temporarily unavailable.</p>
                ) : review.priceObjectionHistory.receipts.length === 0 ? (
                  <p>No price objection decisions are recorded for this lead.</p>
                ) : (
                  <ul className="grid gap-3">
                    {review.priceObjectionHistory.receipts.map((receipt) => (
                      <li key={receipt.id}>
                        <time dateTime={receipt.createdAt}>
                          {new Date(receipt.createdAt).toLocaleString()}
                        </time>
                        <dl className="grid gap-1">
                          <div>
                            <dt>Skill version</dt>
                            <dd>{receipt.skillVersionId}</dd>
                          </div>
                          {receipt.analyzerRunId && (
                            <div>
                              <dt>Analyzer run</dt>
                              <dd>
                                {receipt.analyzerRunId} ·{' '}
                                <time dateTime={receipt.analyzerRecordedAt}>
                                  {new Date(receipt.analyzerRecordedAt).toLocaleString()}
                                </time>
                              </dd>
                            </div>
                          )}
                          <div>
                            <dt>Rollout</dt>
                            <dd>
                              {receipt.rolloutDecision === 'included'
                                ? 'Included'
                                : 'Outside rollout'}
                            </dd>
                          </div>
                          <div>
                            <dt>Decision</dt>
                            <dd>
                              {receipt.decision === 'selected' ? 'Skill selected' : 'Skill skipped'}
                            </dd>
                          </div>
                          <div>
                            <dt>Guardrails</dt>
                            <dd>
                              {receipt.speechBlocked
                                ? 'Speech blocked'
                                : {
                                    passed: 'Passed',
                                    blocked: 'Skill blocked',
                                    not_evaluated: 'Not evaluated',
                                  }[receipt.guardrailResult]}
                            </dd>
                          </div>
                          <div>
                            <dt>Action</dt>
                            <dd>
                              {
                                {
                                  skill_reply_sent: 'Skill reply sent to the call',
                                  other_reply_sent: 'Audio sent without verified skill use',
                                  audio_unconfirmed: 'Audio delivery unconfirmed',
                                  awaiting_speech_proof: 'Speech result unavailable',
                                }[receipt.action]
                              }
                            </dd>
                          </div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            <div className="mt-3 space-y-2 text-sm [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h3 className="font-semibold">Specialist decisions at intake</h3>
                {specialists.some(({ record }) => record) && (
                  <button
                    type="button"
                    className="pbk-btn pbk-btn-ghost min-h-11"
                    onClick={copyAllLinks}
                  >
                    <Copy size={15} aria-hidden="true" />
                    Copy all links
                  </button>
                )}
              </div>
              <span
                role="status"
                className="block text-xs text-[var(--text-secondary)] empty:hidden"
              >
                {copyAllStatus}
              </span>
              {decisions?.version !== 1 && (
                <p>
                  {decisions === null
                    ? 'Reasons weren’t recorded at intake.'
                    : 'Intake reasons are unavailable.'}
                </p>
              )}
              {(decisions?.version === 1 || consultationRecords.length > 0) && (
                <dl className="grid gap-2">
                  {specialists.map(({ specialist, reason, record }) => {
                    if (!reason && !record) return null;
                    return (
                      <div key={specialist}>
                        <dt className="text-[var(--text-secondary)]">{specialist}</dt>
                        {reason && <dd>{CONSULTATION_REASONS[reason] || 'Reason unavailable.'}</dd>}
                        {record && (
                          <ConsultationLinks
                            path={consultationPath(consultationDirectory, record.id)}
                            specialist={specialist}
                          />
                        )}
                      </div>
                    );
                  })}
                </dl>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
