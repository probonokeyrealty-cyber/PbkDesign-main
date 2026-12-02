export function providerReadiness(
  meta: Record<string, unknown> | undefined,
  now?: number
): 'ready' | 'partial' | 'missing' | 'unknown';
