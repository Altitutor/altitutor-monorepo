# Experiential verification gate

Apply this gate to each acceptance criterion that affects user-facing behavior
in Codex Cloud or local execution. Test the final candidate in the running
application before moving it to delivery readiness.

## Interactive tools

- **Codex Cloud.** Prefer native Browser Use or Computer Use when available
  and able to reach the running app. Follow the Cloud desktop and runtime
  guidance. Use Playwright or an equivalent interactive tool that can reach
  the isolated runtime if the native tools are unavailable or cannot reach it.
- **Local.** Use `chrome-devtools-axi`, Playwright or equivalent interactive
  tools. Read the installed tool's skill and current help when first using it.

## Verify the candidate

1. Compile the affected applications and launch a working runtime using
   [isolated setup](local-preview.md#isolate-the-runtime). Include any other
   app involved in the journey. Verify the owned backend is running with the
   required migrations, services, seed data and authenticated test accounts.
2. Personally navigate each affected journey using the relevant roles.
   Perform the actual interactions and verify the resulting application behavior
   and persisted backend state where applicable.
3. Inspect rendered screens for layout, responsiveness, loading, empty and error
   states, interaction feedback and consistency with existing patterns. Exercise
   adjacent journeys and permission boundaries proportionate to the impact.
4. Record the tested commit, applications, roles, actions, expected and observed
   outcomes and relevant sanitized screenshots in Linear. Map results to the
   acceptance criteria. Automated tests, builds, static inspection and opening
   a tab alone are insufficient evidence for this gate.

When runtime or interactive verification is blocked, record the failed
prerequisite, affected criteria and next action in Linear. Leave those criteria
unverified and hold delivery and merge unless the authorized owner explicitly
grants an exception for the candidate and scope. Record the exception and
remaining verification in Linear. The exception preserves all other delivery
gates.

For changes without user-facing impact, record why experiential verification
does not apply and complete the appropriate integration checks from
[the validation policy](../../../../docs/agents/validation-delivery.md).
