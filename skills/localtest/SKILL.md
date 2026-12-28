---
name: localtest
description: >-
  Rebuild and run the current local source checkout for manual testing using
  repository-documented commands, verify application readiness, and provide
  concise change-specific test steps and expected results.
---

# Rebuild, launch, and guide local testing

Use when the user invokes `/localtest` or requests rebuilding and running the
current checkout for manual testing. A request to explain, review, or migrate
this skill is not permission to execute its build or launch steps.

This is not release installation, deployment, automated UI interaction,
benchmarking, infrastructure provisioning, or a request to modify source code.

## Boundaries and authorization

- Follow the host's instruction hierarchy and applicable repository instructions.
  Repository-specific commands and constraints specialize this generic workflow;
  they do not grant permissions the user or host withheld. If instructions
  conflict or no safe compliant recipe exists, state the conflict and stop
  before the affected action. Do not silently override repository restrictions.
- Stay in the assigned current checkout/worktree and its intended runnable
  project. Do not switch branches, substitute the main checkout, fetch, commit,
  push, create tickets/PRs, or change configuration to make the app run.
- Execution requires an established user-local host. A matching operating
  system or a localhost URL is not proof of locality. On cloud, CI, SSH,
  Codespaces, or other remote hosts, do not build/launch under this workflow;
  provide adapted commands for the user's local checkout instead. Remote
  execution needs a separate explicit request and applicable authorization.
  If locality is unknown, clarify it before execution.
- Build and local launch authorization does not authorize elevated privileges,
  tool/SDK installation, machine changes, credential collection, data resets,
  database migrations, destructive cleanup, paid services, network scans,
  external exposure, or desktop clicks/typing. Ordinary dependency restore is
  permitted only as part of the selected documented build and within the
  user's and repository's dependency/network policies.
- Never kill by process name, evict a port owner, or stop another checkout or
  installed copy. Do not reset user data or promise that a worktree isolates
  runtime data. Warn about evidenced startup side effects and shared data;
  obtain separate authorization for effects outside an ordinary safe local run.

## 1. Discover scope, target, and execution recipe

1. Establish the current root and assigned workspace from session context.
   Read applicable instruction files within that scope, plus relevant README,
   contributor/run documentation, manifests, toolchain pins, and existing
   build/run scripts. Inspect invoked script bodies for side effects; a script
   name such as `dev`, `start`, or `test` is not evidence that it is safe.
   Do not search other checkouts for instructions or binaries.
2. Inspect task/acceptance context, tracked staged and unstaged diffs, and
   relevant untracked files. Include committed branch changes against the
   session's intended base, preferably through the workspace changes tool.
   With Git, use the known base's merge-base with HEAD and inspect the resulting
   branch diff as well as worktree changes. Include renames/deletions without
   trying to read missing files. Do not read secrets or ignored data by default.
   A clean worktree is not proof of an unchanged branch. If the intended base
   is unknown or unavailable, do not guess/fetch one: identify the scope gap,
   use known task/worktree evidence, and limit claims accordingly.
3. Identify the runnable target from an explicit user choice or unambiguous
   repository guidance. In a monorepo, account for shared-code consumers and
   documented orchestration without building/starting every project. Multiple
   plausible apps, unsupported platforms, library-only repositories, or absent
   run instructions require clarification or a blocked report, not a guessed
   target, new project, invented UI, or blanket solution launch.
4. Record a small execution plan: target and working directory; supported host;
   required tool versions; exact rebuild and launch commands/configuration;
   expected output or entry point; runtime data/environment needs; bounded
   readiness check; and supported persistent launch mechanism.
   Cite repository evidence for the recipe. Resolve paths for this checkout,
   with platform-appropriate quoting and separators; do not copy this skill's
   example paths/versions into the destination.
5. Check prerequisite availability read-only. Report missing tools, runtimes,
   secrets, external services, or unsupported desktop/emulator sessions. Do not
   install prerequisites or print secret values. If an environment variable
   or data location is unknown, report that rather than inventing a default.

## 2. Rebuild before launch

1. Resolve the intended output/entry point using the selected build system's
   supported configuration/query or documented script. Use matching build and
   launch properties (target, configuration, architecture/runtime, environment).
   Canonicalize paths, accounting for symlinks/junctions, to exclude accidental
   use of another checkout or installed artifact. Normal toolchain/dependency
   caches may be external; the application's source/output identity must still
   be attributable to this checkout. Report an intentional external output
   arrangement for confirmation rather than silently accepting it.
2. If a running instance could lock outputs, hijack a single-instance launch,
   or own the intended port, inspect its exact executable/command line and
   working-directory identity where available. Ask the user to close the
   conflicting instance. If identity cannot be established, do not terminate
   it. Handle file-lock or port conflicts explicitly rather than picking an
   arbitrary port or reusing an existing server.
