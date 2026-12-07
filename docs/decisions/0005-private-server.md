# 0005 — Private single-owner server

On 8 December 2026 the owner confirmed account suitability and authorized unattended Codex at concurrency one on their private server. This narrowly extends [0002](0002-codex-cli-provider.md) and [0004](0004-owner-present-batches.md). The interactive local command retains its confirmation. Live tests and evaluations still require the owner. This decision grants no permission for public access, shared credentials, paid testing or automatic API fallback.

A systemd service processes only the explicitly selected batch's existing generation and QC queues. Activation is separate from boot so restarting never resumes a deliberate pause. The database advisory lock excludes a second batch runner. A shared Linux file lock serializes CLI launches across services. Keep the existing ledger, caps, provider provenance, review and non-replay rules. The selected batch rejects mixed providers and runs without the API key. Other supported workflows can use a separately configured API key. General paid batch generation remains disabled.

Use the [private deployment guide](../SERVER.md). SSH protects access until authenticated hosting is implemented under #95. No schema change.
