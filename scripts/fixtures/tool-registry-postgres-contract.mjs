export const registryPostgresFixtureFlag = '--tool-registry-postgres-fixture';

export function registryFixturePort(target) {
  const match = /^postgresql:\/\/pbk_registry_[a-f0-9]{16}:[a-f0-9]{64}@127\.0\.0\.1:([1-9][0-9]{0,4})\/pbk_retention_[a-f0-9]{32}$/.exec(target ?? '');
  return match && match[0] === target && Number(match[1]) <= 65535 ? Number(match[1]) : null;
}
