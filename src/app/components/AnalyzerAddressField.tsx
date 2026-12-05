import { useEffect, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { AddressSearchField, formatAddress } from './AddressSearchField';
import type { DealData } from '../types';
import { fetchAttomPropertyPreview, type AttomPreviewAddress } from '../utils/runtimeBridge';
import '../../styles/property-intelligence.css';

export function AnalyzerAddressField({
  deal,
  onChange,
  automaticLookup = false,
}: {
  deal: DealData;
  onChange: (patch: Partial<DealData>) => void;
  automaticLookup?: boolean;
}) {
  const latest = useRef(deal);
  latest.current = deal;
  const revision = useRef(0);
  const addressEdit = useRef(false);
  const pickerScope = useRef({ leadId: deal.leadId, generation: 0 });
  if (pickerScope.current.leadId !== deal.leadId) {
    // Editing a linked address deliberately unlinks it without replacing the input.
    if (deal.leadId || !addressEdit.current) {
      pickerScope.current.generation++;
      revision.current++;
    }
    pickerScope.current.leadId = deal.leadId;
  }
  addressEdit.current = false;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [source, setSource] = useState<{ address: string; at: string; fields: string[] } | null>(
    null
  );
  const pickerGeneration = pickerScope.current.generation;
  useEffect(() => {
    setBusy(false);
    setNotice('');
    setSource(null);
  }, [pickerGeneration]);
  useEffect(
    () => () => {
      revision.current++;
    },
    []
  );

  async function hydrate(address: AttomPreviewAddress, expected: string, version: number) {
    const before = latest.current;
    const result = await fetchAttomPropertyPreview(address);
    if (revision.current !== version || latest.current.address.trim() !== expected.trim()) return;
    if (result.status !== 'matched') {
      setNotice(
        result.status === 'not_configured'
          ? 'Property facts are not connected.'
          : 'No verified property facts returned. Your entries are unchanged.'
      );
      return;
    }
    const fields = {
      beds: result.profile.beds,
      baths: result.profile.baths,
      sqft: result.profile.livingSqft,
      year: result.profile.yearBuilt,
    };
    const patch: Partial<DealData> = {};
    const added: string[] = [];
    for (const field of ['beds', 'baths', 'sqft', 'year'] as const) {
      if (
        !latest.current[field] &&
        latest.current[field] === before[field] &&
        fields[field] != null
      ) {
        patch[field] = fields[field]!;
        added.push(field);
      }
    }
    if (!latest.current.zipCode && latest.current.zipCode === before.zipCode) {
      patch.zipCode = address.zip;
      added.push('ZIP');
    }
    if (
      latest.current.type === 'land' &&
      !latest.current.landLotSizeSqFt &&
      latest.current.landLotSizeSqFt === before.landLotSizeSqFt &&
      result.profile.lotSqft
    ) {
      patch.landLotSizeSqFt = result.profile.lotSqft;
      added.push('lot square feet');
    }
    if (
      latest.current.type === 'land' &&
      !latest.current.lotSize &&
      latest.current.lotSize === before.lotSize &&
      result.profile.lotAcres
    ) {
      patch.lotSize = String(result.profile.lotAcres);
      added.push('lot acres');
    }
    onChange(patch);
    setSource({ address: expected, at: new Date().toISOString(), fields: added });
    setNotice(
      added.length
        ? `${added.length} property facts added. Existing entries kept.`
        : 'Property verified. Existing entries kept.'
    );
  }

  function select(address: AttomPreviewAddress) {
    const version = ++revision.current;
    const full = formatAddress(address);
    setSource(null);
    setNotice('');
    addressEdit.current = true;
    onChange({ address: full, zipCode: address.zip, isAnalyzed: false });
    if (!automaticLookup) {
      setBusy(true);
      void hydrate(address, full, version)
        .catch(() => {
          if (revision.current === version)
            setNotice('Property lookup failed. Your entries are unchanged.');
        })
        .finally(() => {
          if (revision.current === version) setBusy(false);
        });
    }
  }
  async function verifyTyped() {
    const match = deal.address
      .trim()
      .match(/^(.+),\s*([^,]+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/i);
    if (!match) {
      setNotice('Enter street, city, state and ZIP.');
      return;
    }
    const version = ++revision.current;
    setBusy(true);
    setNotice('');
    try {
      await hydrate(
        { street: match[1], city: match[2], state: match[3], zip: match[4] },
        deal.address,
        version
      );
    } catch {
      if (revision.current === version)
        setNotice('Property lookup failed. Your entries are unchanged.');
    } finally {
      if (revision.current === version) setBusy(false);
    }
  }
  return (
    <div className="pbk-address-picker">
      <div className="pbk-address-input-row">
        <AddressSearchField
          key={pickerScope.current.generation}
          id="deal-property-address"
          value={deal.address}
          placeholder="123 Main St, City, ST 12345"
          onSelect={select}
          onChange={(value) => {
            revision.current++;
            setBusy(false);
            setNotice('');
            setSource(null);
            addressEdit.current = true;
            onChange({ address: value, isAnalyzed: false });
          }}
        />
        {!automaticLookup && (
          <button
            type="button"
            className="pbk-btn pbk-btn-ghost pbk-btn-sm"
            title="Look up ATTOM property facts"
            aria-label="Look up ATTOM property facts"
            disabled={busy || !deal.address.trim()}
            onClick={() => void verifyTyped()}
          >
            {busy ? <Loader2 size={17} className="animate-spin" /> : <Search size={17} />}
          </button>
        )}
      </div>
      <p role="status" aria-live="polite" className="pbk-address-notice">
        {busy ? 'Looking up property facts...' : notice}
      </p>
      {source?.address === deal.address && (
        <small className="pbk-address-source">
          ATTOM · {new Date(source.at).toLocaleDateString()} ·{' '}
          {source.fields.join(', ') || 'Address verified'}
        </small>
      )}
    </div>
  );
}
