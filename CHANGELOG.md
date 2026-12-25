# Changelog

## Unreleased

- Scan sessions faster by matching JSON strings with a compiled pattern instead of a per-byte loop. Accepted input, results and diagnostics are unchanged.
- Report why an account-usage export failed when the Codex server exits early on macOS, instead of a generic local error.
- Read closed Antigravity databases without leaving SQLite `-wal` and `-shm` files beside them.
- Attribute each Antigravity interval to its own start date when it touches earlier work, instead of the first interval's date.
- Count unreadable folders, damaged records and unusable durations in Antigravity and Muse Code reports, so partial totals carry a warning. Unreadable data roots and link loops no longer stop the report, and one damaged interval no longer discards the other interval in its record.
- Count unreadable session folders in Codex-only reports, and show open errors after `--export`.
- Include Claude main sessions when a folder above the scanned one is named `subagents`.
- Skip and count a turn with an impossible start time instead of refusing the whole export.
- Remove the partial file when `--export` or an account-usage export fails, for example on a full disk or after Ctrl-C.
- Show zero Muse Code tokens for dates without records when other dates in the report lack token counts, instead of marking every date unavailable. If records were skipped and no token count was read at all, every date stays unavailable.
- Print reports whose labels or paths the terminal's encoding lacks, and reject labels with C1 control or text-direction override characters.
- Run a version-manager `codex` shim under its own name in `account-usage`, and keep the real error when the Codex server closes early.
- Website (not deployed): one unreadable score no longer hides the community list, managed GitHub users can sign in, scores show the owner's current login, and cancelling at GitHub returns to the page. After a post or delete, every list is read fresh in that page. Retrying a post that was since deleted or replaced says so instead of calling it public.

## 0.4.0

- Add `agent-hours usage` for private daily token and measured-hours reports for Antigravity and Muse Code. Read retained local journals for Muse Code and show available results when a provider's data is missing.
- Add `agent-hours google-usage` as an Antigravity-only alias.

## 0.3.0

- Add Claude Code native main and completed foreground-agent timing scans and Codex, Claude, or combined local reports.
- Add repeatable Claude roots, provider breakdowns, and combined CSV provider columns.
- Write provider-aware private archive schema v2. Continue reading v1 as Codex and deduplicate copied histories within each provider.
- Add Claude and combined `--share` text and public JSON schema v2 with an explicit provider. Preserve Codex public JSON schema v1.
- Add provider selections to share cards and separate community boards by provider and session scope. Preserve the shared five-post account quota and aggregate-only public fields.
- Keep historical benchmarks Codex-only. Label Claude main-session origin as unverified in Claude and combined views.
- Exclude Claude history without native timing and unverified human initiation from human-root statistics.

## 0.2.2

- Add `agent-hours account-usage` for private, service-reported ChatGPT account usage JSON and daily CSV.
- Fingerprint account identity by default; require explicit flags for plaintext identity or stdout.
- Keep account usage separate from public share cards and the community scoreboard.

## 0.2.1

- Read `.jsonl.zst` rollouts in local scans and private exports on Python 3.11–3.14.
- Prefer the plain file when matching plain and compressed rollouts exist together.
- Report invalid and truncated compressed streams without exposing transcript content.
- Preserve existing timing, source classification, and global turn deduplication rules.
- Require Agent Hours 0.2.1 or newer to merge new private exports. Older private exports remain readable.

## Unreleased website update

- Put the local score card directly below the run command, with Upload and Preview tabs.
- Hide detailed explanations under Stats for Nerds by default.
- Add a separate, opt-in community scoreboard for self-reported scores.
- Add GitHub sign-in, bot checks, and five accepted posts per account in a rolling 30-day window.
- Keep local imports private until the user confirms a community post.
- Leave the Python package and timing methodology unchanged at 0.2.0.

## 0.2.0

- Rename the public metric to Agent-Hour Score. Keep its exact 30-completed-calendar-day definition.
- Combine multiple session directories and private exports with global turn deduplication.
- Add explicit exec inclusion and show measurement scope on reports and cards.
- Calculate optional Agent Leverage from reported period hours or an estimated weekly schedule.
- Add monthly summaries with partial-period denominators.
- Export versioned sanitized score JSON for local browser share-card generation.
- Redesign agenthours.dev with an interactive parallel-runtime explanation, leverage calculator, share studio, and dated benchmarks.
- Keep the existing timing methodology and human-root duration statistics.

## 0.1.2

- Document compaction compatibility and add regressions for retained timing metadata without conversation decoding.

## 0.1.1

- Add human-initiated top-level turn count, mean, and median active duration.

## 0.1.0

- Publish the local scanner, calendar-day reports, sanitized scorecard, optional skill, and static website.
