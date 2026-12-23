# UI review and feedback

Use this checkpoint when introducing a visual or interaction pattern, changing
an established journey in a meaningful way, or requesting a specific decision
or hands-on test. Reusing an established pattern still goes through the final
[experiential verification gate](experiential-verification.md) when it affects
user-facing behavior.

## 1. Choose the review format

Write the exact question and pin the candidate SHA or reproducible prototype
version. Use the format that lets Matthew answer it.

- **Screenshots.** Use for layout, copy, hierarchy, or other judgments the
  required viewports and states can show in stills. Label views and alternatives.
- **Interactive preview.** Use when feedback depends on actions, navigation,
  animation or timing, responsive behavior, role/data changes, or persistence.
  Include screenshots when they help locate the relevant state.

**Ready:** the deliverable covers each requested decision using the simplest
format that shows the behavior under review.

## 2. Prepare and verify the candidate

Use the [isolated runtime](local-preview.md#isolate-the-runtime) and
[interactive tools](experiential-verification.md#interactive-tools). Use a
development server for quick iterations. For a pinned web candidate, prefer a
built app when dev-server latency would affect the review and the app supports
building and serving against the owned backend. Use the app's existing scripts
and the runtime's verified environment for both build and serve. Give concurrent
servers separate outputs and ports. For native flows, use a compatible private
device build when the interaction needs to run on a phone or tablet.

Create repeatable synthetic fixtures in the owned local database. Use the
test account and role for the journey and add the actual records and relationships
the user will exercise. For a student/class screen, include students, classes,
and their enrollments in the relevant state. Use the runtime's verified execution
path for writes and confirm the database target.
Leave the preview in the starting state after testing. Keep secrets and real
user data out of screenshots, URLs, logs and Linear. Share test sign-in privately
in chat only if needed.

**Ready:** the exact candidate, page, account, and data reproduce the scenario
from a fresh session, including any expected state change.

## 3. Publish screenshots or establish access

**Screenshots.** Capture the verified page and relevant states. Follow the
[Linear connector rules](../../../../docs/agents/issue-tracker.md#identity-and-access).
Use the connector's file upload and issue attachment actions. With
`PrepareFileUpload`, PUT the raw image with the returned headers, then pass the
asset URL to `CreateAttachmentFromUpload`. Read back the correct issue and
attachment. Link the Linear issue or evidence comment in chat, so Matthew can
open the images from any device. If upload fails, share the available images in
chat and record the exact attachment blocker.

**Interactive preview.** Determine where Matthew will open the link, separately
from where the agent runs. Use an explicit current indication or trusted device
metadata. ChatGPT, Orca, and Linear Workbench can each be used on either device.
Organize and test the preview while location is unknown. If the Mac can offer
verified private access, share that link for unknown or changing locations.
Ask about the device only when it would resolve an access choice you cannot make.

- **On the same Mac.** Use the verified localhost deep link.
- **On another device.** On the Mac, use the existing tailnet and [Tailscale
  Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) to proxy a
  loopback app on an unused HTTPS listener. Check installed help, current Serve
  status and reviewer access first. For example, with confirmed free ports and
  permitted tailnet access, `tailscale serve --bg --https=8443 http://127.0.0.1:3100`.
  Record the actual listener, path, target and scoped `off` command. Use only
  private access under the existing tailnet policy. Keep direct database ports,
  Studio and privileged APIs private.
- **On Codex Cloud.** Use the host's supported private preview route. If that
  route cannot outlive the task or reach the reviewer, use a supported durable
  private preview with the required fixtures when available. Record the access
  or lifetime blocker otherwise.

Test the shared deep link through the intended access path, preferably from a
second tailnet client and at the target viewport for mobile review. Verify
sign-in and redirects, browser-side requests (including auth, storage or realtime
where used), app-to-app links and the key action. A proxy for the app port alone
can leave browser requests targeting the reviewer's localhost. Use supported
preview origins and routing for required client-facing endpoints, then retest.
Use a private fallback or report the failing dependency if the full route cannot
be verified. **Ready:** the Linear images open, or the shared URL opens the
verified journey with its fixture data and access limits documented.

## 4. Keep the preview available

Run the app, backend and any required proxy in a supported host-owned session
that survives the chat turn, for example a dedicated Orca terminal kept open
with the isolated supervisor running. Verify process and route persistence
independently of the agent's command session. Plan for at least 24 hours when
review is pending, unless Matthew replies or cancels sooner. Record the verified
availability window or shutdown trigger, host/sleep limits, session and runtime
IDs, route ownership and the recipe to restore the same candidate and fixtures.
If only a shorter window is supported, give its actual limit and a durable
candidate and evidence link. Keep needed resources through handoff cleanup. On
resume, recheck the URL and restore the recorded preview if it expired.

**Ready:** the handoff has a verified availability window or a specific
lifetime blocker and a recovery recipe.

## 5. Prepare the feedback request

Record the candidate, app, role, scenario, evidence link, question and any
preview access/expiry limits in Linear. Prepare a chat message with that link
and the exact choice or feedback needed. For an interactive review give the
starting state, a short test script and the expected result. For alternatives,
name the choices and recommendation.

**Ready:** Matthew can open the evidence and the message says what to confirm
or change. Share it in the agent chat after applying the
[human checkpoint](../SKILL.md#5-human-checkpoint) hold and handoff steps.
