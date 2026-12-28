# My work canvas

A per-user, read-only Copilot canvas registered by the `/mywork` command.
This is a runtime extension, not a Markdown skill. It leaves repository
`/backlog` extensions alone and uses the distinct canvas ID `personal-mywork`.

## Use

- `/mywork` opens/focuses a panel with repository candidates from this session.
- `/mywork https://github.com/OWNER/REPO` opens a source-specific panel.
- `/mywork https://github.com/orgs/OWNER/projects/NUMBER` selects a Project
  explicitly; `/users/OWNER/projects/NUMBER` supports user Projects.
- Enterprise URLs use their own host and that host's active GitHub CLI account.

Choose **Assignment**, **Items** and an optional exact **Task label**, then
click **Load work**. Assignment defaults to the active authenticated viewer;
**All open work** is explicitly different. An empty label means all issue
types, not verified tasks. A repository lists open issues, including root
Epics; Project mode optionally includes open PR rows and spans every accessible
repository in that Project. It is not a global search of all your repositories.

After a successful load, the source form collapses behind the **Filters**
button; reopen it to change source or scope. Search, clear-all-filters and
reload controls appear once in the header, not in each parent group.
The person icon next to reload switches between **Any assignee** (gray) and
**My tickets** (colored). It changes only the saved assignment filter, not
unsaved form fields, and keeps the confirmed GitHub account. Assignment is
shown by that icon and its tooltip rather than repeated in the scope text.
Refresh timestamps use `today HH:MM`, `yesterday HH:MM`, or a local date
without year plus `HH:MM`; times are 24-hour and never include seconds.

Repository mode sorts newest-created first. Project mode retains Project item
order. A saved-view URL is accepted only for an `is:open` table grouped by Parent
issue without sorting. Other view filters/layouts are rejected, not imitated.
Use its Project URL without `/views/N` to request explicit open work instead.
No Project is automatically selected from repository membership. Multiple
remotes are choices, not a guessed source. SSH host aliases require an explicit
HTTPS URL.

Rows group by direct native parent, not body links or title conventions.
Ordinary parents and Epics both work; the extension does not impose a
repository's Epic label or task policy. Root issues remain visible unless
the same issue already has a parent header for visible children. This avoids
duplicating those parents under **No parent issue** without hiding standalone
Epics. Parent headers omit a leading `🔥 Epic:` for display only, allowing
optional whitespace around the fire symbol, `Epic` and colon.
Headers show totals/open/closed counts for **all direct native children**,
including children outside the selected source or assignment filter.
These are issue-state counts, not a mapping of arbitrary workflow statuses.
Parent headers and ticket rows start with `#number` and the title.
Repository-qualified identities remain available on hover and in ticket
screen-reader labels; ticket tooltips also retain any displayed status.
Hover or focus an Epic header to reveal its monochrome box-and-arrow icon at the far
right. It opens the Epic in the browser without expanding or collapsing the
section; on touch screens the arrow stays visible.

Hover or focus a ticket row to reveal **🤖** before its labels. Clicking it
requests the native Copilot app issue session for that ticket, without an
implementation prompt. Normal app permission and repository-trust handling
still apply. Concurrent clicks for the same ticket share one pending request;
Errors are shown without automatic retries. This requires a host exposing the
native issue-session tool and currently supports github.com issue rows only.
Other hosts keep the button disabled with an explanatory tooltip. Opening a
session does not write to GitHub.

Linked PRs come from Project PR field values and issue timeline connections/
closing references, not arbitrary title/body mentions. Open, draft, closed
and merged states remain visible. Project fields named `Status` retain the
original status presentation; other single-select fields appear as
field-qualified metadata badges. Repository mode explicitly has no Project
status. Custom/renamed status-field semantics are not guessed.

Click badges for AND filters within that group; the single header search
matches title or body across all groups without case sensitivity. The header
funnel clears search and badge filters in every group. Collapse state, filters and
search focus survive refresh. A source/account/scope change clears old filters.
Font controls and compact badge legends are preserved from the original
FingVibe canvas. The header refresh button and agent-facing `refresh` action read
the current source, not a new inferred Project.