3. Perform the repository-supported real rebuild. Use a documented rebuild
   target or documented project-scoped clean/build sequence, not merely an
   up-to-date/no-build run. Only clean known generated outputs when explicitly
   supported and safely scoped; never recursively delete the checkout, user
   data, or caches as a workaround. For an interpreted app without a compilation
   step, say so and run its documented preparation/validation gate instead.
4. Wait for successful completion and inspect the actual exit status of every
   prerequisite/build step. Fail closed: on failure, cancellation, timeout, or
   missing output, report the error and do not launch anything. Never launch a
   stale binary or substitute a release download. A fresh timestamp alone is
   not proof of a successful rebuild.
5. Confirm the selected build's expected output/entry point exists and matches
   the launch plan. Do not search globally for a similarly named executable.
   If rebuilding or identifying the artifact is unsupported, report the
   limitation instead of claiming the app is rebuilt.

## 3. Launch persistently and verify readiness

Use the host's supported persistent process or visible terminal facility so the
user can keep testing after the agent turn ends. Respect permission gates; do
not bypass lifecycle controls with shell detachment tricks. If persistence is
unavailable, report it before launch and provide the user's launch command
instead of claiming an attached short-lived process will remain usable.

Start only the selected app and explicitly supported local dependencies.
Keep bind addresses loopback-only unless separately authorized. Record the
actual PID/process handle, output path or command, working directory, logs,
and URL where applicable. Do not include credentials/tokens in the handoff.
Do not duplicate a launch after an uncertain result without inspecting it.

Use a bounded, repository-appropriate readiness wait, normally up to 30 seconds
unless documentation supports another timeout. Process creation or a port
listening by itself is insufficient:

| Target | Required startup evidence |
| --- | --- |
| Native desktop | The launched app remains alive and exposes its expected visible top-level window through available platform window APIs. On Windows, refreshing the process and checking a nonzero main-window handle may suit a conventional single-process app. Multi-process, tray, or macOS/Linux apps need their own documented window/readiness signal; do not assume Windows APIs apply. |
| Web app or service | The owned launch remains healthy and a documented safe local URL/health check returns the expected status/content. Attribute the endpoint to this launch and checkout using process/port ownership or existing build identity; do not accept a pre-existing server's response. Do not invent a health route or send state-changing probes. Verify the page is usable if claiming UI readiness. |
| Interactive CLI | Its documented ready prompt/startup signal appears in a persistent user-usable terminal. Do not send interactive input on the user's behalf. |
| One-shot CLI | Run only a documented benign invocation within scope; verify its exit status and expected output, then report completion, not a persistent app/window. Do not start a pointless background process. |
| Mobile, container, special host | Use only an already documented and authorized local recipe with available device/runtime and a concrete readiness signal. Do not install emulators, start infrastructure, publish images, or substitute a remote host. |

If no suitable non-invasive readiness mechanism exists, report startup as
unverified and do not claim readiness. Report early exit, timeout, inaccessible
UI, or probe failure explicitly. Do not click, type, change desktop settings,
start scans, or run automated UI regression to prove startup.

Leave a verified successful launch running. On failure, do not stop unrelated
processes or existing dependencies. Clean up only processes created by this
invocation when safely attributable and appropriate, using exact owned handles
or PIDs; disclose any process left running and how the user can stop it.

## 4. Give a concise manual test guide

Lead with the actual outcome: rebuilt and ready, CLI completed, blocked, or
startup unverified. Identify the exact artifact/entry point and PID or local
URL/terminal as appropriate, plus a safe way to close/stop this run. Separate
startup evidence from behavior that still requires manual testing.

Prefer 3-6 concrete change-specific checks, fewer for a small change. For each,
give the evidenced page/command, setup and actions, and observable expected
result. Read relevant changed code and existing tests/manual docs first.
Prioritize acceptance criteria, changed behavior, and the nearest plausible
regression; include error/empty/cancel/persistence cases only when relevant.
Do not invent controls or claim a passed build verifies behavior.

Explain required test data and shared-state risks without promising isolation.
Prefer reversible checks; warn before suggesting destructive, network-heavy,
paid, or production-connected actions and leave them for explicit user choice.
Do not automatically run those tests. If the change has no manual surface,
identify the existing relevant automated check rather than inventing UI steps.
With no identifiable change scope, give only a basic evidenced startup smoke
check and state the scope limitation.

When blocked, provide the exact blocker, useful safe local commands when known,
and any grounded manual guidance. Do not describe the app as ready for testing.
