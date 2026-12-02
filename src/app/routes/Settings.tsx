import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  Database,
  ExternalLink,
  FileText,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { PbkDataSource } from '../../components/pbk/index';
import { PhoneNumbersPanel } from '../components/PhoneNumbersPanel';
import { useRuntimeSnapshot } from '../hooks/useRuntimeSnapshot';
import { lastCompletedPublicMarketRun, readSavedRaleighReceipt } from '../utils/publicMarketStatus';
import type { SavedRaleighReceipt } from '../utils/publicMarketStatus';
import {
  fetchObservabilityStatusRequest,
  fetchReleaseStatusRequest,
  fetchVectorCapacityStatusRequest,
  updateAdminTaskDecision,
  type ObservabilityStatusResponse,
  type ReleaseStatusComponent,
  type ReleaseStatusResponse,
  type VectorCapacityStatusResponse,
} from '../utils/runtimeBridge';

type ReadinessState = 'ready' | 'partial' | 'missing' | 'unknown';

function readinessFor(meta: Record<string, unknown> | undefined): ReadinessState {
  if (!meta) return 'unknown';
  if (meta.ready) return 'ready';
  if (
    meta.configured ||
    meta.registryConfigured ||
    meta.workflowConfigured ||
    meta.composeReady ||
    meta.targetsConfigured
  ) {
    return 'partial';
  }
  return 'missing';
}

function readinessForProvider(meta: Record<string, unknown> | undefined): ReadinessState {
  if (!meta) return 'unknown';
  if (typeof meta.voiceReady === 'boolean' || typeof meta.messagingReady === 'boolean') {
    if (meta.voiceReady === true && meta.messagingReady === true) return 'ready';
    if (meta.configured === true || meta.voiceReady === true || meta.messagingReady === true) {
      return 'partial';
    }
    return 'missing';
  }
  if (meta.ready === true) return 'ready';
  if (meta.configured === true) return 'partial';
  if (meta.ready === false || meta.configured === false) return 'missing';
  return 'unknown';
}

function describeProvider(meta: Record<string, unknown> | undefined) {
  const state = readinessForProvider(meta);
  if (state === 'unknown') return 'Status unavailable';
  if (state === 'ready') return 'Ready';
  if (state === 'partial') {
    return meta?.ready === false || meta?.voiceReady === false || meta?.messagingReady === false
      ? 'Setup incomplete'
      : 'Configured';
  }
  return 'Needs setup';
}

function describeTooling(meta: Record<string, unknown> | undefined) {
  if (meta?.kind === 'public_market_worker') {
    if (meta.state === 'verified')
      return meta.ready === true ? 'Completed and cleaned' : 'Not recently verified';
    return (
      (
        {
          disabled: 'Disabled',
          configuration_missing: 'Needs setup',
          unverified: 'Approval required',
          connected_unverified: 'Connected, execution unverified',
          connection_unverified: 'Connection unverified',
          running: 'Running',
          unavailable: 'Job unavailable',
          cleanup_unconfirmed: 'Cleanup unconfirmed',
        } as Record<string, string>
      )[String(meta.state)] ?? 'Not reported by this bridge'
    );
  }
  const state = readinessFor(meta);
  if (state === 'unknown') return 'Waiting on bridge';
  if (state === 'ready') return 'Ready';
  if (state === 'partial') return 'Needs one more step';
  return 'Needs setup';
}

function toNumber(value: unknown, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function formatBytes(value: unknown) {
  const bytes = Math.max(0, toNumber(value));
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let amount = bytes / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && amount >= 1024; index += 1) {
    amount /= 1024;
    unit = units[index];
  }
  return `${amount >= 10 ? amount.toFixed(0) : amount.toFixed(1)} ${unit}`;
}

function formatCount(value: unknown) {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(
    Math.max(0, toNumber(value))
  );
}

function formatRuntimeStatus(status: unknown) {
  const normalized = String(status || 'pending').toLowerCase();
  if (normalized === 'provider_missing') return 'Provider key missing';
  if (normalized === 'queued') return 'Queued for worker';
  if (normalized === 'queued_for_approval') return 'Queued for approval';
  if (normalized === 'pending') return 'Waiting';
  if (normalized === 'approved') return 'Approved';
  if (normalized === 'rejected') return 'Declined';
  if (normalized === 'complete') return 'Complete';
  if (normalized === 'failed') return 'Delivery failed';
  return normalized ? normalized.replace(/_/g, ' ') : 'No data yet';
}

const DOT_CLASS: Record<ReadinessState, string> = {
  ready: 'bg-emerald-500',
  partial: 'bg-amber-500',
  missing: 'bg-amber-500',
  unknown: 'bg-slate-500',
};
const PROVIDER_ICONS = { telnyx: Phone, instantly: Mail, docs: FileText };
const TOOLING_CARD_FALLBACK_COUNT = 11;

type SettingsAdminDecisionDraft = {
  taskId: string;
  status: 'approved' | 'rejected';
  provider: string;
  action: string;
  summary: string;
};

type SettingsRuntimeCard = {
  id: string;
  label: string;
  meta: Record<string, unknown> | undefined;
  savedCompletion?: { checked: boolean; completedAt: string | null };
};

type SettingsProvider = SettingsRuntimeCard & {
  id: keyof typeof PROVIDER_ICONS;
  note?: string;
};

type SettingsStat = {
  label: string;
  value: string;
  detail: string;
  tone?: 'sky' | 'lime' | 'amber';
};

