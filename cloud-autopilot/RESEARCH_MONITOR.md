# V79.2: dedicated research monitoring access

This Worker-only feature is opt-in and does not change the operator's desk password, stock trading behavior, research protocols, spending limits, or saved journals.

## Provisioning (operator)
1. Verify all paid research is idle/paused/complete before merging or modifying Worker secrets. Deployments can interrupt in-flight requests.
2. Add a **Cloudflare Worker Secret** named `RESEARCH_MONITOR_TOKEN` to `trader-prep-autopilot`. Generate an independent, uniformly random 32-byte base64url credential (43 characters); do not reuse a provider key or the desk password. A local trusted password manager or `openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\\n'` can generate it.
3. Save the new credential in a trusted password vault under the dedicated monitor URL, not in GitHub, chat, URLs, logs, plaintext files, or the existing desk password field.
4. Visit `https://trader-prep-autopilot.alexmkennell.workers.dev/research-monitor`, enter the new credential using the password vault, and approve save/reuse when offered. This is a direct top-level login instead of the desk iframe. ChatGPT Passwords may still require approval to release the credential in a new browser session.
5. Confirm `/health` includes `researchMonitorVersion: 1`. Verify the monitor displays the actual journals. Missing, wrong, desk or revoked credentials must not provide the journal.

## Interface
- GET `/research-monitor`: standalone password form (no research data)
- POST `/research-monitor`: same-origin credential submission; renders saved journals with totals and diagnostics
- GET `/research-monitor/status`: JSON with Authorization: Bearer <dedicated token>; no query parameters, no cross-origin access
- Rotate or delete the Worker Secret to revoke the credential (when no paid request is active).

Only the fixed cached MES comparison, Luna, score-v1, and score-v2 status operations can be called. No user-specified actions, trading, scheduler launch, AI calls, paid market data, budgets, stop controls, or provider credentials are available. Existing desk authentication is unchanged. Responses are private/no-store and the page cannot be embedded.

The endpoint must remain disabled until a separate strong secret is provisioned. Never commit an actual secret even temporarily. No live secret or journal is included in this change.
