---
name: ticket-pr
description: >-
  On explicit /ticket-pr invocation for a bounded task, reuse or create its
  ticket, reuse or open a draft pull request, and begin implementation under
  the destination repository's own policies.
---

# Establish the ticket and draft PR, then work

## Invocation and authority

Use this workflow only when the user explicitly invokes `/ticket-pr` for an
identifiable task. Optional arguments may specify the task, an existing ticket,
or a parent initiative. Merely loading, installing, documenting, migrating, or
mentioning the skill is not invocation and authorizes no writes or execution.
For planning-only or preparation requests, provide only the requested material.

Invocation requests intake, draft publication, and implementation of that task,
subject to higher-priority instructions, host permissions, and applicable
repository and selected-agent gates. It does not authorize arbitrary backlog
selection, scope expansion, readiness approval, merge, release, auto-merge,
scheduling, or draft-to-ready promotion. Never fabricate human approval or
apply an exception belonging to a different agent or workflow.

If scope, ownership, required approval, parent choice, or intended base needs a
human decision, ask through the host's supported question mechanism. If no
answer can be obtained, report the blocker and stop at that boundary rather
than guessing authority. Resolve ordinary implementation choices within scope.

## 1. Discover the destination contract before writing

1. Identify the actual checkout, repository, remote host/account, task, current
   branch, intended base, dirty files, and session-linked issue/PR. Use supplied
   workspace lineage and verify Git/forge state. Do not equate the forge's
   default branch with the intended base, especially for stacked work.
2. Read applicable repository/path instructions, contribution guidance, and
   the selected agent's workflow. Follow links to relevant intake, approval,
   dependency, ownership/claim, lifecycle, validation, and publication contracts.
   Keep discovery within the allowed checkout/instruction scope. Do not import
   another repository's document names, labels, or automation exceptions.
3. Inspect the destination's actual issue and PR templates, including template
   directories, alternate templates, and issue forms when present. For GitHub,
   check the applicable `.github` issue/PR template locations, including the
   legacy single-file issue template and `PULL_REQUEST_TEMPLATE` directory;
   use actual filename casing on case-sensitive systems. Read any referenced
   manifest schemas, selector catalogs, validators, and CI minimums.
4. Establish which policies are required, absent, or unknown. In particular:

   | Policy | Discover rather than assume |
   | --- | --- |
   | Ticket vocabulary | Type/title conventions, existing labels, required fields |
   | Organization | Whether a parent is required, allowed parent type, native relationship, checklist |
   | Authorization | Required human approvals, dependencies, selected-agent restrictions |
   | Ownership | Actual worker identity, claim mechanism, serialization, WIP and release rules |
   | Publication | Templates, linking/closure syntax, draft support, head/base rules |
   | Validation | Checks, manifests, paths, schema, selector IDs, exact body markers |
   | Assessment | Current host/user preference and any permitted formatting requirements |

5. Inspect available tools and their documented capabilities before relying on
   them. Use the supported host/forge adapter; follow tool-selection rules and
   explicit user CLI preferences. A GitHub-specific command, native sub-issue
   endpoint, or desktop session tool is not portable to every host. Missing
   capabilities or inaccessible policies are blockers, not evidence of absence.
   Do not send repository content to an unrelated service.

If a complete applicable check finds no template, use a short factual ticket
and PR structure. If no hierarchy, labels, claim protocol, or manifest contract
exists, do not invent one, create labels, or copy this skill's source repository
conventions. Record the absence and still check for competing work. Do not
silently treat failed reads, incomplete pagination, or conflicting policies as
an absent policy; resolve the uncertainty before the affected write.

## 2. Establish scope, ownership, and dependencies

- Preserve the current checkout, intended base, and unrelated dirty work.
  Do not switch/retarget branches, overwrite changes, change remotes, adopt a
  foreign claim, or repurpose an unrelated session PR. If a separate branch
  is necessary, obtain the applicable authorization and use the host's
  branch/workspace mechanism; do not silently create or switch one.
- Record only actual user authorization and decisions for the bounded scope.
  Epic placement, a template, an assignee, or a ready label alone grants no
  additional authority. Do not manufacture readiness, priority, or estimates
  that require human approval.
- Verify dependencies and native blocking relationships when the destination
  requires them. Parentage is not a dependency, and closed is not necessarily
  delivered. Reconcile conflicting evidence before starting dependent work.
- Check relevant existing PRs, assignments, claims, and worker state using the
  destination's required scope and pagination. Lack of an assignee or an old
  timestamp is not proof that work is unowned. Resume only verified same-task,
  same-owner work without overlapping execution.
- Acquire and read back any required claim at the destination-defined point,
  before implementation or publication when required. Use actual session/run
  identity and the required serialization path; labels and comments are not
  an atomic lock. Do not launch workers or borrow a dispatcher's pickup or
  merge exception. Missing locking/identity capability blocks workflows that
  require it. Retain ownership on uncertain or blocked work as policy requires.

## 3. Reuse or create the ticket

1. Prefer the user-supplied or task/session-linked ticket and read its actual
   scope. Otherwise search for matching open and closed tickets before
   creation, with sufficient pagination and scope. Reuse an unambiguous match.
   Search failure is not proof of absence. Ask about ambiguous matches,
   reopening, or follow-up work; do not duplicate or reopen automatically.
