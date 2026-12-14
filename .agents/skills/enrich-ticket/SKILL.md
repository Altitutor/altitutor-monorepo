---
name: enrich-ticket
description: Enrich Matthew’s Altitutor DEV feature or improvement idea through codebase research, Orca questions and a prototype where needed, then publish a checkable spec in the existing Linear issue.
---

# Enrich a feature ticket

Work on the Linear issue selected by the
[Orca feature pipeline](../../../docs/agents/orca-feature-pipeline.md). Apply
that workflow’s claim, intake labels and approval rules. Enrichment includes
research, questions, disposable prototypes and spec publication.

## Read the idea

Read the full issue, comments, relations and relevant attachments. Preserve the
original request. Check the affected journey, nearest existing UI or behaviour
pattern, domain docs and related tickets. Stop once you can identify what the
repo settles and what needs Matthew’s judgement.

- For a title, short note or screenshot, establish the actor, problem and
  intended outcome. Treat the screenshot as context and confirm what should
  change.
- For a detailed draft, retain agreed decisions and check only open choices,
  contradictions and untestable acceptance criteria.
- For a request that mixes new behaviour with a possible regression, separate
  the feature scope from the Bug workflow. Preserve the evidence and links.

Consolidate eligible tickets with a clear shared product outcome into an existing
canonical issue. Use a Backlog canonical issue if any source requires post-spec
approval. Link the sources, carry across their distinct requirements and record
the covered scope on each source so it stays out of independent pickup. Ask in
Orca if consolidation changes scope, sequencing or ownership. Keep separately
valuable changes as related issues.

## Settle the product decisions

Use the rounds from [grilling](../grilling/SKILL.md). Resolve facts from the
repo first. Ask the independent decisions that are answerable now, with a short
recommendation and a concrete consequence for each option. Ask about users,
behaviour, UI, access, defaults and edge cases only where the choice affects
acceptance. Use a realistic scenario when abstract wording permits different
interpretations. Keep resolved answers and open decisions in the Linear workpad
so the next round can resume from them.

Use the linked Orca item’s native questions. Reuse the item and read its current
version before writing. From the bot chat, use `orca bot item set <id>` with
`--expected-version`, `--status needs-you`, `--comment` and `--ask`. Put the
issue link and context in the comment and provide options. Workers send their
questions to the coordinator for posting. Batch independent questions and
include any still-open questions when replacing a round. Continue independent
research while answers are pending. Pause dependent work until Matthew replies.

If the proposal changes the established UI pattern or creates a new interaction,
use [prototype](../prototype/SKILL.md) before the spec. Give Matthew a runnable,
tested prototype with a usable private preview or attachment, the scenario to
try and the decision to make in Orca. Record the selected behaviour and link the
artifact. Reuse an existing prototype when it answers the current question.

## Publish the spec

When product and behaviour choices are settled, update the canonical issue in
place. Use [to-spec](../to-spec/SKILL.md) for synthesis. The pipeline owns label
changes and approval. Scale the spec to the change. Include the problem and
affected users, agreed behaviour and UI, in-scope and out-of-scope work,
dependencies, and observable acceptance criteria with a verification path.
Include high-impact edge cases and prototype or decision links where relevant.
Leave routine implementation choices to the implementer.

Read back the spec and record the published revision, outstanding holds and next
action. The work is complete when an implementer can tell what to build and
verify without making a new product decision. Hand back to the pipeline for
the applicable Todo and delivery gate.
