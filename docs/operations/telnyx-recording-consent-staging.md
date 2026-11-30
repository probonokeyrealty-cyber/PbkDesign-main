# Telnyx recording consent staging

The inbound Ava pilot is off by default. Do not enable Telnyx profile-level or application-level automatic recording. This pilot does not change outbound calls, direct transfers, or existing audio files.

Use a dedicated Telnyx test Voice API application and test number, an isolated single-instance bridge and state store, and staff test participants only. Before enabling the pilot, verify the application's webhook and failover URLs do not target production and that recording, media and state destinations cannot write to production. Use only the separate application's Telnyx credentials and webhook-verification key. Leave outbound send and CRM integrations disconnected.

Set `PBK_TELNYX_RECORD_INBOUND_CALLS=true` and `PBK_TELNYX_RECORDING_CONSENT_CONNECTION_ID` to that test Voice API application's connection ID. Neither setting is consent. The bridge accepts a keypad response only after signed confirmation that the disclosure finished, and binds both callbacks to the same app, call control ID, leg, session and prompt.

| Scenario | Expected |
| --- | --- |
| Press 1 after hearing the disclosure | Save the consent receipt, then issue one MP3 recording-start command for that leg. |
| Press 2, enter an invalid key, or let the prompt time out | Ava continues without recording. No recording-start command. |
| End the call during the prompt | No recording-start command. |
| Transfer an opted-in call to another person | A recording stop must be confirmed before the transfer command. |

Run `npm run test:ava-live-call-resilience` for the isolated signed-webhook simulation. This does not exercise real audio capture or playback. For the hosted test, check the test application's Telnyx call-event history for the exact leg before and after opt-in. A successful provider command is not proof that a file was saved; verify the matching `call.recording.saved` event and recording separately. Turn the pilot off after the hosted test.