2. For a new ticket, use the fitting destination template, preserving headings,
   comments, sections, and required fields. Render required issue-form fields
   as supported by the creation tool. Capture goal, bounded scope/non-goals,
   acceptance criteria, dependencies, validation, and actual decisions.
   If there is no template, use those factual fields without inventing formal
   policy. Apply only the destination's appropriate existing title/type/label
   conventions. Preserve reused tickets' unrelated labels, ownership and state.
3. If parent membership is required, read existing native parentage first and
   preserve a valid parent. For a missing parent, use the specified suitable
   parent or an unambiguous policy-permitted candidate. Ask before an unclear
   choice, moving an existing parent, or creating a parent initiative.
   Verify any required parent label/type and direct-child constraint.
4. Create only the missing ticket. Attach a required parent using the forge's
   native relationship, not a title or body link. If required, add one child
   checklist entry while preserving the parent's current body and other entries.
   Repair only missing organization necessary for this task; no bulk migration.
5. Read the forge back to verify the ticket, required fields and organization.
   When Epic membership is required, verify the native parent, required Epic
   type/label, and any required checklist entry separately. If the forge/tool
   cannot establish that relationship, report partial intake and stop before
   dependent implementation; do not substitute a body link and claim success.
   If no hierarchy is required, do not create or require an Epic.

## 4. Reuse or open the draft PR

1. Inspect the tracked PR, current branch's PR, and PRs linked to the ticket.
   Verify repository/host, head/base, state, scope, and ownership. Reuse the
   matching open PR. Preserve an already-ready PR's state; do not convert it
   to draft without approval. Closed or merged PRs need a resolved follow-up
   decision, not automatic reopening or a duplicate.
2. Before drafting or editing a body, read the actual destination PR template
   and current raw body. Preserve template headings, comments, checklist items,
   order, and unrelated author content. Use accurate WIP text and actual
   validation results; do not check off unperformed work. Link the task with
   the destination's required syntax, using a closing reference when required
   for that implementation, never closing its whole parent initiative.
3. If a regression manifest or similar artifact is required, follow the
   destination's current path/schema, allowed selector IDs, exact body marker,
   issue linkage, committed-diff requirements, and validators. Keep category
   and required coverage consistent with the final diff. Never transplant
   hardcoded paths/schema names from another project, execute selector text
   as commands, or weaken CI minimums/existing authoritative checks. Respect
   destination prohibitions on commands in manifests or PR descriptions.
   If no such contract exists, do not generate a dummy manifest or marker.
4. Respect the current Agent assessment preference. When disabled, do not
   generate or update an assessment; preserve an existing block unchanged
   during unrelated body edits. When enabled and permitted, use only actual
   evidence and the host's current required format; do not hardcode a portable
   mandatory block. A conflicting template does not enable a disabled feature.
5. Publish a draft as early as the forge permits and policy allows. Reuse
   genuine task commits already on this branch. When a diff is required but
   absent, first satisfy all approval/claim gates, make the smallest genuine
   in-scope implementation/test/documentation change, and validate it. Stage
   only task-owned files; commit/push only as authorized by applicable rules,
   including required trailers and validation. No empty commit, fake manifest,
   placeholder source, or unrelated churn solely to open a PR.
6. If a workflow requires a verified PR before any edit but the forge requires
   a diff, or a no-change task cannot produce a genuine diff, report that
   conflict instead of manufacturing changes. If draft/WIP semantics are
   unsupported, ask before substituting a ready PR; a "WIP" title alone is
   not equivalent to a native draft.
7. Create only a missing PR with native draft state and the session's verified
   intended base. Do not guess or retarget the base after an error. Read back
   its canonical URL, state, head/base, and ticket linkage. Verify relevant
   pushed revision/content, not merely a local commit or tool success message.

## 5. Continue bounded implementation and report

After verified intake and draft publication (or verified reuse of an existing
open PR), continue implementing the requested behavior on the same task
branch/PR. Do not stop merely after creating links or writing a plan. The
genuine initial change needed for publication is part of that implementation.

Follow existing architecture, focused tests and documentation practices. Run
the smallest relevant existing checks and any required publication validators.
Keep required manifests and the PR description accurate as changes evolve.
Honor approval and lifecycle gates at each transition; ask about material
scope changes. Do not weaken tests, checks, protection, or review requirements.

Keep required parent checklist entries unchecked until the destination's
completion criteria are actually met. Opening a draft or ending a turn does
not complete the task or automatically release a retained claim. Do not
manually close the ticket, mark the PR ready, merge, or enable auto-merge
without separate authorization and applicable gates. Preserve an existing
ready PR rather than demoting it.

Report verified ticket/PR links, actual work and evidence, partial state, and
actionable blockers. Distinguish local work, committed work, pushed work,
published PR, and completed delivery. Never claim intake, implementation, or
publication succeeded when a required step remains unverified.

## Reconcile every uncertain write

Before any retry after an error, timeout, cancellation, or partial multi-write
transition, inspect live state using known ticket IDs, branch/head/base,
relationship data, or matching content. Do not blindly recreate tickets/PRs,
append duplicate checklist entries/comments, or push/repeat other mutations.
Re-read before consequential writes; use concurrency guards where supported
and verify readback. A failed read cannot establish that the earlier write
failed. If reconciliation is unavailable or contradictory, retain the known
state and ownership, report the precise uncertainty, and stop at the blocker.
