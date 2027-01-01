# iMessage domain

## Glossary

- **Canonical store**: Supabase rows are the durable truth used by staff applications.
- **Connector**: The process on the dedicated Mac that pulls commands and emits events.
- **Command**: One durable requested side effect in `imessage_commands`.
- **Inbox event**: A replay-safe raw Mac event in `imessage_events`.
- **Provider GUID**: The stable GUID assigned by Messages.app.
- **Temp GUID / correlation**: The command UUID carried through a send and callback.
- **Ambiguous send**: Provider acceptance may have happened, but no definitive result is available.
- **Handle**: A messaging address (phone number or Apple ID email) that can participate in a chat.
- **First-contact send**: An outbound DM to a Handle with no existing Messages.app chat. The Connector creates the chat before sending; AdminWeb send paths do not pre-create it.
- **Staff read state**: Per-staff UI state in `conversation_reads`.
- **iMessage read command**: An explicit request to alter Messages.app chat read state.

## Command lifecycle

`queued → claimed → succeeded`

`queued → claimed → failed`

`queued → claimed → ambiguous`

`queued → claimed → queued` is allowed only for bounded, explicitly retryable, non-send operations
where the connector confirms there was no provider acceptance. `ambiguous` is terminal and requires
reconciliation or human action. Commands may also become `cancelled`.

Claiming increments `attempts` and binds the command to `claimed_by`. Completion is accepted only
from that connector. A bounded exponential delay controls safe retries. A five-minute expired
claim can be reclaimed only for the explicitly safe read/alert operations; all other expired
claims become `ambiguous` so uncertain provider acceptance cannot cause a duplicate side effect.

## Outbound message lifecycle

`QUEUED → SENT → DELIVERED → READ`

`QUEUED → FAILED` means a send failed before provider acceptance.

`QUEUED/SENDING → AMBIGUOUS` means acceptance cannot be determined. A later event correlated by
GUID or temp GUID can advance it to `SENT`, `DELIVERED`, or `READ`.

Transitions are monotonic: a late `SENT` event cannot regress `DELIVERED` or `READ`. Provider error
events cannot overwrite a known delivered/read result.

## Inbound and reconciliation events

`new-message` and `reconciliation-message` are message-producing events. Recent
reconciliation catch-up (message age under ~10 minutes) is treated as live for
unread/notifications; older reconciliation is historical backfill. Both are idempotent by
provider GUID and can correlate an existing outbound row by temp GUID.

`message-send-error` and delivery/status observations update a correlated outbound row by provider
GUID or temp GUID; they never create contacts, conversations, or messages when correlation is
missing. Group-name and participant events update conversation metadata. Typing and server events
are stored in the durable inbox but never inserted as messages. Read events update provider message
state only; they do not change `conversation_reads`.

Every authenticated event is inserted into `imessage_events` before processing. A repeated
`event_key` resumes an unprocessed event or returns as an already-processed duplicate. Attachments
are unique by `(message_id, storage_url)`.

Successful inbox events retain the full raw body for 90 days after processing.
After that, the retention job replaces the body with an empty JSON object. Event identity,
metadata, processing outcome and canonical messages remain available. Events with a
processing error or no completion timestamp retain their original body.

## Connector HTTP contract

`POST imessage-connector` uses `Authorization: Bearer <CONNECTOR_SECRET>`.

- `{"action":"claim","connectorId":"...","limit":1}` returns `commands`. Each command may include
  `claimGeneration`. The Bridge claims one command at a time. Older Bridges may still send `limit: 10`.
- `{"action":"complete","connectorId":"...","commandId":"...","claimGeneration":1,"outcome":"succeeded|failed|ambiguous","result":{},"error":null}`
  returns `disposition` of `accepted`, `already_equivalent`, `unresolved`, or `conflicting`.
  The same outcome is idempotent. A lease-expired ambiguous send is reconciled only when the
  original connector submits `succeeded` with a provider `guid`. A different outcome, a newer
  claim generation, or a cancellation is not overwritten.
