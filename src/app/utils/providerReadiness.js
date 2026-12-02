export function providerReadiness(meta, now = Date.now()) {
  if (!meta) return 'unknown';
  const verifiedAt = Date.parse(meta.verifiedAt || '');
  if (Number.isFinite(verifiedAt) && (now - verifiedAt > 15 * 60 * 1000 || verifiedAt > now + 5000))
    return 'unknown';
  if (meta.ready === true && meta.verified === true && Number.isFinite(verifiedAt)) return 'ready';
  if (meta.configured === true) return 'partial';
  return meta.configured === false ? 'missing' : 'unknown';
}
