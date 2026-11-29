# Campaign approval channel validation

| Revision | Reviewed commit | Normalized canary wiring digest |
| --- | --- | --- |
| Base | `151a38803702d2fd20ad9df43f5846210bfa9a31` | `2706af230378a9b354057756a963fe09d0d85a717673fd262a95f0972c5bef9e` |
| Campaign fix | `7f6b5eba25c58ea8a97b8c298459f51e8bf417d7` | `8463e63c29c1df16c3147c63ffc499db164e693717f1f83f7e4075574574f2a0` |

- The bridge uses the existing authentication routes and approved-start lease. Start cards state the channel. Missing, mixed, or mismatched channel approvals block launch. A changed channel requires a new matching approval.
- Only email launch can enroll recipients in Instantly. Approved SMS and call campaigns queue work for the existing guarded worker. The worker checks the exact active approval and recipient in Postgres before provider work. Newly attached recipients wait for their own campaign approval.
- Phone outreach checks the saved number, clear DNC status, and recorded consent. A shared lease deduplicates each recipient touch. Campaign calls omit automatic recording and transcription. The provider kill switch blocks live outreach.
- Start replay and reconciliation continue to use the original launch. An existing Instantly launch cannot authorize a phone worker. Campaign setup and approval events do not consume the recipient daily cap.

The wiring suite reproduced the mismatch with the prior pin. An independent review covered the complete bridge diff and applied the existing extraction and line-ending normalization to both revisions. Isolated approval fixtures use fictional leads, intercept external HTTP, and cover channel mismatches, approval replay, recipient holds, denied consent, and the kill switch.

## Review follow-up

| Revision | Reviewed commit | Normalized canary wiring digest |
| --- | --- | --- |
| Prior PR head | `1285618604b5d4bfa2a6616550210b6cf44bf718` | `8463e63c29c1df16c3147c63ffc499db164e693717f1f83f7e4075574574f2a0` |
| Review fixes | `b3ade3f81c9643b3848594fa37c4711fbd5b685c` | `61a9c50d47bf5d9818561e9ba67f88d2330964daf7f159b4ec74e3640d853f4c` |

Campaign start requires an explicit, valid recipient snapshot. The bridge compares that snapshot again inside the start lease and with the durable approval. The worker uses exact recipient evidence from the approved start or, for phone outreach, a same-channel add approval. An ineligible recipient is skipped while other approved recipients can proceed.

The email worker requires a saved Instantly campaign ID and a recipient from the approved start. An Instantly success response without a campaign ID requires reconciliation and cannot trigger fallback email sends or a second launch. Authentication routes and phone consent, dispatch lease, and kill-switch checks retain their existing authority.

The prior digest failed against this revision. The independent review confirmed both digests with the same wiring-test extraction. Fictional tests reproduce absent and malformed audiences, recipient skips, approved additions through pause and resume, and a success response without a provider ID.
