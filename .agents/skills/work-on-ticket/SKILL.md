---
name: work-on-ticket
description: Take selected Linear tickets from isolated local or Codex Cloud development through human feedback, verification, and a develop merge.
disable-model-invocation: true
---

# Work on ticket

Run only when the user invokes this skill. Accept one or more Linear IDs or URLs,
for example `$work-on-ticket DEV-123 DEV-124`.

Invocation authorizes work on those tickets: isolated checkout/branch creation,
owned local database fixtures, commits, pushes, PR publication, Linear updates,
ticket-owned cleanup, and a `develop` merge after the gates below. It authorizes
following the routed skills, including user-invoked `grill-with-docs` and
`implement`. This is a manual workflow by default. The explicitly authorized
scheduled bug worker may select an eligible issue under
[`scheduled-bug-work.md`](../../../docs/agents/scheduled-bug-work.md) and invoke
this skill with that ID; its narrower scheduled merge policy takes precedence.

On resume, reread the tickets and continue the recorded checkout/checkpoint;
retain its lease and restart an expired preview rather than acquiring a new one.

## 1. Select and claim

If no IDs were supplied, ask for them and wait. Read
[`docs/agents/issue-tracker.md`](../../../docs/agents/issue-tracker.md), verify the
connected workspace/team, then fetch every selected issue's full description,
comments, relations, and attachments. Resolve stale claims and blockers before
taking over. Preserve completed/canceled work and the documented Icebox policy.

Confirm scope and checkable acceptance criteria in the issue. Claim the work
using the [Linear workpad](references/delivery.md#linear-workpad) for the rest
of the run. Group tickets only when they form one coherent change;
otherwise give each its own worktree/branch and delivery gates. **Ready:** every
selected ticket has a known disposition and the active work is claimed.

## 2. Isolate

Identify the executor from the active task's environment metadata. When it
identifies Codex Cloud, use its runtime guidance and confirm the selected
environment with Cloud Environment status if available. For local execution,
inspect the current repository, worktrees and available tools. If the host is
unclear, establish where commands and interactive tools run before provisioning.
Add the executor and verified checkout identity to the workpad.

Follow [local-preview.md](references/local-preview.md) for checkout ownership,
isolated runtime setup and human previews on either host. Classify whether the
change affects user-facing behavior, including through APIs, data or permissions.
Start the required apps and fixtures for user-facing journeys and whenever
reproduction, integration or human feedback requires them. Follow the status
protocol in [delivery.md](references/delivery.md).

**Ready:** the checkout and base are verified. When an app runtime is required,
its services answer on the allocated URLs and use the owned, migrated and seeded
backend. Record any setup blocker and the checks it prevents.

## 3. Resolve the work

Read the relevant code, `CONTEXT.md` and ADRs before asking product questions.

- **Bug:** follow [`diagnosing-bugs`](../diagnosing-bugs/SKILL.md). Establish the
  original symptom's red-capable loop before implementation. An unreproduced bug
  stays in diagnosis with the missing evidence recorded.
- **Clear feature/improvement:** when acceptance and all product/UI decisions
  are resolved by the ticket and existing code, proceed to implementation.
- **Unresolved product decision:** follow
  [`grill-with-docs`](../grill-with-docs/SKILL.md), including its dependencies.
  Resolve code questions yourself; put only remaining human choices to the user.
- **UI beyond reuse of existing components/patterns:** use `lavish`/`lavish-axi`
  for visual alternatives and/or [`prototype`](../prototype/SKILL.md) for runnable
  options. Show meaningfully different choices and your recommendation. Follow
  the preview checkpoint below before adopting a direction.

Apply both diagnosis and design routing when a bug also requires a new UI
decision. **Ready:** reproduction evidence and agreed decisions, as applicable,
are recorded against checkable acceptance criteria in Linear.

## 4. Build in checked increments

Handle a small, obvious, reversible edit directly. For everything else, follow
[`implement`](../implement/SKILL.md), including TDD at useful seams and its final
code review. The commit gates here apply to commits made by routed skills too.

Run focused tests, lint and type checks for the changed behavior before each
coherent implementation commit. Resolve failures, then commit only this work
with the issue reference. Use the validation profiles and evidence rules in
[`validation-delivery.md`](../../../docs/agents/validation-delivery.md) for shared
changes, integration updates and full local reproduction. Pin the candidate
and link the available validation evidence when handing it off.

**Ready:** the agreed behavior is implemented, meaningful checks pass, and the
commits cover only the selected work.

## 5. Human checkpoint — whenever needed

Before requesting any visual or functional decision, follow the preview section
of [local-preview.md](references/local-preview.md). Prepare the correct app,
owned test data, account/role and exact page; test the flow yourself first.
Provide a concise decision or test script, expected result, and clickable deep
link. Record the candidate/version and evidence in Linear, apply `needs-input`
and clear `ready-for-agent` while retaining the actual lifecycle stage under
`docs/agents/triage-labels.md`. Pause dependent work until the user answers. Keep the preview available via
the harness's supported tracked process facility; state its actual lifetime.

On reply, record the verdict, clear only resolved blockers, and recheck affected
acceptance criteria. **Ready:** the requested decision is explicit; elapsed time
or a successful automated test does not answer a human question.

## 6. Verify and deliver

Apply the [experiential verification gate](references/experiential-verification.md)
to the final candidate before declaring it ready for delivery or progressing to
In Review. Record non-applicability and integration evidence for changes without
user-facing impact. Recheck affected journeys if implementation or integration
changes invalidate earlier evidence.

Follow [delivery.md](references/delivery.md) for review, required validation and
successful GitHub CI before merging the selected PR into `develop`. Use
`gh-axi` when installed, following its skill and current help. Otherwise use the
available authorized GitHub tooling with the same review, check and queue gates.

**Ready:** the exact reviewed head is merged, merge SHA and acceptance/check
evidence are in Linear, and tickets reflect develop delivery (`In QA`). Main
inclusion and production release remain separate events.

## 7. Clean up and report

Follow [Cleanup](references/delivery.md#cleanup) before the final delivery report,
or when resuming this task's incomplete cleanup.

**Done:** every recorded resource has a verified cleanup result or an explicit
retention reason and next action in Linear. Report the PR, delivery result,
remaining QA and cleanup outcome; identify any retained resources as cleanup
pending.