type DiagnosticReport<T> = {
  data: T | null;
  checkedAt: string;
  unavailable: boolean;
};

const EMPTY_REPORT = { data: null, checkedAt: '', unavailable: false };

function updateDiagnosticReport<T extends { ok: boolean }>(
  previous: DiagnosticReport<T>,
  result: PromiseSettledResult<T>,
  checkedAt: string
): DiagnosticReport<T> {
  if (result.status !== 'fulfilled' || result.value?.ok !== true) {
    return { ...previous, unavailable: true };
  }
  return { data: result.value, checkedAt, unavailable: false };
}

function DiagnosticTime({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

function PreviousDiagnosticNote({
  label,
  report,
}: {
  label: string;
  report: DiagnosticReport<unknown>;
}) {
  if (!report.unavailable || !report.checkedAt) return null;
  return (
    <p className="pbk-settings-previous-report">
      Last successful {label} report <DiagnosticTime value={report.checkedAt} />
    </p>
  );
}

function StatusDot({ state }: { state: ReadinessState }) {
  return (
    <span
      aria-hidden="true"
      className={['inline-block h-2 w-2 rounded-full', DOT_CLASS[state]].join(' ')}
    />
  );
}

function SettingsSourceRail() {
  return (
    <div className="pbk-settings-source-rail" aria-label="Settings data sources">
      <PbkDataSource endpoint="GET /state" status="ships" note="runtime settings and admin queue" />
      <PbkDataSource endpoint="GET /api/quotas" status="ships" note="provider readiness cards" />
      <PbkDataSource
        endpoint="GET /api/tooling/status"
        status="ships"
        note="support system health"
      />
      <PbkDataSource endpoint="PUT /api/admin/tasks/:id" status="ships" note="admin decisions" />
      <PbkDataSource
        endpoint="GET/PATCH /api/settings"
        status="ships"
        note="operator mode and runtime preferences"
      />
      <PbkDataSource
        endpoint="GET /api/observability/status"
        status="ships"
        note="canonical metrics dashboard health"
      />
      <PbkDataSource
        endpoint="GET /api/release/status"
        status="ships"
        note="deploy/release readiness"
      />
      <PbkDataSource
        endpoint="GET /api/vector/capacity"
        status="ships"
        note="pgvector capacity and index evidence"
      />
    </div>
  );
}

function SettingsStatRibbon({ stats }: { stats: SettingsStat[] }) {
  return (
    <div className="pbk-settings-grid" aria-label="Settings summary">
      {stats.map((stat) => (
        <div key={stat.label} className="pbk-settings-stat">
          <div className="l">{stat.label}</div>
          <div className={['v', stat.tone || ''].join(' ').trim()}>{stat.value}</div>
          <div className="delta">{stat.detail}</div>
        </div>
      ))}
    </div>
  );
}

function SettingsHero({
  loading,
  error,
  hasSnapshot,
  onRefresh,
}: {
  loading: boolean;
  error: string | null | undefined;
  hasSnapshot: boolean;
  onRefresh: () => void;
}) {
  return (
    <section className="pbk-settings-hero">
      <div className="pbk-settings-hero-top">
        <h1>Settings</h1>
        <button
          type="button"
          className="pbk-settings-refresh"
          onClick={onRefresh}
          disabled={loading}
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          {loading ? 'Refreshing' : 'Refresh settings'}
        </button>
      </div>
      {error && (
        <p className="pbk-settings-status" role="status">
          {hasSnapshot
            ? 'Showing last known settings. Refresh failed.'
            : 'Settings are unavailable. Try refreshing.'}
        </p>
      )}
    </section>
  );
}

function SettingsProviderCard({ card }: { card: SettingsProvider }) {
  const state = readinessForProvider(card.meta);
  const Icon = PROVIDER_ICONS[card.id];
  const note = card.note || String(card.meta?.note || '');
  const capabilities = [
    typeof card.meta?.voiceReady === 'boolean' && (card.meta.voiceReady ? 'Calls ready' : 'Calls need setup'),
    typeof card.meta?.messagingReady === 'boolean' && (card.meta.messagingReady ? 'SMS ready' : 'SMS needs setup'),
  ].filter(Boolean);
  return (
    <section className="pbk-settings-provider-card">
      <div className="pbk-settings-provider-name">
        <span className="pbk-settings-provider-icon">
          <Icon size={17} aria-hidden="true" />
        </span>
        <div>
          <h3>{card.label}</h3>
          {capabilities.length > 0 && <p>{capabilities.join(' · ')}</p>}
          {note && <p>{note}</p>}
        </div>
      </div>
      <span className="pbk-settings-provider-status" data-readiness={state}>
        <StatusDot state={state} />
        {describeProvider(card.meta)}
      </span>
    </section>
  );
}

function RaleighReceipt({ receipt }: { receipt: SavedRaleighReceipt }) {
  const time = (value: string) => <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
  return (
    <details className="pbk-settings-receipt">
      <summary>View receipt</summary>
      <h4>Raleigh, NC · Saved canary</h4>
      <p>Completed {time(receipt.completedAt)}. Historical evidence only; opening this receipt does not run anything.</p>
      <dl>
        <dt>Exa: {receipt.exa.count} successful call</dt>
        <dd><code>{receipt.exa.tool}</code> at {time(receipt.exa.at)}. Composio log: <code>{receipt.exa.logId}</code>.</dd>
        <dt>E2B: {receipt.e2b.count} sandbox run</dt>
        <dd>Sandbox <code>{receipt.e2b.sandboxId}</code> created {time(receipt.e2b.createdAt)}. Event: <code>{receipt.e2b.createdEventId}</code>.</dd>
        <dt>Cleanup confirmed</dt>
        <dd>The same sandbox was terminated {time(receipt.e2b.killedAt)}. Event: <code>{receipt.e2b.killedEventId}</code>.</dd>
      </dl>
    </details>
  );
}

function SettingsToolCard({ card }: { card: SettingsRuntimeCard }) {
  const state = readinessFor(card.meta);
  const evidence = card.savedCompletion;
  const receipt = evidence && readSavedRaleighReceipt(card.meta);
  return (
    <section className="pbk-settings-tool-card">
      <div className="card-head">
        <h3>{card.label}</h3>
        <StatusDot state={state} />
      </div>
      <strong>
        {evidence
          ? `Current readiness: ${card.meta ? describeTooling(card.meta) : 'Not reported by this bridge'}`
          : describeTooling(card.meta)}
      </strong>
      <p>{String(card.meta?.note || 'Bridge-backed tooling surface.')}</p>
      {evidence && (
        <p>
          Last completed run (saved evidence):{' '}
          {evidence.completedAt ? (
            <time dateTime={evidence.completedAt}>
              {new Date(evidence.completedAt).toLocaleString()}
            </time>
          ) : evidence.checked ? (
            'No saved E2B run reported'
          ) : (
            'Saved evidence unavailable'
          )}
          . This does not verify current readiness.
        </p>
      )}
      {receipt && <RaleighReceipt receipt={receipt} />}
    </section>
  );
}

function SettingsSafetyRail({ status }: { status: Record<string, unknown> }) {
  const rows = [
    {
      label: 'Approvals',
      value: `${String(status.pendingApprovals || 0)} offer / outbound approvals pending`,
      icon: ShieldCheck,
    },
    {
      label: 'Admin Queue',
      value: `${String(status.pendingAdminTasks || 0)} admin changes still require review`,
      icon: Activity,
    },
    {
      label: 'Document Sends',
      value: `${String(status.documentDeliveries || 0)} seller document sends tracked in the bridge`,
      icon: Database,
    },
  ];
  return (
    <section className="pbk-settings-card pbk-settings-safety-rail">
      <div className="pbk-settings-card-head">
        <div>
          <span className="pbk-kicker">Guardrails</span>
          <h2>Safety controls</h2>
        </div>
        <PbkDataSource endpoint="GET /state" status="ships" note="status safety counters" />
      </div>
      <div className="safety-list">
        {rows.map((row) => {
          const Icon = row.icon;
          return (
            <div key={row.label} className="safety-row">
              <span className="safety-icon" aria-hidden="true">
                <Icon size={16} />
              </span>
              <div>
                <div className="label">{row.label}</div>
                <div className="value">{row.value}</div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function buildFallbackReleaseStatus({
  error,
  hasSnapshot,
  stateBackend,
  toolingCoreReady,
  toolingCoreTotal,
  metricsUrl,
}: {
  error: string | null | undefined;
  hasSnapshot: boolean;
  stateBackend: string;
  toolingCoreReady: number;
  toolingCoreTotal: number;
  metricsUrl: string;
}): ReleaseStatusResponse {
  const components: ReleaseStatusComponent[] = [
    {
      id: 'runtime-snapshot',
      label: 'Runtime snapshot',
      status: error ? 'degraded' : hasSnapshot ? 'configured' : 'unknown',
      ready: hasSnapshot && !error,
      configured: hasSnapshot,
      detail: error || stateBackend,
      source: 'GET /state',
    },
    {
      id: 'tooling-status',
      label: 'Tooling status',
      status: toolingCoreReady >= toolingCoreTotal && toolingCoreTotal > 0 ? 'ready' : 'configured',
      ready: toolingCoreReady >= toolingCoreTotal && toolingCoreTotal > 0,
      configured: toolingCoreTotal > 0,
      detail: `${toolingCoreReady}/${toolingCoreTotal || 0} core tooling ready`,
      source: 'GET /api/tooling/status',
    },
    {
      id: 'observability-url',
      label: 'Observability URL',
      status: metricsUrl ? 'ready' : 'unknown',
      ready: Boolean(metricsUrl),
      configured: Boolean(metricsUrl),
      detail: metricsUrl || 'waiting for bridge tooling summary',
      source: 'tooling.summary.metricsUrl',
    },
  ];
  return {
    ok: !error,
    result: error ? 'release_status_fallback' : 'release_status_client_fallback',
    source: 'client snapshot fallback',
    generatedAt: new Date().toISOString(),
    release: {
      stateBackend,
      hosted: false,
    },
    summary: {
      ready: components.filter((component) => component.ready).length,
      total: components.length,
      warnings: error ? 1 : 0,
    },
    components,
    warnings: error ? [error] : [],
  };
}

function SettingsReleasePanel({
  report,
  fallback,
}: {
  report: DiagnosticReport<ReleaseStatusResponse>;
  fallback: ReleaseStatusResponse;
}) {
  const model = report.data || fallback;
  const components = Array.isArray(model.components) ? model.components : [];
  const release = model.release || {};
  const summary = model.summary || {};
  const readyCount = toNumber(summary.ready);
  const totalCount = toNumber(summary.total, components.length);
  const warnings = Array.isArray(model.warnings) ? model.warnings : [];
  const tone = warnings.length ? 'amber' : readyCount >= totalCount && totalCount ? 'lime' : 'sky';

  return (
    <section className="pbk-settings-card span-2">
      <div className="pbk-settings-card-head">
        <div>
          <span className="pbk-kicker">Release control</span>
          <h2>Production deploy readiness</h2>
          <p>
            Commit, bridge revision, state backend, provider readiness, and migration/admin signals
            summarized before production publish.
          </p>
        </div>
        <PbkDataSource endpoint="GET /api/release/status" status="ships" note={model.source} />
      </div>
      <PreviousDiagnosticNote label="release" report={report} />
      {!report.data && (
        <p className="pbk-settings-previous-report">Showing limited checks from the runtime snapshot.</p>
      )}

      <div className="grid gap-3 md:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-950/50 p-3">
          <div className="pbk-kicker">Readiness</div>
          <strong
            className={[
              'text-2xl',
              tone === 'lime'
                ? 'text-emerald-200'
                : tone === 'amber'
                  ? 'text-amber-200'
                  : 'text-sky-200',
            ].join(' ')}
          >
            {readyCount}/{totalCount || 0}
          </strong>
          <div className="mt-1 text-xs text-slate-400">release checks ready</div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-950/50 p-3">
          <div className="pbk-kicker">Bridge</div>
          <strong
            className="block truncate text-sm text-slate-100"
            title={String(release.bridgeRevision || '')}
          >
            {String(release.bridgeRevision || 'runtime')}
          </strong>
          <div className="mt-1 truncate text-xs text-slate-400">
            {String(release.stateBackend || 'unknown backend')}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-950/50 p-3">
          <div className="pbk-kicker">Commit</div>
          <strong className="block truncate text-sm text-slate-100">
            {String(release.commit || 'not exposed')}
          </strong>
          <div className="mt-1 text-xs text-slate-400">
            {release.hosted ? 'hosted bridge' : 'local/dev bridge'}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-950/50 p-3">
          <div className="pbk-kicker">Deploy IDs</div>
          <strong className="block truncate text-sm text-slate-100">
            {String(release.netlifyDeployId || release.renderServiceId || 'not exposed')}
          </strong>
          <div className="mt-1 text-xs text-slate-400">Render / Netlify</div>
        </div>
      </div>

      <div className="mt-4 grid gap-2 md:grid-cols-2 xl:grid-cols-4">
        {components.map((component) => {
          const state = component.ready ? 'ready' : component.configured ? 'partial' : 'missing';
          return (
            <div
              key={component.id}
              className="rounded-2xl border border-slate-800/90 bg-slate-950/40 p-3"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="truncate text-sm font-semibold text-slate-100">
                  {component.label}
                </span>
                <StatusDot state={state} />
              </div>
              <p
                className="mt-1 line-clamp-2 text-xs text-slate-400"
                title={component.detail || ''}
              >
                {component.detail || component.source || 'No detail reported'}
              </p>
            </div>
          );
        })}
      </div>

      {warnings.length > 0 && (
        <div className="mt-4 rounded-2xl border border-amber-400/20 bg-amber-500/10 p-3 text-xs text-amber-100">
          {warnings.slice(0, 3).join(' / ')}
        </div>
      )}
    </section>
  );
}

function SettingsVectorCapacityPanel({
  report,
}: {
  report: DiagnosticReport<VectorCapacityStatusResponse>;
}) {
  const capacity = report.data;
  if (!capacity) {
    return (
      <section className="pbk-settings-card">
        <h2>Vector capacity</h2>
        <p className="pbk-settings-diagnostic-empty">
          {report.unavailable ? 'Report unavailable.' : 'Checking the vector catalog…'}
        </p>
      </section>
    );
  }
  const summary = capacity.summary || {};
  const tables = Array.isArray(capacity.tables) ? capacity.tables : [];
  const recommendation = capacity.recommendation;
  const rexResearch = capacity.rexResearch;
  const embeddingProvider = capacity.embeddingProvider || rexResearch?.provider;

  return (
    <section className="pbk-settings-card">
      <div className="pbk-settings-card-head">
        <div>
          <span className="pbk-kicker">Memory infrastructure</span>
          <h2>Vector capacity</h2>
          <p>
            Production pgvector footprint and index readiness. This is the evidence gate for any
            future compressed-index benchmark.
          </p>
        </div>
        <PbkDataSource
          endpoint="GET /api/vector/capacity"
          status="ships"
          note={capacity.source}
        />
      </div>
      <PreviousDiagnosticNote label="vector" report={report} />

      <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
          <div className="pbk-kicker">Embedded rows</div>
          <strong className="mt-1 block text-xl text-sky-200">
            {formatCount(summary.estimatedEmbeddedRows)}
          </strong>
          <div className="mt-1 text-xs text-slate-400">catalog estimate</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
          <div className="pbk-kicker">Total storage</div>
          <strong className="mt-1 block text-xl text-slate-100">
            {formatBytes(summary.totalBytes)}
          </strong>
          <div className="mt-1 text-xs text-slate-400">tables and indexes</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
          <div className="pbk-kicker">Live backend</div>
          <strong className="mt-1 block text-xl text-emerald-200">
            {String(capacity.backend || 'Not reported')}
          </strong>
          <div className="mt-1 text-xs text-slate-400">S3: backup only</div>
        </div>
        <div
          className={[
            'rounded-lg border p-3',
            rexResearch?.ready
              ? 'border-emerald-400/20 bg-emerald-500/10'
              : 'border-amber-400/20 bg-amber-500/10',
          ].join(' ')}
        >
          <div className="pbk-kicker">Rex semantic memory</div>
          <strong
            className={[
              'mt-1 block text-xl',
              rexResearch?.ready ? 'text-emerald-200' : 'text-amber-100',
            ].join(' ')}
          >
            {rexResearch?.ready ? 'Ready' : 'Needs proof'}
          </strong>
          <div className="mt-1 text-xs text-slate-400">
            {rexResearch?.canary?.fresh
              ? `canary ${formatCount(rexResearch.canary.latencyMs)} ms`
              : 'run semantic canary'}
          </div>
          <div
            className="mt-1 truncate text-xs text-slate-400"
            title={embeddingProvider?.nativeModel || embeddingProvider?.model}
          >
            {embeddingProvider?.provider || 'provider pending'}
            {embeddingProvider?.nativeDimensions
              ? ` ${embeddingProvider.nativeDimensions}->${embeddingProvider.dimensions || 1536}`
              : ''}
          </div>
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {tables.map((table) => {
          const infrastructureReady =
            table.infrastructureReady ??
            Boolean(
              table.exists &&
              table.dimensions === 1536 &&
              table.vectorIndexMethod &&
              table.vectorIndexMethod !== 'none'
            );
          const populated = table.populated ?? Number(table.estimatedEmbeddedCount || 0) > 0;
          const awaitingData = infrastructureReady && !populated;
          const statusLabel = table.ready
            ? 'Schema, vectors, and index ready'
            : awaitingData
              ? table.id === 'call_embeddings'
                ? 'Ready for eligible calls'
                : 'Ready for new memory'
              : 'Needs setup';
          const statusDetail = awaitingData
            ? table.id === 'call_embeddings'
              ? 'Awaiting call memory'
              : 'Awaiting eligible records'
            : '';

          return (
            <div
              key={table.id}
              className="grid gap-2 rounded-lg border border-slate-800/90 bg-slate-950/40 p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-100" title={table.label}>
                  {table.label || table.id}
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  {table.dimensions || 0} dimensions -{' '}
                  {table.vectorIndexMethod || 'no vector index'}
                </div>
                <div
                  className={[
                    'mt-1 text-xs font-semibold',
                    table.ready
                      ? 'text-emerald-300'
                      : awaitingData
                        ? 'text-sky-300'
                        : 'text-amber-300',
                  ].join(' ')}
                >
                  {statusLabel}
                </div>
                {statusDetail && (
                  <div className="mt-0.5 text-xs text-slate-500">{statusDetail}</div>
                )}
              </div>
              <div className="text-left sm:text-right">
                <div className="pbk-kicker">Rows</div>
                <strong className="text-sm text-slate-200">
                  {formatCount(table.estimatedEmbeddedCount)}
                </strong>
              </div>
              <div className="text-left sm:text-right">
                <div className="pbk-kicker">Size</div>
                <strong className="text-sm text-slate-200">{formatBytes(table.totalBytes)}</strong>
              </div>
            </div>
          );
        })}
        {capacity && !tables.length && (
          <div className="pbk-settings-empty">No canonical vector tables are visible.</div>
        )}
      </div>

      <div
        className={[
          'mt-3 rounded-lg border p-3',
          recommendation?.action === 'keep_pgvector'
            ? 'border-emerald-400/20 bg-emerald-500/10 text-emerald-100'
            : 'border-amber-400/20 bg-amber-500/10 text-amber-100',
        ].join(' ')}
      >
        <div className="text-sm font-semibold">
          {recommendation?.label || 'Measuring vector capacity'}
        </div>
        <p className="mt-1 text-xs leading-5 opacity-80">
          {recommendation?.detail ||
            'The bridge is reading Postgres catalog statistics. No secondary vector runtime is active.'}
        </p>
      </div>
    </section>
  );
}

export function Settings() {
  const { snapshot, quotas, tooling, loading, error, refresh } = useRuntimeSnapshot(5000, true, {
    includeDiagnostics: true,
  });
  const [manualRefresh, setManualRefresh] = useState(false);
  const adminDialog = useRef<HTMLDialogElement>(null);
  const adminTrigger = useRef<HTMLButtonElement>(null);
  const adminHeading = useRef<HTMLHeadingElement>(null);
  const [pendingAction, setPendingAction] = useState('');
  const [actionStatus, setActionStatus] = useState('');
  const [refreshingDecision, setRefreshingDecision] = useState(false);
  const diagnosticsSection = useRef<HTMLDetailsElement>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [diagnosticsRequest, setDiagnosticsRequest] = useState(0);
  const [checkingDiagnostics, setCheckingDiagnostics] = useState(false);
  const [diagnostics, setDiagnostics] = useState<{
    checkedAt: string;
    release: DiagnosticReport<ReleaseStatusResponse>;
    observability: DiagnosticReport<ObservabilityStatusResponse>;
    vector: DiagnosticReport<VectorCapacityStatusResponse>;
  }>({ checkedAt: '', release: EMPTY_REPORT, observability: EMPTY_REPORT, vector: EMPTY_REPORT });
  const [settingsAdminDecisionDraft, setSettingsAdminDecisionDraft] =
    useState<SettingsAdminDecisionDraft | null>(null);

  useEffect(() => {
    const dialog = adminDialog.current;
    if (!dialog) return;
    if (settingsAdminDecisionDraft && !dialog.open) dialog.showModal();
    if (!settingsAdminDecisionDraft && dialog.open) dialog.close();
  }, [settingsAdminDecisionDraft]);
  const status = (snapshot?.status || {}) as Record<string, unknown>;
  const runtimeProviders = (status.providers || {}) as Record<string, Record<string, unknown>>;
  const adminTasks = Array.isArray(snapshot?.adminTasks) ? snapshot.adminTasks : [];
  const toolingSummary = (tooling?.summary || {}) as Record<string, unknown>;
  const toolingCoreReady = toNumber(
    toolingSummary.requiredReadyCount,
    toNumber(toolingSummary.readyCount)
  );
  const toolingCoreTotal = toNumber(
    toolingSummary.requiredCount,
    toNumber(toolingSummary.totalCount, TOOLING_CARD_FALLBACK_COUNT)
  );
  const toolingOptionalReady = toNumber(toolingSummary.optionalReadyCount);
  const toolingOptionalTotal = toNumber(toolingSummary.optionalCount);
  const metricsUrl = String(toolingSummary.metricsUrl || '').trim();
  const observabilityStatus = diagnostics.observability.data;
  const unavailableDiagnostics = [
    diagnostics.release.unavailable && 'Release readiness',
    diagnostics.observability.unavailable && 'Observability',
    diagnostics.vector.unavailable && 'Vector capacity',
  ].filter(Boolean);
  const observabilitySummary = observabilityStatus
    ? [
        observabilityStatus.enabled ? 'enabled' : 'disabled',
        observabilityStatus.otelReady ? 'OTel ready' : 'OTel not ready',
        observabilityStatus.eventBus ? 'event bus reporting' : '',
      ]
        .filter(Boolean)
        .join(' - ')
    : '';

  const documentDeliveries = quotas?.docs?.deliveredToday;
  const providerCards: SettingsProvider[] = [
    {
      id: 'telnyx',
      label: 'Phone and text messaging',
      meta: runtimeProviders.telnyx || quotas?.telnyx,
    },
    {
      id: 'instantly',
      label: 'Email outreach',
      meta: runtimeProviders.instantly || quotas?.instantly,
      note: String(quotas?.instantly?.note || ''),
    },
    {
      id: 'docs',
      label: 'Document Sends',
      meta: runtimeProviders.docusign || quotas?.docs,
      note: typeof documentDeliveries === 'number'
        ? formatCount(documentDeliveries) + ' document ' +
          (documentDeliveries === 1 ? 'delivery' : 'deliveries') + ' recorded today'
        : undefined,
    },
  ];
  const toolingCards: SettingsRuntimeCard[] = [
    {
      id: 'public-market-worker',
      label: 'Public market worker',
      meta: tooling?.publicMarketWorker,
      savedCompletion: {
        checked: Boolean(snapshot),
        completedAt: lastCompletedPublicMarketRun(snapshot?.browserResearchJobs, adminTasks),
      },
    },
    {
      id: 'meta-agent',
      label: 'Meta-Agent Lab',
      meta: tooling?.metaAgent as Record<string, unknown> | undefined,
    },
    {
      id: 'browser-os',
      label: 'Research assistant',
      meta: tooling?.browserOs as Record<string, unknown> | undefined,
    },
    {
      id: 'browser-research',
      label: 'Browser Research',
      meta: tooling?.browserResearch as Record<string, unknown> | undefined,
    },
    {
      id: 'property-data',
      label: 'Property Data Layer',
      meta: tooling?.propertyData as Record<string, unknown> | undefined,
    },
    {
      id: 'pipeline-memory',
      label: 'Pipeline Memory',
      meta: tooling?.pipelineMemory as Record<string, unknown> | undefined,
    },
    {
      id: 'voice-fallback',
      label: 'Voice Fallback',
      meta: tooling?.voiceFallback as Record<string, unknown> | undefined,
    },
    {
      id: 'desktop-copilot',
      label: 'Desktop Copilot',
      meta: tooling?.desktopCopilot as Record<string, unknown> | undefined,
    },
    {
      id: 'context7',
      label: 'Context7 MCP',
      meta: tooling?.context7 as Record<string, unknown> | undefined,
    },
    {
      id: 'workflow-ops',
      label: 'Workflow Ops',
      meta: tooling?.workflowOps as Record<string, unknown> | undefined,
    },
    {
      id: 'observability',
      label: 'Observability',
      meta: tooling?.observability as Record<string, unknown> | undefined,
    },
    {
      id: 'github',
      label: 'GitHub Verify',
      meta: tooling?.github as Record<string, unknown> | undefined,
    },
  ];
  const providerReadyCount = providerCards.filter(
    (card) => readinessForProvider(card.meta) === 'ready'
  ).length;
  const pendingAdminCount = adminTasks.filter(
    (task) => String(task.status || '').toLowerCase() === 'pending'
  ).length;
  const stateBackend = String(status.stateBackend || 'No data yet');
  const settingsStats: SettingsStat[] = [
    {
      label: 'Providers ready',
      value: providerCards.some((card) => card.meta)
        ? `${providerReadyCount}/${providerCards.length}`
        : '-',
      detail: 'Calls, email, documents',
      tone: providerReadyCount === providerCards.length ? 'lime' : 'amber',
    },
    {
      label: 'Core tooling',
      value: tooling ? `${toolingCoreReady}/${toolingCoreTotal}` : '-',
      detail: toolingOptionalTotal
        ? `${String(toolingOptionalReady)}/${String(toolingOptionalTotal)} optional enabled`
        : 'Required systems',
      tone: toolingCoreReady >= toolingCoreTotal ? 'lime' : 'sky',
    },
    {
      label: 'Admin queue',
      value: snapshot ? String(pendingAdminCount) : '-',
      detail: 'Awaiting review',
      tone: pendingAdminCount ? 'amber' : 'lime',
    },
    {
      label: 'Safety holds',
      value: snapshot ? String(status.pendingApprovals || 0) : '-',
      detail: 'Outbound approvals',
      tone: Number(status.pendingApprovals || 0) ? 'amber' : 'sky',
    },
  ];
  const releaseFallback = buildFallbackReleaseStatus({
    error,
    hasSnapshot: Boolean(snapshot),
    stateBackend,
    toolingCoreReady,
    toolingCoreTotal,
    metricsUrl,
  });

  useEffect(() => {
    if (!actionStatus) return undefined;
    const handle = window.setTimeout(() => setActionStatus(''), 5000);
    return () => window.clearTimeout(handle);
  }, [actionStatus]);

  useEffect(() => {
    if (!diagnosticsOpen) return;
    const controller = new AbortController();
    const { signal } = controller;
    setCheckingDiagnostics(true);
    void Promise.allSettled([
      fetchReleaseStatusRequest(signal),
      fetchObservabilityStatusRequest(signal),
      fetchVectorCapacityStatusRequest(signal),
    ]).then(([release, observability, vector]) => {
      if (signal.aborted) return;
      const checkedAt = new Date().toISOString();
      setDiagnostics((previous) => ({
        checkedAt,
        release: updateDiagnosticReport(previous.release, release, checkedAt),
        observability: updateDiagnosticReport(previous.observability, observability, checkedAt),
        vector: updateDiagnosticReport(previous.vector, vector, checkedAt),
      }));
      setCheckingDiagnostics(false);
    });
    return () => controller.abort();
  }, [diagnosticsOpen, diagnosticsRequest]);

  const confirmSettingsAdminDecision = (
    task: Record<string, unknown>,
    status: SettingsAdminDecisionDraft['status'],
    trigger: HTMLButtonElement
  ) => {
    const taskId = String(task.id || '');
    if (!taskId) return;
    adminTrigger.current = trigger;
    setSettingsAdminDecisionDraft({
      taskId,
      status,
      provider: String(task.provider || 'admin'),
      action: String(task.action || 'review'),
      summary: String(task.summary || task.command || 'Administrative action'),
    });
  };

  const cancelAdminDecision = () => {
    adminDialog.current?.close();
    setSettingsAdminDecisionDraft(null);
    adminTrigger.current?.focus();
  };

  const refreshSettings = async () => {
    setManualRefresh(true);
    if (diagnosticsOpen && !checkingDiagnostics) setDiagnosticsRequest((request) => request + 1);
    try {
      await refresh();
    } catch {
      // The snapshot hook reports the failed refresh without dropping the last snapshot.
    } finally {
      setManualRefresh(false);
    }
  };

  const decideAdminTask = async () => {
    if (!settingsAdminDecisionDraft) return;
    const { taskId, status } = settingsAdminDecisionDraft;
    const key = `admin:${taskId}:${status}`;
    adminDialog.current?.close();
    adminHeading.current?.focus({ preventScroll: true });
    setSettingsAdminDecisionDraft(null);
    setPendingAction(key);
    setActionStatus('');
    let decisionSent = false;
    try {
      await updateAdminTaskDecision(taskId, status);
      decisionSent = true;
      setRefreshingDecision(true);
      await refresh();
      setActionStatus(
        status === 'approved' ? 'Admin task approved and executed.' : 'Admin task declined.'
      );
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : 'Admin task update failed.';
      setActionStatus(
        decisionSent ? `Decision sent, but latest settings could not refresh: ${message}` : message
      );
    } finally {
      setRefreshingDecision(false);
      setPendingAction('');
    }
  };

  return (
    <div className="pbk-settings-surface">
      <SettingsHero
        loading={loading || manualRefresh}
        error={error}
        hasSnapshot={Boolean(snapshot)}
        onRefresh={() => void refreshSettings()}
      />

      <SettingsStatRibbon stats={settingsStats} />

      <nav className="pbk-settings-shortcuts" aria-label="Settings sections">
        <a href="#settings-provider-title">Provider connections</a>
        <a href="#settings-admin-title">Admin approvals</a>
        <a href="#phone-numbers">Phone numbers</a>
        <a
          href="#settings-diagnostics"
          onClick={(event) => {
            const section = diagnosticsSection.current;
            if (!section) return;
            event.preventDefault();
            section.open = true;
            section.querySelector('summary')?.focus({ preventScroll: true });
            section.scrollIntoView({ block: 'start' });
          }}
        >
          Diagnostics
        </a>
      </nav>

      {actionStatus && (
        <div className="pbk-settings-status" aria-live="polite">
          {actionStatus}
        </div>
      )}
      {refreshingDecision && (
        <div className="pbk-settings-status muted" aria-live="polite">
          <Loader2 size={15} className="animate-spin" aria-hidden="true" />
          Refreshing Settings after admin decision...
        </div>
      )}

      <div className="pbk-settings-workspace">
        <section className="pbk-settings-band" aria-labelledby="settings-provider-title">
          <h2 id="settings-provider-title">Provider connections</h2>
          <div className="pbk-settings-provider-strip">
            {providerCards.map((card) => (
              <SettingsProviderCard key={card.id} card={card} />
            ))}
          </div>
        </section>
        <section
          className="pbk-settings-band pbk-settings-admin-card"
          aria-labelledby="settings-admin-title"
        >
          <div className="pbk-settings-card-head">
            <h2 id="settings-admin-title" ref={adminHeading} tabIndex={-1}>
              Admin approvals
            </h2>
            {snapshot && <span className="pbk-settings-count">{pendingAdminCount} pending</span>}
          </div>
          <div className="admin-list">
            {adminTasks.map((task) => (
              <div key={String(task.id)} className="admin-row">
                <div>
                  <div className="admin-title">
                    {String(task.provider || 'admin')} / {String(task.action || 'review')}
                  </div>
                  <div className="admin-summary">
                    {String(task.summary || task.command || 'Administrative action')}
                  </div>
                  {String(task.status || '').toLowerCase() === 'pending' && (
                    <div className="admin-actions">
                      <button
                        type="button"
                        disabled={Boolean(pendingAction) || refreshingDecision}
                        onClick={(event) =>
                          confirmSettingsAdminDecision(task, 'approved', event.currentTarget)
                        }
                        className="approve"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(pendingAction) || refreshingDecision}
                        onClick={(event) =>
                          confirmSettingsAdminDecision(task, 'rejected', event.currentTarget)
                        }
                        className="decline"
                      >
                        Decline
                      </button>
                    </div>
                  )}
                </div>
                <div className="admin-status">{formatRuntimeStatus(task.status)}</div>
              </div>
            ))}
            {!adminTasks.length && (
              <div className="pbk-settings-empty">
                {snapshot
                  ? 'No admin approvals are needed.'
                  : loading
                    ? 'Checking for admin approvals...'
                    : 'Admin approvals are unavailable.'}
              </div>
            )}
          </div>
        </section>
        <PhoneNumbersPanel />
      </div>

      <details
        id="settings-diagnostics"
        ref={diagnosticsSection}
        className="pbk-settings-diagnostics"
        onToggle={(event) => setDiagnosticsOpen(event.currentTarget.open)}
      >
        <summary tabIndex={0}>
          <Activity size={17} aria-hidden="true" />
          <span>System diagnostics</span>
          <ChevronDown className="pbk-settings-chevron" size={16} aria-hidden="true" />
        </summary>
        <div className="pbk-settings-diagnostic-controls">
          <p role="status" aria-label="Diagnostic freshness">
            {checkingDiagnostics || !diagnostics.checkedAt ? (
              'Checking diagnostic reports…'
            ) : (
              <>
                Last checked <DiagnosticTime value={diagnostics.checkedAt} />
                {unavailableDiagnostics.map((label) => (
                  <span className="pbk-settings-diagnostic-warning" key={String(label)}>
                    {label} unavailable
                  </span>
                ))}
              </>
            )}
          </p>
          <button
            type="button"
            className="pbk-settings-refresh"
            disabled={checkingDiagnostics || !diagnostics.checkedAt}
            onClick={() => setDiagnosticsRequest((request) => request + 1)}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Refresh diagnostics
          </button>
        </div>
        <div className="pbk-settings-layout">
          {diagnostics.checkedAt && (
            <SettingsReleasePanel report={diagnostics.release} fallback={releaseFallback} />
          )}
          <section className="pbk-settings-card span-2">
            <div className="pbk-settings-card-head">
              <h2>Agent tools</h2>
              <PbkDataSource disclosure={false} endpoint="GET /api/tooling/status" status="ships" />
            </div>
            <div className="pbk-settings-tool-grid">
              {toolingCards.map((card) => (
                <SettingsToolCard key={card.id} card={card} />
              ))}
            </div>
            <div className="pbk-settings-metrics">
              <div>
                <span className="pbk-kicker">Metrics endpoint</span>
                {metricsUrl ? (
                  <a href={metricsUrl} target="_blank" rel="noreferrer">
                    {metricsUrl}
                    <ExternalLink size={13} aria-hidden="true" />
                  </a>
                ) : (
                  <strong>
                    {observabilitySummary ||
                      (diagnostics.observability.unavailable ? 'Report unavailable' : 'Checking observability…')}
                  </strong>
                )}
                <PreviousDiagnosticNote label="observability" report={diagnostics.observability} />
              </div>
              <PbkDataSource disclosure={false}
                endpoint="GET /api/observability/status"
                status="ships"
                note={observabilityStatus?.serviceName || 'canonical dashboard URL/status'}
              />
            </div>
          </section>
          <SettingsVectorCapacityPanel report={diagnostics.vector} />
          {snapshot && <SettingsSafetyRail status={status} />}
        </div>
        <SettingsSourceRail />
      </details>

      <dialog
        ref={adminDialog}
        className="pbk-settings-dialog"
        aria-labelledby="settings-admin-decision-title"
        aria-describedby="settings-admin-decision-summary"
        onCancel={(event) => {
          event.preventDefault();
          cancelAdminDecision();
        }}
      >
        {settingsAdminDecisionDraft && (
          <>
            <h2 id="settings-admin-decision-title">Confirm admin decision</h2>
            <p>
              This will {settingsAdminDecisionDraft.status === 'approved' ? 'approve' : 'decline'}{' '}
              <strong>
                {settingsAdminDecisionDraft.provider} / {settingsAdminDecisionDraft.action}
              </strong>
              .
            </p>
            <p id="settings-admin-decision-summary">{settingsAdminDecisionDraft.summary}</p>
            <div className="pbk-settings-dialog-actions">
              <button type="button" onClick={cancelAdminDecision}>
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(pendingAction) || refreshingDecision}
                onClick={() => void decideAdminTask()}
                className="primary"
              >
                {settingsAdminDecisionDraft.status === 'approved'
                  ? 'Approve admin task'
                  : 'Decline admin task'}
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
