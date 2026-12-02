# Bridge fingerprint review for Ava exact lead matching

This records the bridge review for PR #184. The fingerprint assertion still hashes
the same LF-normalized bridge source with the same exclusions.

| Source | SHA-256 |
| --- | --- |
| Reviewed baseline `cc9ae189` | `8e01fe6e34b94bf3671086c4881c48864ac107747c71f9ad6749f95d4e608095` |
| Initial PR head `af7d9a17` | `57df8641d46e49def460d50a47542ba23b0d5ace2c6db963c05dbed2aa7a7d32` |
| Final reviewed bridge in this PR | `3139c4e1e9c81b10946df7144056ed5f2c25675fc8cbefff2c86fb063a96d6a9` |

- Exact lookup preserves existing aliases and rejects ambiguous IDs and canonical
  collisions. Linked chat does not claim a match for an unrelated search or borrow
  timeline entries from a different lead at the same address.
- The review found that an explicit recipient could outlive the selected lead
  match. Ava rejects mismatched or missing saved contact details before preparing
  an approval. Dispatch, human approval, and receipt matching rules are unchanged.
- Missing coverage is reported as unavailable. Failed or pending work no longer
  appears complete; pending human approval still appears as waiting on approval.

Local verification passed the fingerprint and approval-status tests, the Ava chat
suite, and the isolated Postgres workflow. The workflow used one human approval,
a timed-out client response, a bridge restart, and a signed matched test receipt.
Replaying approval and receipt requests produced one mock dispatch attempt and one
matched receipt. This is local fixture evidence, not hosted staging evidence.
