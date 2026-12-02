import { Sha256 } from '@aws-crypto/sha256-js';
import { useEffect, useState } from 'react';

const holdPrefix = 'pbk:inbox-submission:v1:';

export function useInboxSubmission(key: string) {
  const [digest, setDigest] = useState<{ key: string; value: string }>();

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const input = new TextEncoder().encode(key);
        let bytes: Uint8Array;
        if (globalThis.crypto?.subtle) {
          bytes = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', input));
        } else {
          // The local HTTP shell cannot use SubtleCrypto but must retain the same fingerprint.
          const hash = new Sha256();
          hash.update(input);
          bytes = hash.digestSync();
        }
        const value = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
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