- `{"action":"renew","connectorId":"...","commandId":"...","claimGeneration":1}` extends that
  one active lease. It does not run from the heartbeat and cannot extend past 30 minutes from
  `execution_started_at`.
- `{"action":"heartbeat","connectorId":"...","build":"<git sha>","deliveryErrorCode":null,"status":{"bluebubblesConnected":true,"privateApiConnected":true,"webhookRegistered":true,"outbox":{...},"deploy":{"state":"idle","deployedSha":"..."},...}}`
  derives health and stores only sanitized capabilities, booleans, counts, timestamps, the
  running build SHA, the last delivery error code, and the Mac auto-deploy status.
- `{"action":"realtime_session","connectorId":"..."}` returns a short-lived Auth access token,
  publishable anon key, and private wake topic so the Mac can subscribe to
  `imessage:connector:wake` without using `service_role`. The wake payload is `{ "v": 1 }` only.

Claimed commands are `{id,type,payload,attempts}`. For `send_message`, `payload` includes `text`,
`to` or `chatId`, `mediaUrls`, reply GUID, and the command ID as correlation/temp GUID.

The Mac uses Realtime only as a wake-up. Fallback polling (~45s) and heartbeats (~30s) remain
authoritative when the socket is down. See ADR 0015.

## Administrative controls

`imessage-control` requires a normal authenticated JWT. It validates structured input and invokes
`enqueue_imessage_command`, which independently verifies active `ADMINSTAFF`. Destructive actions
require a reason and are attributed to `requested_by_staff_id`. Direct browser inserts into command,
event, and connector-state tables are denied.

## Production rollout

Deploy in this order so the existing message path is not interrupted:

1. CI applies `20260717075000_imessage_durable_connector.sql`.
2. CI deploys `imessage-inbound`, `imessage-connector`, `imessage-control`, `send-message`, and the
   retired `sync-imessage-history` response.
3. Configure `IMESSAGE_WEBHOOK_SECRET`. Prefer a separate `CONNECTOR_SECRET`; during rollout the
   connector falls back to `IMESSAGE_WEBHOOK_SECRET` when the dedicated secret is absent.
4. Configure the dedicated Mac bridge with the matching secrets plus
   `CONNECTOR_URL=https://<project>.supabase.co/functions/v1/imessage-connector` and a stable
   `CONNECTOR_ID`, then rebuild and restart it.
5. For hybrid Realtime wake (ADR 0015): CI applies
   `20260721100000_imessage_connector_realtime_wake.sql`, then run
   `supabase/manual/imessage_connector_wake_realtime_rls.sql` once in the Dashboard SQL Editor
   (migrations cannot own `realtime.messages`). Redeploy `imessage-connector`, set
   `SUPABASE_ANON_KEY` and `CONNECTOR_FALLBACK_POLL_INTERVAL_MS=45000` on the Mac, restart.
6. Confirm the bridge `/messages/readyz` response, a fresh connector heartbeat in Messaging
   settings, one outbound canary message, its delivery/read progression, and one inbound reply.

Do not enable the Mac connector before the migration and functions are live. Do not expose the
bridge or BlueBubbles ports publicly.

## Command recovery rollout (DEV-517)

Ship the cloud migration and `imessage-connector` through the normal reviewed develop path before
or with the Bridge build. The Bridge pull request targets `main` and waits for an explicit merge.

- Old Bridge, new cloud: `complete` still applies a command that Bridge currently owns.
  `claimGeneration` is omitted, so the current generation is accepted. Extra response fields are ignored.
- New Bridge, old cloud: HTTP 200 without `disposition` is treated as acknowledgement. `renew`
  failing as an unknown action disables renewal and leaves the five-minute lease in place.
- New Bridge, new cloud: reports are replayed from the local journal before new claims. Conflicting
  or unresolved dispositions stay pending and are visible in heartbeat metrics.
- Rollback: redeploy the previous function and keep the new columns. Do not delete
  `claim_generation` while a new Bridge may still send it. A production Mac update remains a
  separate operator rollout.