The background uses a stable hash of the case-insensitive host and repository
name to choose only the hue. All shades share 80% HSV saturation, with value
10%–40% in dark mode and 90%–60% in light mode. Light mode chooses contrasting
text and adds a small local text backing where needed for readability.
The gradient runs at 45 degrees from the darker top-left corner to the lighter
bottom-right corner (CSS `135deg`), across the full canvas.
Project sources use the Project identity, independent of the selected view.

Errors retain the previous scope-labeled data and mark it stale. Data is only
replaced after a successful complete load. Inaccessible Project items and
unsupported draft notes are counted in warnings. Fixed-size nested metadata
that would be incomplete causes an explicit error rather than a false
assignment/label result. Top-level items, issue timelines and parent children
are paginated. Many rows can require many GitHub reads.

## Install as a personal extension

Requires a Copilot runtime with extension canvases enabled, Node.js support,
and GitHub CLI authenticated for the selected host. Private Projects need
Project read access. The extension does not change account, token scopes or
GitHub configuration. Repositories need not use Windows, .NET or FingVibe.

The source lives at `extensions/mywork` in this repository, intentionally
outside `.github/extensions`: merely cloning the repository does not register
another project-scoped copy. Copy the files into an immediate `mywork`
subdirectory of your personal extension directory. In PowerShell, from the
repository root:

```powershell
$copilotHome = if ($env:COPILOT_HOME) { $env:COPILOT_HOME } else { Join-Path $HOME '.copilot' }
$destination = Join-Path $copilotHome 'extensions\mywork'
New-Item -ItemType Directory -Force $destination | Out-Null
Get-ChildItem .\extensions\mywork -File |
    Where-Object { $_.Name -ne '.source-write.lock' } |
    Copy-Item -Destination $destination -Force
```

Inspect an existing installation before overwriting local customizations.
Reload extensions in Copilot, confirm `user:mywork` is dormant, then invoke
`/mywork`. The canvas can also be opened through runtime canvas discovery and
its actual input schema. Do not register another `/mywork` command in parallel.
Same folder names across scopes are not a supported override mechanism for
this extension; use distinct names and explicit providers when necessary.

Each working directory's successful source/scope choice is stored as non-secret
JSON under the installed extension's `artifacts` directory, keyed by working
directory, not transient panel ID. No issue bodies or credentials are persisted.
Panels without a working directory share a separate no-workspace preference.
After a runtime restart, the form restores choices; **Load work** confirms them
and fetches fresh data. Refresh refuses a changed GitHub account until an
explicit **Load work** confirms it. Disable/remove the user extension to
uninstall; do not remove a repository's independent `/backlog`.

## Validation and boundaries

```powershell
node --test .\extensions\mywork\mywork.test.mjs
```

Tests use fixtures for source parsing, host propagation, assignment/task-label
selection, Project row kinds, native summaries, PR relationships, pagination,
command routing, loopback isolation and stateful renderer interactions.
No third-party packages are needed.

The local server binds only to loopback, uses an unpredictable path, validates
Host and same-origin action requests, uses a restrictive CSP, renders API text
as text and permits links only to the selected HTTPS host. Its POST endpoints
only configure/refresh a local display; upstream GraphQL calls are read queries.

Unsupported: non-GitHub forges, Projects classic, arbitrary saved-view semantics,
issue-type-only task discrimination (use an explicit task label or all issues),
renamed status-field interpretation, nested rollups, editing/drag-and-drop,
background scheduling and full offline snapshots. Older Enterprise schemas
without native parents/sub-issues fail explicitly. Parent or relationship read
failure blocks a replacement snapshot rather than publishing exact-looking
partial data. Current total counts do not claim readiness or authorize work.

UI assets and the loopback server were adapted from
`iricigor/fingvibe/.github/extensions/github-backlog`; the reusable loader,
source/scope controls, user preferences and `/mywork` registration are separate.
