import { useEffect, useState } from 'react';

const holdPrefix = 'pbk:inbox-submission:v1:';

export function useInboxSubmission(key: string) {
  const [digest, setDigest] = useState<{ key: string; value: string }>();

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
        const value = Array.from(new Uint8Array(bytes), (byte) =>
          byte.toString(16).padStart(2, '0')
        ).join('');
        if (current) setDigest({ key, value });
      } catch {
        if (current) setDigest({ key, value: '' });
      }
    })();
    return () => {
      current = false;
    };
  }, [key]);

  const checking = digest?.key !== key;
  const storageKey = !checking && digest.value ? `${holdPrefix}${digest.value}` : '';
  let available = false;
  let held = false;
  if (storageKey) {
    try {
      held = sessionStorage.getItem(storageKey) === 'held';
      available = true;
    } catch {
      // The send controls stay blocked when the hold cannot be read.
    }
  }

  function begin() {
    if (!available || held) return null;
    if (sessionStorage.getItem(storageKey) === 'held') return null;
    // Persist before the request so a reload during an in-flight send is also protected.
    sessionStorage.setItem(storageKey, 'held');
    return (hold: boolean) => {
      if (!hold) {
        try {
          sessionStorage.removeItem(storageKey);
        } catch {
          /* Preserve the hold. */
        }
      }
    };
  }

  return { checking, available, held, begin };
}
