# Changelog

## Unreleased — Configuration restart validation (32J)

- Check the final running process, health, client bytes and saved PM2 environment before resuming study jobs after optional configuration restarts. Keep admission paused when the final checks fail. Separate external write controls and approval are still required.

## Unreleased — Pre-deployment checks (32H)

- Keep prior web entry scripts and styles readable across compatible cutovers. Check file identity, space and collisions before proceeding.
- Recheck stopped data, configuration, imported files, job ownership and recovered content before activation. Keep writes made after startup intact on failure. Add a two-account, two-snapshot recovery test.
- [Rehearsal results and unresolved checks](docs/step32h.md) cover both separate inventories and rollback pairs. No environments were deployed. Private-only changes stay outside this application tree.

## Unreleased — Recovery and client compatibility (32G)

- Keep external material references and intervening writes intact on failed activation. Check the recovery source and the returning service before resuming. Refuse reader or task mismatches.
- Wait for slot cleanup on shutdown and share one acceptance per task attempt. Distinguish confirmed completion from interruption and recover a matching missing suffix without resubmitting.
- Clarify live charges in both languages. Preserve spreadsheet streaming while updating the vulnerable file matching dependency.
- Test cached clients, saved Docs content, rollback archives and 33 named regressions. Keep beta-only functionality on its isolated integration branch. See [scope, evidence and field checks](docs/step32g.md). The 1.42.0 MINOR proposal includes new product capabilities and still needs approval.

## Unreleased — Restore validation and repeatable release checks (32)

- Rehearse the current local snapshot in a separate private directory before a guarded version change. Check free space for both copies and stop the switch on a failed restore.
- Require all 24 registered regression cases. Check course uploads, split view, error correlation and unconfirmed attachment retries on the release path.
- Expand the existing 1.42.0 candidate scope and record deferred field work in the [step 32 review](docs/step32-review.md). Owner acceptance, release approvals and field observations remain open.

## Unreleased — Reply completion and attachment retries (31)

- Use one completion rule for streamed AI text, personal usage and cost tracking. Accept an intact final event at a clean end of the upstream stream. A blank reply, a broken stream or a transport marker alone cannot qualify as a completed answer.
- Preserve an unconfirmed Study submission while reselecting its attachments in batches. Check existing task IDs and aliases before a changed retry can fall through to ordinary chat. Keep the decision to send a new question explicit, including on narrow screens.
- Record the engineering reassessment, isolated recovery drills and outstanding production checks in the handbook. This release remains unapproved.

## Unreleased — Interrupted study tasks and handover (30)

- Let students explicitly retry saving a stopped, fully reviewed set after a failed write. Keep the same reply, and never re-answer reviewed questions. Missing inputs still require clarification.
- Reuse the same submission ID for a course task on a manual retry of an unchanged, unconfirmed draft in Study or the Docs split view. A deliberate new submission still gets its own ID.
- Quarantine disputed usage receipts during recovery and share the durable handover checks between initial activation and later switches.
- Drain accepted work on shutdown. Require a fresh completion receipt and a clean process-manager stop before activating a new writer or falling back.

## Unreleased — Study queue and answer delivery (29)

- Give waiting students a turn across courses while keeping the two worker slots available to a single student when idle.
- Isolate failures while saving a reviewed reply or its final status. Retry publication with the original reply ID and keep the storage alarm active without requesting another solution.

## Unreleased — Conversation history (26)

- Load the newest 80 messages per conversation and fetch earlier pages on demand in Study and the SB Docs split view. Keep drafts, the reading position and in-progress replies when older messages arrive.
- Scope legacy attachment reads to the displayed page, preserve bulk reads for AI and leave full archive and search access intact. Support the previous history path via STUDYBRIDGE_HISTORY_PAGING=off.
- Treat a transport terminator without reply completion as an interrupted stream. Release the user's allowance hold while retaining reported provider cost. Keep explicit function-tool flows and normal responses intact.

## Unreleased — Request diagnostics (24)

- Keep the existing error response shape and give a safe recovery hint for unexpected server failures. Correlate request IDs, background attempts and existing AI cost entries without logging content or passing client IDs through.
- Separate first-plan queue time, model call time and storage waits. Cover dropped connections, restart, cancellation and ambiguous provider responses without releasing unresolved charge reservations.

## Unreleased — SB Docs study split (2026-12-16)

- Open Study chat beside an editable paper, or choose SB Docs from Study and open a file with the same conversation. Resize the pane or collapse it without closing the editor. Narrow windows use a stacked layout.
- Quote selected text explicitly, copy or insert answers, and review a single-block replacement before applying it. A document change invalidates the replacement. Conversation history uses the signed-in student’s existing Study account and quotas. No new storage format or server routes.
- Keep quotes separate from lecture selection, weather requests and CheatSheet commands. Protect unsent questions on return, reconcile jobs after a collapsed pane and keep manual stop available on failed refresh. A saved question with an interrupted stream must be checked in history before sending again.

## Unreleased — Bilingual course selection (23F-8)

- Read English lecture and chapter lists with a final comma and ranges using “through”. Keep question and page counts separate from the requested units in chat and PDF CheatSheets.

## Unreleased — Chinese lecture and chapter ranges (23F-7)

- Include middle units in full and abbreviated Chinese ranges for Study chat and PDF CheatSheets. Keep chapters separate from lectures, distinguish lists from ranges, and identify missing units.

## Unreleased — Course material coverage (23F-6)

- Keep requested lectures and course-wide exam, review and CheatSheet inputs available alongside recent uploads. Flag unmatched lecture numbers, unavailable originals and partial readings. Keep single-concept search focused.
- Pass long readings and PDF originals to the CheatSheet generator. Stop on a truncated reading and preserve interactive exam submission when a coverage notice is present.

## Unreleased — Integrate study upload coverage (23F)

- Include earlier uploads when a student requests all attachments while adding new files. Keep original citation IDs when search falls back and repack long files before falling back to excerpts.
- Keep requested originals available on follow-up questions and identify incomplete or unreadable material in both the model request and the student reply, including same-name slide decks.
- Exercise upload continuity, interruption, isolated accounts and rollback in the standard test suite. Retain browser coverage for draft preservation when the file limit is exceeded.

## Unreleased — Study upload coverage

- Keep newly attached and explicitly selected text ahead of historical search hits in general and course chat. Read longer selections in sections with coverage notices. Prioritize original images and PDFs over embedded figures.
- Reject a selection exceeding eight attachments before sending and retain the current draft. Distinct files with matching metadata are kept.

## Unreleased — Classmate write integrity (23E)

- Keep classmate requests and message retries tied to the original participants. Commit attachments with their messages, reject stale read receipts and preserve same-ID sync events for reconnecting clients.

## Unreleased — Notebook writes and import recovery (23D)

- Guard edits and page writes, prevent stale creation requests from reviving a deleted notebook, support an explicit draft copy and reconcile interrupted imports against saved originals.

## Unreleased — Schedule write isolation (23C)

- Keep canceled extractions out of the write queue, deduplicate imports by course and reject retry conflicts that would recreate a removed schedule item.

## Unreleased — Chat delivery and study tasks (23B)

- Commit guarded messages and files together, reconcile lost acknowledgments by ID, validate active task attempts and limit deletion to their own materials.

## Unreleased — Course and material writes (23A)

- Move course and document writes behind one dispatch, publish guarded references with document metadata and defer destructive file cleanup until deletion is durable.

## Unreleased — Course directory query (22)

- Extract only the authenticated course list read. Keep existing sorting, archive filtering, account isolation and one-time sample setup in private beta.

## Unreleased — Protect creator accounts (21-F2)

- Prevent legacy tier updates to a different creator. Preserve documented self-service tier changes and keep role changes separate.

## Unreleased — Password consistency (21-F1)

- Apply the same 8–128 limit to new passwords at signup, reset and in settings. Reject long pasted passwords without silently shortening them. Preserve existing login and verified email recovery.

## Unreleased — API compatibility checks

- Record existing route behavior and add isolated HTTP regression tests for roles, expired sessions, empty results, rejected changes, concurrent grants and partial schedule imports. No runtime changes.

## Unreleased — Grade planner loading

- Open the embedded planner on demand in a single versioned request. Show progress immediately and allow retry without reloading the workspace. Keep the standalone grade page unchanged.

## Unreleased — Workspace pages

- Split calendar, classmates, tools and console views from the application shell. Keep pending requests and drafts with their current owners. Consolidate page styles and compare control geometry against the previous build.

## Unreleased — Study navigation

- Stop the previous chat’s progress checks when leaving Study. Check the job on return without restarting it or replaying a retry or stop request. Keep manual stop available on the current task card even if history fails to refresh.
- If reading a file or sending a question fails while another chat is open, remove the unsent placeholders from the original history. Keep its draft and attachments unless the user has edited them since sending.
- Keep newer conversation selections, focus and title edits when older requests finish. After a deletion, resolve the next chat with one directory read and keep the removed chat out of drafts and history.

## Unreleased — Study task progress

- When a course is reopened before a submission is acknowledged, match saved messages by their IDs and keep the latest observed task progress. Separate submissions with identical text remain independent.
- Update received study task progress and refreshed course titles in place. Keep the current draft, caret, source disclosures and practice answers mounted while working through a problem set.

## Unreleased — Local preview

- Serve the existing privacy stylesheet in the local landing preview. Check that linked styles load and application routes remain closed in that preview. No changes to hosted pages, payment settings or the release version.

## 1.42.0 — 2026-12-15 — Remediation candidate, pending project acceptance

MINOR from 1.41.1. Adds tab-scoped text recovery, task progress and retry reporting. Keeps the 64 production records and excludes pending beta features. This candidate has not been deployed.

### Study task handover and rollback

- Cancel active batches with their parent and keep completed answers and private review drafts. Recheck ownership before starting a provider call. Inspect legacy cancellations without changing stored records. Hold a switch when billing or execution is uncertain.
- Preserve the accepted request IDs, saved solutions and independent review progress when switching between tested builds. A deliberate new run remains available. Pause new problem sets and retries during a switch.
- Check outstanding cost records and the active writer before changing versions. Keep newly written data if the program is rolled back. See [the handover guide](docs/study-rollback.md).

### StudyBridge remediation integration on 1.41.0

- Reconcile accepted voice drafts, task filters, sources and five effort levels with draft recovery, send guards and background task retries. Keep the four pending regular updates isolated in the compatibility branch.

### StudyBridge remediation compatibility

- Restore only the destination draft and attachments when a saved conversation no longer exists.
- Accept verified legacy material sources while requiring independent backup and restore files.

### Local backup and recovery (step 02A)

- Include creative outputs, reference files and pending classroom imports in scheduled and pre-release local backups. Verify files against a per-snapshot inventory before reporting a scheduled backup as ready.
- Check local backup inputs and disk space before stopping the application. Limit the stopped-service backup command to 120 seconds.
- Add [verification and isolated recovery commands](docs/local-backup.md) for the new local snapshot format. Recovery writes to a new directory and leaves the live database and configuration untouched.

### Study retry reporting

- Count the first calls of a manual retry, distinguish them from automatic retries, and keep never-run batches out of retry totals. Show the breakdown in the developer console without changing allowances or prices.

### Study review recovery

- Save private worked solutions before independent review. Recheck matching drafts after a timeout or restart, keep verified answers, and pause affected batches on checkpoint failures. Keep selected PDF pages stable across restarts.

### Study task progress

- Ignore older task revisions when polling, retrying, canceling or receiving a delayed acknowledgement. Keep refreshing the current task until it finishes and isolate replies after changes of account, course or chat.

### Duplicate Study submissions

- Keep one problem-set task and one reply when overlapping submissions use different request IDs. Remember accepted retries after completion and allow a fresh run with a new ID.

### Study job isolation

- Defer unreadable saved answers per problem set so other students can finish. Resume after recovery without spending a model attempt on the file check or repeating verified questions. Keep shared storage failures visible in service health.

### Study recovery

- Bound Study startup reads and explain delays when checking background work. Keep drafts editable and offer a read-only status retry before allowing another submission.

- On a plain mobile /app visit, load the menu directly. Share its deadline preview with the first Study or Calendar visit without overwriting desktop preferences.

- Retain unsent Study text across a same-tab reload, scoped to the signed-in account, course and chat. Clear it on confirmed submission, explicit sign-out or deletion. Files must be selected again.

## 1.41.1 — 2026-12-14 — Restore the approved location for reply sources

- PATCH from AWS 1.41.0 (`cebaeaf`). Move the existing AI reply sources switch from About to Personalization alongside dark mode, as accepted in beta. Preserve saved preferences and the feature inventory.

## 1.41.0 — 2026-12-14 — Study controls, task reminders and document previews

- MINOR from AWS 1.40.2 (`96ee45a`). Add five Study thinking levels, voice drafts, upcoming task filters, reply source preferences and in-app CheatSheet previews. Protect concurrent material deletions and verify precise slide replacements.
- Check comparisons before opening with a recommendation. Match reply length to the request and account for actual usage. Keep Luna assignments and use Sol when Terra fails the exact edit check.
- Bring forward the nine accepted beta records with their original dates. Leave the checklist, file reference chips, WeChat sign-in and the separate remediation project in beta.

## 1.40.2 — 2026-12-12 — Restore previous Study reply policy

- PATCH from AWS 1.40.1 (`ef83d02`). Restore the previously shipped Study reply policy after a live Quick comparison selected the wrong option in its opening recommendation. Keep testing the revised policy in private beta.

## 1.40.1 — 2026-12-12 — Study answer depth and verification

- All Study thinking levels are instructed to check important facts, calculations and constraints, answer each requested part, and flag missing information. Higher levels add checks for assumptions and alternatives when warranted.
- Reply length follows the question and the requested format. Everyday replies open with the answer and use short supporting points.

## 1.40.0 — 2026-12-12 — Problem set recovery and AI cost reporting

- Recover interrupted study reservations by worker attempt without clearing other active requests. Preserve unknown provider costs for reconciliation.
- Resume independent review of unchanged drafts after a graceful restart. Never publish unchecked drafts or regenerate completed batches.
- Include interruption and retry counts and calculated costs in the developer AI cost details and report API.

## 1.39.2 — 2026-12-11 — Mobile Study chat readability

- Give phone-sized Study chats more space for messages with a compact header, a chat actions menu and a single-row input. Open shortcuts and chat files without moving the conversation.
- Make Study replies easier to scan with a direct takeaway and shorter Markdown blocks. Improve paragraph breaks and Chinese bold rendering in saved and streaming replies.

## 1.39.1 — 2026-12-11 — Workbench navigation

- Return directly to the user main navigation from the developer console and Co-admin workbench.

## 1.39.0 — 2026-12-11 — Six accepted Study, billing and console updates

- MINOR from 1.38.1. Add course material deletion, pending update visibility and the Study allowance card, improve mobile reading, recover unfinished Plus orders and support sign-in on older browsers.

## 1.38.1 — 2026-12-11 — Default SB IDs for existing accounts

- Automatically assign a persistent SB ID to accounts that never received one. Users can customize it in Settings → Account and profile.

## 1.38.0 — 2026-12-10 — Course uploads, desktop reading and live print preview

- MINOR from 1.37.2. Automatically upload selected course files, expand desktop chat reading space, and preview Cheat Sheet print settings as they change.

## 1.37.2 — 2026-12-10 — Faster first sign-in

- Show editable sign-in fields in the first HTML response and open sign-in directly from the public homepage.

## 1.37.1 — 2026-12-10 — More compact Cheat Sheet defaults

- New Cheat Sheets default to two columns, an 8.5 pt minimum font size and 6 mm margins. Revisions inherit the saved print settings.

## 1.37.0 — 2026-12-10 — Drag files into course materials

- Drop files anywhere inside Course materials to upload them to the current course. The dialog highlights the drop target and keeps chat attachments separate.

## 1.36.2 — 2026-12-10 — Compact exam Cheat Sheets

- PATCH from 1.36.1. Improve the existing Cheat Sheet PDF generator with question-led sections, formulas alongside their conditions and traps, and compact typography that respects the selected print settings.

## 1.36.1 — 2026-12-10 — Reliable sign-in on refresh

- Redirect old public HTTP links to the official HTTPS site and confirm the browser session before opening the signed-in workspace. Course dialogs offer sign-in when a session expires.

## 1.36.0 — 2026-12-09 — Course and chat directory layout

- MINOR from 1.35.0. Main chat has its own entry. Rounded course groups show their conversation histories and keep new chat one click away. Each course or conversation has its own menu for management actions.

## 1.35.0 — 2026-12-09 — Study chat and classroom notebooks

- MINOR from 1.34.3 (`6a87b9a0cb6d6346d6b144661f74034d6b052de3`).
- Interactive practice exams in chat. Generate English practice papers, select compact choices or enter written answers in the AI reply, then submit for in-chat feedback and an optional detailed review.
- Clearer pen colors. Choose from visible color swatches with a clear selection ring. Pen and highlighter retain separate colors and support custom colors.
- Delete selected ink with Lasso. Circle pen or highlighter strokes and select Delete, or press Delete or Backspace. Undo or redo the deletion as one step.
- Course materials button alignment. Keep the materials label and count on one line, aligned with neighboring controls.
- Checklist and class notes previews. Preview the checklist or the current course's notes. Confirm to open the destination, or cancel to stay in chat.
- Open Main chat on Study entry. Study opens Main chat on desktop and mobile. On mobile, open the course directory from the chat header. Selecting a course restores its previously viewed conversation.
- Course and chat sidebar. Study opens a course and conversation directory with materials and upload controls in the course header. On phones, open a conversation from the directory and return to it from chat.
- Five notebook paper templates. Preview and choose plain, ruled, grid, dotted or Cornell paper. Changing a notebook’s paper preserves ink, and new pages and exports use the same pattern.
- Lasso editing, ink sync and tablet navigation. Move or duplicate selected ink and undo the action. Pending changes retry when connectivity returns, and wide tablets keep the sidebar when entering Tools.
- Two-row chat input. Type above the controls, add attachments at the lower left, and choose thinking effort or send and stop replies at the lower right.

## 1.34.3 — 2026-12-09 — Shared release acceptance

- Share pending-release acceptance across the production and private-beta consoles. Open workspaces refresh automatically, and the beta imports applicable older marks while preserving explicit clears.

## 1.34.2 — 2026-12-09 — Weekly schedule draft counts

- PATCH from 1.34.1. Honor an explicit total count for weekly schedule drafts. Keep the local date and clock when expanding the series.

## 1.34.1 — 2026-12-09 — Daily AI cost display

- PATCH from 1.34.0 (`6421dc4`). Keep today's official AI cost and the daily figures stable while changing the total-cost range. Show the daily snapshot's read time and refresh it when requested.

## 1.34.0 — 2026-12-08 — Study replies, chat photos and classroom notes

- MINOR from 1.33.1 (`847d6bd`). Study replies adapt their detail to the question and selected effort, render Chinese bold labels, and can include up to three optional reference images with source links.
- Classmate conversations show shared photos inline. Open a photo to view or download it.
- Import Word, PowerPoint, PDF or image handouts for annotation and keep writing while imports are prepared. Blank notebooks open for writing immediately. Classroom notes also support images, editable mind maps and numbered page navigation.

## 1.33.1 — 2026-12-08 — Stripe Checkout API compatibility

- Use the current Checkout Session payment method parameter for membership payments and verify the eligible methods returned by Stripe.


## 1.33.0 — 2026-12-08 — Pending update acceptance

- MINOR from 1.32.1. Co-admins and developers can mark or clear acceptance for individual pending updates in their shared site console. A changed release entry requires fresh acceptance.

## 1.32.1 — 2026-12-08 — Direct merchant Alipay

- Recognize direct-merchant Alipay using a verified, immediately expired CAD Checkout Session when the account capability does not reflect the Dashboard setting.


## 1.32.0 — 2026-12-08 — Office file deletion and AI thinking effort

- MINOR from 1.31.3 (`398f7dd`). Owners can delete files in SB Docs, Sheets and Slides. The confirmation names the file, and deletion revokes its shared link.
- Study chat offers Auto, Quick, Standard and Deep beside Send. The current browser remembers each account’s choice, and queued problem sets retain the effort selected when sent.

## 1.31.3 — 2026-12-08 — Course chat history

- PATCH from 1.31.2 (d5e2c0f). Course chat history is available next to New chat, including on mobile. Delayed directory responses preserve the newest list.

## 1.31.2 — 2026-12-08 — Chinese chat list formatting

- PATCH from 1.31.1 (d65e9ed). Fix exposed bold markers in Chinese chat lists, including punctuated labels and unfinished streaming text.

## 1.31.1 — 2026-12-08 — Stripe payment setup

- A card verification failure allows an independently verified Alipay channel to open. Deployment now identifies the failed check without disclosing customer or credential data.


## 1.31.0 — 2026-12-08 — Plus membership checkout

- MINOR from 1.30.2. Open the plan chooser from a compact billing overview. Plus passes cost CAD 19.99 for 30 days or CAD 69.99 for 120 days, with verified Stripe payments, the existing Plus allowance and 5 GiB base storage. Private beta keeps live checkout disabled.


## 1.30.2 — 2026-12-08 — Main chat label

- PATCH from 1.30.1 (`4e65aa1`). The study sidebar and chat header now show “主聊天” in Chinese and “Main chat” in English. Existing conversations retain the same identifier.

## 1.30.1 — 2026-12-08 — Synchronize the release inventory

- PATCH from 1.30.0 (`28ad6b0`). Record the two production-first updates when they reach private beta so the developer console reports their actual release status.

## 1.30.0 — 2026-12-08 — Returning visitors and SB ID sign-in

- MINOR from 1.29.1 (`15d3537`). Sign in with an email or a case-sensitive SB ID and the existing password. Signed-in visitors open their workspace from the home address. Recognized signed-out browsers open sign-in, and new visitors see the product introduction.

## 1.29.1 — 2026-12-08 — Keep automatic sample courses in private beta

- PATCH from 1.29.0 (`b58d223`). Limit automatic creation of example courses to private beta. Existing personal course copies and their learning records remain available.

## 1.29.0 — 2026-12-08 — Membership plans and sample courses

- MINOR from 1.28.1 (`d23e6d2`). Add creator-managed Pro, compare Plus passes with 5 GiB of base uploads, and seed two editable sample courses per account. Each course includes three readings available in its conversations.

## 1.28.1 — 2026-12-08 — Study document figures

- PATCH from 1.28.0 (`cdd9857`). Repair missing embedded image evidence in Study chat uploads, saved materials and follow-up questions. New Office uploads retain source-labelled figures. Earlier text-only uploads can be uploaded again to supply their images.
- Apply the ExcelJS unzipper dependency correction already tested on beta for the production dependency audit.

## 1.28.0 — 2026-12-04

- MINOR from 1.27.0 (`d20b77e`). Grant Co-admins read-only access to pending beta updates from their console, including manual refresh.

## 1.27.0 — 2026-12-04 — Private beta single sign-on

- MINOR from 1.26.0 (`321eeae`) for main-site single sign-on. Authorized users open their beta workspace directly, including the first visit. Existing beta profiles and courses are preserved.

## 1.26.0 — 2026-12-04 — Monthly Co-admin Plus grants

- Co-admins can upgrade registered Standard accounts by email. Each Co-admin shares three grants per Beijing calendar month across direct upgrades and single-use Plus invitations. Existing current-month invitation records count toward the allowance.

## 1.25.0 — 2026-12-04 — Numbered chat files and developer release tracking

- MINOR from 1.24.2 for two new features in study chat and the developer console.

- In the developer console, Users now appears directly above Invitation code (previously Plus invitations).

- The developer console lists updates still on beta, with their first beta date, days waiting, scope and change summary. Refresh compares the active deployments.

- Study chat now has a searchable file library. Existing and new chat attachments receive stable numbers within each conversation. Select a file to insert a reference or type “文件二” / “file 2” to ask about it.

## 1.24.2 — 2026-12-04 — Account role management

- The developer console links directly to its user list and labels each editable account’s role selector. Private beta links point to the main console’s user list and preserve the destination through password and Google sign-in.

## 1.24.1 — 2026-12-04 — Private beta role synchronization

- PATCH from 1.24.0. Existing and new beta accounts use their main-site role and membership, including after Google login. Co-admins receive their AI allowance and can manage their own Plus invitations. Demotion blocks subsequent beta access.

## 1.24.0 — 2026-12-04 — Private beta access

- MINOR from 1.23.4. Admins and Co-admins can open the isolated test workspace at `/testing_server` and verify their account email. Admins can change an account between Standard, Plus and Co-admin in the developer console. A demotion revokes access on the next request.

## 1.23.4 — 2026-12-04 — Step-by-step help after project plans

- Study chat can offer to guide a student through the first task after presenting the complete project plan. Accepting starts the walkthrough with the materials already in the conversation.

## 1.23.3 — 2026-12-04 — Course design guidance from attachments

- Study chat uses readable attachment text to guide projects and answer independent questions. Figure references in report guidelines no longer stop a reply, and students can get help with the available information when a diagram is missing.

## 1.23.2 — 2026-12-02 — Upcoming dates in schedule drafts

- Resolve month-and-day plans without a year to the next occurrence in the schedule time zone, including today. Keep missing clock times available for review.

## 1.23.1 — 2026-12-02 — Faster classmate chats

- Load the classmate list without embedded profile photos. Fetch only the selected conversation when opening a chat and during live chat refreshes. Show outgoing messages immediately with a sending indicator and confirm them from the send response.

## 1.23.0 — 2026-11-26 — Classroom notes on desktop and tablet

MINOR from AWS 1.22.6 for new note editing and tablet paper features.

- Create landscape A4 blank notes on tablets. Landscape windows use the full writing width with vertical scrolling inside the paper. Portrait windows fit the sheet. Existing documents and uploaded PDFs retain their original dimensions.
- Keep the tablet main menu available on demand and compact the upper workspace controls across screen sizes.
- Resize selected sticky notes from their edges or corners. Use the keyboard to delete, duplicate, copy, paste, undo and redo on macOS and Windows.
- Hand off desktop scrolling at either paper boundary when the user scrolls again.

## 1.22.6 — 2026-11-26 — Gmail mailbox interface update

- Add a read-only Gmail MCP connection for the free Google Standard tier. A same-address reauthorization at cutover keeps existing learning notices and avoids reanalyzing previously processed messages.

## 1.22.5 — 2026-11-26 — Mobile selection and readable dropdowns

PATCH from AWS 1.22.4 (`69c737c`): fix the existing mobile navigation highlight and dropdown text layout.

- Highlight the workspace just left when the mobile main menu appears, including returns by swipe. Prevent touch hover from highlighting a second menu item.
- Give image settings and SP Docs, SP Sheets, and SP Slides dropdowns enough vertical space for mobile text.

## 1.22.4 — 2026-11-24 — Reliable mobile workspace return

PATCH from AWS 1.22.3 (`aeca3ee`): make mobile back gestures and the main menu button return once, and reduce work during existing navigation and sign-out.

- Return to the main menu in one step using the button or an inward swipe. Preserve the mounted workspace, its draft, and incoming Study replies.
- Reduce work when leaving chats or clicking a feature already loading. Show sign-out progress and allow retry after a failed or timed-out request.

## 1.22.3 — 2026-11-24 — Shorter release pauses and direct workspace links

PATCH from AWS 1.22.2 (`1140ced`): prepare release dependencies before a service pause and honor explicit workspace links.

- Open explicit student workspace links at their requested page even when the account last used the developer workspace.
- Prepare release dependencies before pausing the Lightsail service. Preserve the previously installed dependencies for rollback alongside the existing private data backup.

## 1.22.2 — 2026-11-23 — Keep official AI costs visible

PATCH from AWS 1.22.1 (`e04d917`): retain archived official spend while billing sync is delayed.

- Keep synced official AI spending visible during reporting delays, including after a UTC date change or range switch. Identify missing days and show recorded request costs separately when no official snapshot is available. Show USD 0.00 with a pending label for today until official data arrives, and retain the selected range while refreshing it.

## 1.22.1 — 2026-11-23 — Faster workspace loading

PATCH from AWS 1.22.0 (`2a7169f`): load profile media separately from sign-in.

- Open the signed-in workspace without downloading the avatar or cover in the session response. Load account images separately and reuse validated browser copies. Saving profile text retains the saved images.

## 1.22.0 — 2026-11-22 — Upload storage limits

MINOR from AWS 1.21.3 (`6f21a35`): add account upload quotas and a creator storage report.

- Add account-wide limits for uploaded course materials and learning chat attachments. Standard accounts start at 512 MiB, Plus accounts at 1 GiB, with an in-app warning at 80%.
- Show storage usage, blocked uploads and extra-storage requests in the creator dashboard. Students can open the Plus page or request extra storage, and the creator can grant 1 GiB per request.

## 1.21.3 — 2026-11-22 — Faster workspace entry and reliable file opening

PATCH from AWS 1.21.2 (`866bf7d`): fix startup waiting, course-material payloads and Office file opening.

- Show a startup screen on opening or refreshing the app. Signed-in workspaces load as soon as the session is confirmed. A session check that times out shows a retry message.
- Load course-material names and types first. Open a material to read its text or view the original PDF. Background material loading preserves chat drafts, focus and scrolling.
- Keep Office library cards mounted when the course list arrives, including during rapid tab changes. Show an explicit error and retry if an editor or file cannot open.

## 1.21.2 — 2026-11-22 — Keep the sidebar in place

PATCH from AWS 1.21.1 (`8246f2c`): keep the left navigation at its current scroll position when switching between desktop features.

## 1.21.1 — 2026-11-22 — Faster grading rule recognition

PATCH from AWS 1.21.0 (`801c14b`): improve Grades recognition speed and display its progress.

- Speed up Luna for short, readable syllabus text with a complete explicit grading table. Keep the same source verification and model settings for native PDF reads and complex rules.
- Show a cancellable progress indicator while reading a grade screenshot or extracting syllabus rules from an upload or saved material. If recognition takes longer, keep the dialog responsive and show that work is still underway.

## 1.21.0 — 2026-11-22 — Open problem-set source citations

MINOR from AWS 1.20.2 (`e677b20`): open a saved answer citation directly from the worked solution.

- Expand a compact Sources label beside a worked step to see filenames and locations. Open a cited PDF page or passage in a modal and return to the same answer on close.
- Put citations beside matching formulas and add a light highlight when the formula can be matched uniquely in the original text. Label derived answers, missing course evidence, and stale citations.
- Reuse stored evidence and PDF text without adding model calls or passing preview links into model context.

## 1.20.2 — 2026-11-22 — Syllabus model routing

PATCH from AWS 1.20.1 (`caab536`): use Luna for verifiable course-grading rules.

- Inspect the original syllabus on upload or when using saved course material. Clear weights and unconditional drop-lowest rules that pass source checks can save after one Luna call.
- Send detectable grading exceptions and unreadable scans to Sol for manual review. Attempt one Sol read if Luna's output is unusable or fails verification. An existing plan conflict goes straight to user review without an extra model call.

## 1.20.1 — 2026-11-22 — AI model routing

PATCH from main 1.20.0 (`3ac69e1`): improve model selection in existing workflows.

- Use Luna for simple study lookups, definitions and text edits even in exam or assignment mode. Keep Sol for worked problems, proofs and mock exams.
- Use Luna first for typed or transcribed schedule drafts, grade screenshot reading, course-topic extraction and simple single-slide edits. Retry once with Sol when the draft fails validation or a grade screenshot yields no numeric scores. Full presentation drafts, complex slide work, exercises, grading rules and official calendar verification keep their existing routes.

## 1.20.0 — 2026-11-22 — Study chat summaries in SB Docs

MINOR from main 1.19.0 (`7653934`): turn a Study conversation into an editable, exportable document.

- Summarize a course conversation or General chat from its Study header. Save the result as an editable SB Docs file with headings and bullet points, and open it for editing, DOCX export or printing to PDF.
- Reuse the saved file when summarizing the same chat contents in the same language. Summaries stay in the account's Docs library when the user navigates away.

## 1.19.0 — 2026-11-22 — Daily AI costs

MINOR from AWS 1.18.0 (`9063624`): add an always-visible daily AI spending summary to the creator console.

- Show today's official USD spend and recent daily amounts at the top of the creator console, using UTC reporting days and the existing cost report. Keep the range totals, feature breakdown and reconciliation below.

## 1.18.0 — 2026-11-22 — Blank classroom notes

MINOR from AWS 1.17.0 (`f53240f`): introduce course-scoped blank notes and a direct Study entry point.

- Create a blank A4 note in the selected course from Tools or from the Study course header. Use the existing handwriting, text, autosave and export tools alongside uploaded PDFs.
- Keep blank notes in the course's notes and materials lists. Store their annotations through the existing private course-note records.

## 1.17.0 — 2026-11-22 — Co-admin access

MINOR from AWS 1.16.0 (`dccf210`): introduce a dedicated invitation workspace and weekly AI allowance policy for Co-admin accounts.

- Restrict the full developer console and its APIs to configured creator emails. Existing invitation-based administrators resolve to Co-admin.
- Give Co-admins a dedicated workspace to create and copy their own single-use Plus invitations.
- Remove the Co-admin weekly AI allowance cap while continuing to record usage and provider costs.

## 1.16.0 — 2026-11-21 — Office editing and collaboration

MINOR from AWS 1.15.3 (`1f8968f`): add shared editing by link and new native editing controls across Docs, Sheets and Slides.

- Add editable Docs tables with row/column operations, merge/split, column resizing, literal find/replace, first-line indentation and paragraph spacing. Preserve tables and spacing through DOCX export/import and print styling.
- Add Sheets rectangular, row and column selection, bulk formatting/clearing, TSV copy/paste with relative-reference adjustment, row/column insertion/deletion with reference rewriting, and persisted row heights/column widths. Window the grid to at most 60 rendered rows and reuse formula calculations between selection changes.
- Add Slides multi-selection, collective drag/nudge, alignment, front/back ordering and copied elements with fresh identities; selected objects retain their real stacking order.
- Add authenticated, revocable link sharing for all three editors. Docs rebases concurrent text steps; Sheets/Slides synchronize stable-id field changes. Durable version checks and batch receipts protect concurrent saves and lost-response retries; local-only undo is rebased over collaborators' changes. Show active collaborators and retain disconnected drafts.
- Use a thin neutral focus outline for text fields, keep compact menus usable on phones, and give Sheets range and formula fields room to sit side by side.
- Use the latest accepted value for edits to the same cell or element field. Preserve a local copy when an offline draft falls outside the replay window or conflicts with a worksheet structure change.

## 1.15.3 — 2026-11-21 — GPT-6.2 Sol

PATCH from 1.15.2 (`8703228`) for an upgrade to the existing Sol route.

- Use GPT-6.2 Sol for advanced study help, PDF problem sets, learning tools, long schedule imports, grades, and Office AI previously handled by GPT-6.1 Sol. Resolve the old model setting at runtime.
- Use the published Standard rates in the account and provider cost ledgers, including cached and long-context tokens. Ordinary requests use Luna by default.
- Add an opt-in paired API evaluation for Chinese math, a graph PDF, and a scoped Slides edit. Report correctness, time to first text, completion time, and token-based cost.

## 1.15.2 — 2026-11-21 — Image history deletion

PATCH from verified AWS 1.15.1 (`5979781`): make the existing image deletion
action discoverable in work history and reuse the established confirmation UI.

- Expose the existing work/file deletion action beside each finished or failed image history entry with a quiet rounded icon button. Use the shared StudyBridge confirmation dialog, retain failed deletions for retry, and guard duplicate clicks, account changes and late history refreshes.
- Preserve image generation, existing AI cost records, theme/language choices and keyboard/touch access.

## 1.15.1 — 2026-11-21 — Mailbox consent and cost correction

PATCH from verified AWS 1.15.0 (`f1a56e6`): correct implicit background
analysis in the existing mailbox assistant, without adding a new workflow.

- Linking/relinking Gmail or Outlook only establishes a connection. Automatic AI
  analysis requires a separate per-mailbox opt-in in Settings; legacy connections
  default off without deleting tokens, notices, schedules or processed markers.
- Workers and manual sync enforce the persisted setting. Turning off stops new
  analysis; already-dispatched work may finish once. Keep its lease and saved
  result so rapid toggling/restarts cannot duplicate the paid request. Preserve
  provider backoff and cursors when enabling again.
- Use Luna for automatic mail classification/extraction and explicit email reply
  tasks, even when a message mentions exams or assignments. Update status text,
  Chinese/English consent explanations and privacy documentation.
- Validate local/DynamoDB opt-in, legacy rows, stop races, deduplication, HTTP
  CSRF/ownership and actual mocked model dispatch; no live AI calls in tests.

## 1.15.0 — 2026-11-21 — Office file libraries

MINOR from verified AWS 1.14.2 (`96f9d42`): introduce unified file libraries
for Docs, Sheets and Slides, with explicit blank-file creation and previews.

- SB Docs, SB Sheets and SB Slides now open to a file library with existing
  editable projects and AI-generated files labeled by source, newest first.
  Search names, filter sources, open saved work or start a blank file explicitly.
- Generated files retain their preview, download and revision workspace. Local
  recovery drafts remain visible; returning from the editor saves first and
  keeps unsaved work visible when a save fails.
- Display a thumbnail card grid with a fixed first blank-document creation card
  (and corresponding blank spreadsheet/presentation cards), filenames, update
  dates and source labels. Generated files reuse their available PNG previews.
- Paint the directory before loading visible native first-page thumbnails, with
  at most two preview reads at a time and account/version-scoped caching. Keep
  editor execution on explicit open/new actions; preview failure never blocks
  opening a file. Preserve bilingual UI, account palettes, dark mode and mobile layouts.

- Fix reopening a clean library file showing an old editor copy after another
  device updated it. Preserve local unsaved work when reopening.
- Finish a pending file open before returning to the library or creating another
  file, so delayed responses cannot replace newly entered content.

## 1.14.2 — 2026-11-21

- Keep official consumption as the only total; remove legacy estimates and never substitute local amounts when official sync is unavailable. Show UTC coverage, historical/start-day/new differences and daily reconciliation without clamping signed gaps.
- Attribute new calls to feature, trigger and operation; reject unmetered generation endpoints before dispatch.
- Opening the developer console no longer runs a paid AI probe. Explicit detection retains shared caching. Persist mailbox analysis markers, including irrelevant mail, and extend retry backoff across restarts. Automatic reminders remain enabled.
- PATCH from verified AWS 1.14.1 (`0c0bd96`): correct existing accounting and eliminate redundant calls; no new product module.

## 1.14.1 — 2026-11-20 — Office first-open performance

PATCH from verified AWS 1.14.0 (`14a317a`): shorten existing editor startup and
reuse unchanged public resources without changing editing or recovery behavior.

- Preload the shared Docs/Sheets/Slides editor at low network priority on the
  tools page, without executing it or fetching private files; skip preloading
  when data saver or a slow 2G connection is reported.
- Fetch the project list alongside the editor download, share it across tools
  for at most 30 seconds, and invalidate it after saves and account changes.
  Read local recovery drafts concurrently with the list while preserving cloud
  conflict checks and draft priority.
- Content-fingerprint the lazy editor URL for immutable caching; builds refresh
  the key automatically and source checks reject stale keys.

## 1.14.0 — 2026-11-20 — AI cost controls

MINOR from verified AWS 1.13.0 (`f59ccfb`): add persistent cost protections and
official-history archives alongside the approved accounting/calendar fixes.

- Calendar discovery is now demand-driven on timetable import/explicit matching;
  verified scoped calendars persist across course sets and service restarts, while
  saved-event reminders continue automatically without AI.
- Added durable paid-call deduplication, failure cooldowns and gross-spend safety
  budgets independent of personal failure refunds. Developer-only diagnostics show
  prevented requests, failed call costs and unknown expenses.
- Unified trailing-stream, incomplete-response and cancellation accounting; save
  provider request IDs early and retain usage even on failed HTTP responses.
- Audio admission measures file duration; image admission uses model/quality/size
  and reference dimensions instead of fixed reservations. Actual usage settles costs.
- Official consumption is the primary cost total with separate local feature
  estimates and unallocated differences. All history is independent of local
  collection start; persistent snapshots, request coalescing and rate-limit backoff
  preserve dated results. Cash top-ups/taxes/balances remain explicitly unconnected.
- Removed blind web/API retries and coalesced developer health checks. Operational
  failures use simple student messages; detailed diagnostics stay in developer views.


## 1.13.0 — 2026-11-20

- MINOR from verified AWS production 1.12.9 (`69ecb54a9eb8b8534e78a5e4c85188621fca1171`): introduce complete AI cost accounting and six reporting periods. Preserve the latest interrupted-task allowance refunds and concurrent chat loading.

- Skip unnecessary deployment restarts when Google, SMTP and payment configuration values are unchanged, including reordered configuration lines.
- Preserve automatic calendar updates and independent schedule reminders while persisting refresh claims, source digests and retry backoff across restarts. Reuse unchanged official pages; use Luna for validated simple date extraction and Sol for ambiguity, makeup rules and official discovery.
- Reuse identical saved material text and indexed excerpts; omit unrelated padding from focused retrieval while retaining broad reviews, fresh uploads and source citations.

- Add a prominent total AI cost section with independent last 7/30/90/180/365-day and all-time filters. Retain cost records without expiration and sum integer microdollars before display; keep activity-report periods separate.

- Record user and platform AI calls independently of activity metrics, including shared calendars, product help and health checks. Add source/model cost details and explicit unknown/pending records to the existing bilingual developer console.
- Correct cache-write pricing and reservations for 30-minute/12-hour cache lifetimes; keep personal allowance limits unchanged. Preserve durable pending records on interruption or settlement failure.
- Add optional project/key-scoped OpenAI Costs reconciliation with pagination, UTC windows and explicit missing-configuration/error states. Historical gaps are not fabricated; official spend and calculated usage remain separate.
- Document rollout, billing credentials, retention and model routing in `docs/ai-cost-accounting.md`. Keep learning-answer models and existing automatic reminders. Official Costs access remains optional and requires separately supplied server credentials.

## 1.12.9 — 2026-11-20

- PATCH from verified production 1.12.8 (`89b1af32f060641348053e7831c41005c4dc794c`): reduce existing course-chat loading latency by starting conversation discovery, saved history and background-task state together instead of three serial reads.
- Reuse the prefetched task snapshot without a duplicate request; resolve deleted saved conversations against the directory before displaying history. Retain account/course guards, cache restoration, retry behavior and independent material/calendar loading.
- Validate parallel request starts, deleted-chat fallback, stale responses and task polling. At a controlled 150 ms per-request delay, three complete-load runs improved from 455–456 ms to 151 ms; this is a simulated latency benchmark, not a production timing guarantee. No new features, dependencies or data migration.
- Rollback code target: `89b1af32f060641348053e7831c41005c4dc794c`; retain user data.

## 1.12.8 — 2026-11-20

- PATCH from verified production 1.12.7 (`2d490fda72651809c8a79d398631add28bb53c45`): correct allowance charged for interrupted work; preserve the latest responsive course chats and stable input. No new product features or dependencies.

- Release expired AI reservations instead of converting abandoned work into estimated user spending. Network failures, invalid responses and incomplete/error streams release their reservation.
- Associate generated-image/document charges with server-created job IDs. Failed or restart-interrupted jobs refund linked spending and reservations atomically, including restart recovery on allowance refresh; successful jobs and unrelated requests retain their charges. Late callbacks and repeated recovery cannot charge or refund twice.
- Show confirmed refunds beside failed generation results. Legacy settled totals lack per-job identifiers and are marked for review rather than guessed; successful responses without usage and deliberate stream cancellation retain their existing estimate policy.

## 1.12.7 — 2026-11-20

- PATCH from verified production 1.12.6 (`958a9a3fde1d5750be985cc1c5c161f38c9a734c`): complete existing course navigation fixes by keeping loaded empty chats stable, closing mobile course navigation immediately and avoiding a redundant directory fetch for known courses.
- Load materials and calendar independently of chat history, patch only their display regions, and retry material failures without interrupting chat. Preserve the composer node, focus and selection when the same chat renders.
- Validate navigation/error/slow-resource regressions, real browser input with 15-second auxiliary delays, source/assets and release policy. No new features, dependencies or data migration. Rollback code target: `958a9a3fde1d5750be985cc1c5c161f38c9a734c`; retain all user data.

## 1.12.6 — 2026-11-20

- PATCH from production 1.12.5 (`3dc6e8b697f9278dbef97960f46d17633188e764`): repair existing controls across pages. Prevent repeated clicks selecting button/disclosure labels, remove pointer-only focus rings after Office dropdown dismissal, and align single-select arrows with consistent inset and text spacing.
- Preserve selectable body/editor text, keyboard focus, native listboxes, account palettes and dark mode. No new features, dependencies, configuration changes or data migration.
- Validate Chrome/WebKit interactions and responsive themes, source/assets and release policy; verify deployment health and exact public assets. Rollback code target: `3dc6e8b697f9278dbef97960f46d17633188e764`; retain user data.

## 1.12.5 — 2026-11-20

- PATCH from verified production 1.12.4 (`628321680af4b5b9677ecda0b80bfe405e9f50f2`): repair sign-out and notification continuity and improve existing health diagnostics. Preserve default-chat/history fixes; no new product features, dependencies or data migration.

- Confirm sign-out on the server before clearing the workspace. Failed sign-out keeps drafts and shows a localized retry message instead of implying the session ended.
- Resume the exact schedule or classmate notification after password login and Google OAuth. Only signed, allowlisted internal notification identifiers pass through OAuth.
- Extend `/api/health` with bounded, cached database readiness and background-loop failure/staleness reporting. Return 503 for failed checks; retain existing deployment fields. Expose push-provider acceptance/failure timestamps without claiming device receipt. See [health monitoring](docs/health-monitoring.md).

## 1.12.4 — 2026-11-20

- PATCH from verified production 1.12.3 (`415e033cb7da52f20d6f5bdceb4a4ba4ff576ab0`): show the implicit default chat immediately for unvisited courses and refresh the folder before history and schedule finish loading.
- Preserve recent per-account/per-conversation history while switching courses; show explicit loading and retry states instead of a false empty welcome. Deduplicate empty-course conversation creation and retain deletion semantics.
- Validate new-course browser clicks, slow/failed navigation regressions, history isolation, source/assets and release policy. No new features, dependencies or data migration. Rollback code target: `415e033cb7da52f20d6f5bdceb4a4ba4ff576ab0`; retain user data.

## 1.12.3 — 2026-11-20

- PATCH from verified production 1.12.2: refine existing notes/Office layouts and unify dropdown presentation and toggle behavior. Preserve the latest chat-history fix. No new features, dependencies or data migration.

- Fix Office dropdowns so clicking the same font, font-size or other selector again closes its menu. Handle each pointer gesture once, preserving selection and switching between menus.

- Round Office fields and their expanded dropdown menus consistently. Keep menus within the viewport and outside toolbar clipping, follow account palette/mode, and support keyboard navigation, type-to-find, Escape and outside-click dismissal.

- Inset Office dropdown chevrons consistently from the right border, reserve space between text and arrow, and inherit the current theme color across Docs, Sheets and Slides. Preserve existing selection values and compact mobile project selection.

- Remove the unused sticky-note toolbar gap from the notes workspace. Show contextual actions below the paper only when a note is selected, keeping the canvas position stable while editing.
- Keep course labels, tool hints and narrow-screen Office status text at a readable 11px; preserve document/cell formatting and account colors.
- Give horizontally scrolling Office controls room for keyboard focus outlines and remove the clipped first-action margin on narrow layouts.

## 1.12.2 — 2026-11-20

- PATCH from verified production 1.12.1 (`974bd6585763fc9684c55beff98369889183be77`): preserve active chat history and drafts when reselecting its course or conversation; resolve stale saved conversation IDs consistently.
- Validate navigation, history isolation and retry regressions, source/assets and release policy. No new features, dependencies or data migration.
- Rollback code target: `974bd6585763fc9684c55beff98369889183be77`; retain all user data.

## 1.12.1 — 2026-11-20

- PATCH from verified production 1.12.0 (`acbdf7cd0db4b7fbcfb030f8c73bdae3e2ff3391`): fix existing document dropdowns so a second click on the same trigger closes the options. No new features, dependencies or data migration.
- Preserve toolbar appearance, editor settings and selection, keyboard navigation, outside-click dismissal and account themes.
- Validate Chrome/WebKit mouse and touch interactions, source/assets and release policy. Rollback code target: `acbdf7cd0db4b7fbcfb030f8c73bdae3e2ff3391`; retain user data.

## 1.12.0 — 2026-11-20

- MINOR from verified production 1.11.1: add in-place course creation from Course notes. Preserve the existing workspace, shared course store and upload flow; no database migration.

- Add an always-available “Add course” action to the course notes picker. Open the shared course creation dialog in place and stay on the notes page. Save current notes, add the new course to Study’s shared course list and select it for uploading; cancellation preserves the current material. Support empty course lists, keyboard access and Chinese/English labels.

## 1.11.1 — 2026-11-20

- PATCH from 1.11.0: fix false login redirects when session verification encounters network failures, rate limits, server errors or malformed responses. Only a confirmed 401 opens login; other failures preserve the URL and show a bilingual refresh prompt.
- Add startup and feature-navigation regression coverage. No new features or data migration.

## 1.11.0 — 2026-11-20

- MINOR from production 1.10.0: add platform-funded product help in Study using fixed `gpt-6-luna`.
- Open a compact AI button into a right-side help panel; preserve Chinese/English, account themes, mobile layout and Study drafts.
- Route learning requests back to Study; return only reviewed product guidance with bounded requests and per-account rate limits.
- Explicitly bypass personal AI allowance metering for product help only, including accounts with exhausted allowances.
- No data migration; preserve existing production features and private configuration.




## 1.10.0 — 2026-11-20

- MINOR from verified production 1.9.5 (`2c56b6516c21b981424698a00480065ca5eedc2f`): add sticky notes and complete annotated PDF export; preserve the latest landscape tablet and account appearance fixes.

- Fix course-folder arrows so expand/collapse responds immediately, preserves cached chats on fetch failure, supports retry and ignores stale responses after rapid clicks or navigation. Refresh only the changed folder to preserve the active composer.

- Add yellow sticky notes to course PDFs with bilingual typed text, attached handwriting, drag/resize, independent duplication and customizable backgrounds. Include them in cloud drafts, undo/redo and full PDF/page-image exports.

- Give pen, highlighter and eraser distinct cursors and show a quiet active-tool hint.
- Support continuous whole-annotation erasing with one undo per gesture; enable Browse dragging and guard editing during page changes/export.
- Export the full original PDF with notes on all marked pages, including local drafts, Chinese text and rotated/cropped pages. Preserve unmarked pages and original selectable content.
- Add export progress/cancellation and authenticated whole-document note reads; avoid incomplete exports when notes cannot be loaded.
- Preserve the previous document when its replacement notes fail to load, and retain the material selection when returning to the tool.

## 1.9.5 — 2026-11-20

- PATCH from 1.9.4: show localized Grades loading feedback immediately instead of a blank workspace while waiting for account data.
- Mount Grades once per navigation, skip source/PDF link scans for empty grading rules and avoid unused forecast summaries.
- Preserve fresh account reads, recorded grades, calculations, palette tokens and the latest tablet layout fixes.

## 1.9.4 — 2026-11-20

- PATCH from production 1.9.3: repair existing tablet responsive layouts; no new features or data migration.
- Prioritize landscape with a compact sidebar, readable workspaces and larger touch targets.
- Use full-page navigation up to 900 px and preserve the active page and drafts across rotation/split view.
- Preserve latest production workflows, account appearance and bilingual UI.

## 1.9.3 — 2026-11-20

- PATCH from 1.9.2: fix existing account appearance consistency without adding features.
- Preserve course note and grade planner control states in dark mode; restore selected note material accent colors.
- Remove fixed blue from custom daytime primary actions and preserve PDF paper colors.
- Remove the legacy standalone grade shell's fixed celadon palette. The current embedded Grades page inherits account appearance, including empty states.

## 1.9.2 — 2026-11-19

- PATCH from 1.9.1: refine the existing guest course's question-entry guidance.
- Guide visitors to the question composer and accept rephrased sample questions
  about elasticity and the midpoint method.
- Show a grey example in the first empty composer. Enter or Space fills an
  editable draft; a separate Enter press or Send submits it. Support manual
  input, Chinese composition, Shift+Enter and a touch-friendly text action.
- Keep the composer compact, highlight its rounded boundary and align the
  guest language-selector chevron.


## 1.9.1 — 2026-11-19

- PATCH from verified production 1.9.0 (`b809643834d0201c797a2d87e4b0daf241cb8fe0`): fix navigation and refine existing tool controls; no new product capability or data migration.
- Switch between Course notes, Docs and Sheets through the top tabs without rebuilding the page shell; retain the selected notes workspace.
- Style Upload PDF as a compact rounded button using the selected account palette.
- Simplify Docs and Sheets typography, spacing and toolbars, and collapse existing AI assistance until requested. Preserve draft and disclosure state across tool switches.
- Keep responsive layouts, Chinese/English labels and independent light/dark mode.

## 1.9.0 — 2026-11-16

- MINOR from verified production 1.8.0 (`1a2183375d2e4bf7fd92f563696cbdcf083e1c08`): introduce course PDF notes and automatic course-code filing.
- Put notes first in Tools with quiet icon controls for pen, highlight, text, eraser and undo/redo; support desktop, phone and tablet with localized labels and account themes.
- Preserve per-page cloud saves, local draft recovery, existing grades, course archives and account data. No data migration; rollback code target is `1a2183375d2e4bf7fd92f563696cbdcf083e1c08`.

## 1.8.0 — 2026-11-16

- MINOR from 1.7.2: add an interactive guest Study workspace and a separate
  prebuilt course. Guest coursework stays inside the visitor’s browser.

- Add a bilingual, sign-in-free microeconomics lesson with two original sample
  readings, prepared Q&A, clickable source sections and a three-question quiz.
- Show answer-specific feedback, an optional review date and a retry action.
  Keep guest progress in the browser and support light and dark display.
- Open the demo in the Study workspace layout, with the familiar course
  sidebar, question composer, conversation switching and Study topics · Practice.
- Let guests create a new course, select and upload a bundled sample TXT in
  the course sidebar, then ask a prepared question and open its citation.
- Start visitors in an empty workspace with one highlighted next action at a
  time. Keep the prebuilt Microeconomics lesson available as a separate entry.
- Link to both experiences from the homepage and its local preview.

## 1.7.2 — 2026-11-16

- PATCH from 1.7.1: polish existing tools, classmates and community layouts; no new capability or data migration.
- Use restrained tool tabs, compact contact rows and a divided community reading/composer layout.
- Preserve existing action handlers, editor canvases, data flows, bilingual copy and account palette/light-dark settings.
- Validate responsive layouts, existing regression tests and production assets after AWS deployment.

## 1.7.1 — 2026-11-16

- Classification: PATCH from verified production 1.7.0 (`2d9a5d0`). Fix existing
  grade planner precision and numeric field layout; no new feature or migration.

- Show two decimal places in the account grade planner and its local preview,
  including linked sliders and inverse score requirements. Preserve both 0–100
  scales and explicit unreachable-target feedback.
- Reserve room for full numeric values and allow helper text to wrap on narrow
  screens; finish numeric formatting after editing without interrupting typing.

## 1.7.0 — 2026-11-16

- Classification: MINOR from verified production 1.6.0 (`5e1c017`). Add structured drop-lowest grading rules to recognition, manual setup, recorded grades and forecasts.

- Drop the lowest one or several grades in a category. Set the number manually or extract a clear rule such as “best 8 of 10” from a syllabus. Keep each recorded score visible and recalculate which ones count when grades or forecast assumptions change.
- Recognize syllabus wording such as “Only your 9 highest quiz scores will count.” Open the setting directly from a grade category and preview which scores count before saving.

## 1.6.0 — 2026-11-16

- Classification: MINOR from verified production 1.5.1 (`448e5ed`). Add developer problem reporting and email notifications.

- Add a developer inbox for tracked service failures and user-submitted reports.
  Review the account, action, error code, request reference and environment.
- Group repeated server failures, save feedback before emailing the configured
  operator, and expose delivery and resolution status in the inbox.

- Give each user a labeled button that expands and collapses their summary
  in the user list. Fix the 7-day and 30-day controls in both usage views.

## 1.5.1 — 2026-11-16

- Classification: PATCH from production 1.5.0 (`d5d9548`): refine the existing
  public homepage presentation and fix grade-demo interaction; no new product
  capability, major product redesign or data migration.
- Publish the approved asymmetric hero, neutral light-gray feature panels,
  centered closing section and black product-style actions, with bilingual
  responsive layouts. Keep the product walkthrough empty for later follow-up.
- Give both grade sliders a 0–100 scale, preserve bidirectional calculation and
  attainable bounds, and show two decimals without clipping on mobile.
- Carry only homepage changes onto current main; preserve current account,
  learning, scheduling, analytics, mail and release-policy implementations.

## 1.5.0 — 2026-11-14

- Classification: MINOR from verified production 1.4.3 (`71b9a45`). Add two developer-facing reporting views.
- Add 7-day and 30-day usage overviews and individual user summaries with
  activity, onboarding, operation errors and AI usage from the allowance ledger.
- Limit analytics to administrators and store usage metadata without exposing
  learning content. Keep Chinese and English labels and the existing themes.

## 1.4.3 — 2026-11-14

- Classification: PATCH from verified production 1.4.2 (`0dcaf61`). Clarify the calendar shortcut for the next scheduled item.
- Label the shortcut “跳到该日期” / “Go to date” to identify the scheduled date. Keep date selection in place.

## 1.4.2 — 2026-11-14

- Classification: PATCH from production 1.4.1 (`62e8555`). Restore the default calendar view and move the existing checklist to a separate entry.
- Open Schedule directly to the monthly calendar and upcoming agenda. Open Today's checklist from a single button next to reminder settings and return to the selected calendar date.

## 1.4.1 — 2026-11-14

- Classification: PATCH from production 1.4.0 (`336e104`). Fix scrolling during date selection in the existing calendar.
- Keep the current scroll position when choosing a date from the calendar or using “View day” on the next scheduled item. Update the selected date and details in place and retain keyboard focus.

## 1.4.0 — 2026-11-14

- Classification: MINOR from production 1.3.2 (`97e2a50`). Introduce a course-connected daily checklist in Schedule.
- See tasks, review plans, classes, and personal events across the account. Plan existing tasks without moving their deadlines, and save or complete course-linked goals with optional quantity progress.
- Open Today from the Study header. Calendar and Today share saved records, and the review planner recognizes existing plans and course exams.
- Collapse the study onboarding tasks to a single progress row by default. Expand it to see completed steps and the current action.

## 1.3.2 — 2026-11-14

- Classification: PATCH from production 1.3.1 (`a37299f`). Fix the existing grading-rule save feedback and presentation of saved special rules.
- Show saving progress and confirm success before returning to grades. Keep saved special grading notes collapsed and distinguish calculation limits from confirmation.

## 1.3.1 — 2026-11-14

- Classification: PATCH from verified production 1.3.0 (`35bbf13`). Refine the existing study onboarding layout and repair its course materials shortcut.
- Use one surface behind the study reminder and conversation. Show onboarding as a compact task list with green completion checks, a progress count, and an action on the current step.

## 1.3.0 — 2026-11-13

- Classification: MINOR from verified production 1.2.32 (`3f4520b`). Add important learning and calendar workflows, preserving the latest native grades, course archives, usage accounting, password recovery and release safeguards.
- Guide an empty study conversation through choosing a course, uploading materials and starting a question or practice.
- Prioritize review using repeated mistakes, due dates and explicit same-course exams; suggest free time within the user's chosen window and prevent duplicate pending review plans.
- Review email reschedules and cancellations against an explicitly selected existing event. Validate its version and ownership, apply the confirmed change atomically and retain the before/after receipt.
- Keep unfinished schedule input and quiz choices in account-scoped device drafts. Preserve unsynced grade edits with explicit recovery, download and discard; stale grade drafts never overwrite newer account records.
- Preserve the current real-course grade service and self-service password reset rather than replacing them with the earlier task snapshot. No production data migration or new credentials are required.

## 1.2.32 — 2026-11-13

- Classification: PATCH from verified production 1.2.31 (`2c361de`). Fix the existing default-save behavior and unnecessary review prompts; no new product module or major functionality is introduced. Preserve the release-policy governance already on main.

- Save clear syllabus rules without a confirmation screen for both new and existing courses. Fill missing details while preserving recorded grades, item IDs, existing settings and manual grade links; review actual conflicts instead of every re-import.
- Match category weights in whole-table quotes and stop requiring review solely for long-file excerpts or clear scanned/image readings. Readable source quotes remain text-checked; uncertain readings and unsupported special rules still open review.
- Explain existing-setting conflicts by category and field, and keep every saved rule editable. This fixes the intended default-save behavior; it does not add background extraction on refresh.

## Unreleased — Restore scope-based release numbering

- Restore the owner's MAJOR/MINOR/PATCH rules from `dae7ddc`, which remained on
  the old version-policy branch and never reached main. Important features must
  increment MINOR; fixes/small optimizations increment PATCH; major redesigns or
  architecture changes increment MAJOR. Mixed releases use the highest level.
- Add a required release decision record and deployment guidance, document the
  feature-as-PATCH drift through `1.2.31`, and clarify the limits of current
  automated version checks and incomplete historical archive entries.
- Enforce release decision records before automatic/manual deployment, rejecting
  feature-as-PATCH decisions, stale baselines, wrong increments and mismatched
  package/frontend versions. Add policy regression tests and a narrow governance
  skip so this correction can reach main without deploying AWS.
- Preserve published version numbers and current runtime `1.2.31`.

## 1.2.31 — 2026-11-12

- Keep calculable recorded grades visible when another category is incomplete. Label partial contributions and category-only averages, and show specific missing rules with direct edit actions instead of a generic all-empty summary.
- Exclude medical/absence and unrelated automatic grade links, including older recognized links at display time. Keep lookup rows compact with the destination domain.
- Save clear, source-verified syllabus weights automatically when setting up a course through Grades. Users can edit the rules afterward. Unclear or special rules and changes to an existing plan open for review.
- Leave unspecified counts or weighting methods open for the user to complete without guessing course totals.

## Unreleased — Image model migration

- Move image generation and editing to GPT Image 2.6 Sunburst by default. Existing configurations that still name GPT Image 2 or its April 2026 snapshot also use Sunburst, ahead of their February 10, 2027 shutdown.
- Meter Sunburst and the optional GPT Image 2.6 Flare model at their published token rates, with the existing weekly allowance and image reservation.

## 1.2.30 — 2026-11-10

- Reuse uploaded course materials to extract grading rules and grade lookup locations without uploading the syllabus again. Suggest relevant saved files, show source quotes and verified PDF pages, and require editable review and confirmation before saving.
- Preserve existing assessment scores when reviewing extracted rules. Reject confirmation if a selected source or the grade plan changed, and guard source revisions in local and AWS database writes. Use retained PDF originals when extracted text is unavailable.
- Keep homework links and final-grade directions separate when they appear in different sentences of the same course announcement.

## 1.2.29 — Archived courses and account history

- Archive courses from Study, keep their materials and full chat histories in Settings → Account and profile, and restore them to Study when needed.

## 1.2.28 — Course-focused homepage and practical start guide

- Present four reviewed strengths in the existing restrained style: AI grounded in
  uploaded materials, course-based organization, grade planning and creation in
  SB Docs/Sheets/Slides. Keep practice, schedule, mailbox and community support.
- Add a linked sample grade calculator with explicit fixed assumptions and a
  static fallback; show SB Docs editing and preview-before-apply AI assistance.
- Add concrete course upload, study mode/question and SB Docs getting-started
  instructions, a phone navigation note and Chinese/English translations.
- Retain the latest production application and grading features. Refresh version
  and asset keys; include an isolated loopback-only homepage preview command.
- Owner authorized production release on 2026-11-10. No database migration,
  account changes, real grade writes or private configuration changes.

## 1.2.27 — 2026-11-10

- Add category-specific grade lookup links and source citations to grade records, using saved course materials, syllabus text and original PDF URI annotations. Show source filenames, verified physical PDF pages and locating quotes; preserve directions without inventing a URL.
- Include grade lookup destinations in the syllabus review/confirmation flow, allow optional manual URLs, and refresh discovered destinations when materials change. Keep queries private to the selected account/course and never fetch extracted external destinations automatically.

## 1.2.26 — 2026-11-10

- Mount the grade planner directly in the application workspace, preserving grades and open review drafts when the shell redraws. Reuse account theme variables without an embedded page.

## 1.2.25 — 2026-11-10

- Add Grades to the student application, using existing courses and private account-backed grade records. Each assignment and quiz has an individual score, with category weights, graded average, earned course points and pending weight.
- Support reviewed syllabus grading breakdowns, manual rules and grade entry, screenshot extraction with editable destination matching, and linked assessment/target sliders. Extraction does not save records; confirmation is required.
- Carry the approved restrained interface through records, rules and screenshot review; follow account themes, dark mode, Chinese/English and mobile layouts. Keep sample data in the isolated local preview.
- Guard writes with account ownership, CSRF and revision checks; meter AI extraction through the existing allowance. Preserve production configuration and existing user data through the standard AWS release backup and verification process.


## 1.2.24 — Themed course and chat dialogs

- Use themed StudyBridge dialogs when creating courses or deleting courses and chats. Keep validation and request errors in the dialog.

## 1.2.23 — Keep schedule entries out of course materials

- Exclude timetable meetings and other schedule entries from the Study sidebar’s course materials list and count.

## 1.2.22 — Email password reset

- Open a bilingual password reset form from the sign-in page. Use the six-digit code delivered to the account email, confirm a new password, and return to sign in.
- Replace the previous password and invalidate existing sessions. Reset codes expire, are limited to five incorrect attempts, and are tied to the current account and password version. Code requests return the same response for registered and unregistered addresses.

## 1.2.21 — Faster and lower-cost timetable imports

- Reduce AI allowance use for timetable images and short course documents by starting with the lightweight model and retrying incomplete extraction with the complex model when needed.
- Show timetable previews as soon as extraction finishes when an available calendar needs term or campus/faculty confirmation. Save new calendar records only for the configured priority university scopes.
- Reuse the resolved campus in the timetable preview, show compatible faculty choices, and prefill a saved faculty when it matches the timetable scope.
- Add a Remove file action to schedule imports. Clear the selected file and its unconfirmed preview, or stop an in-progress extraction and select a replacement.

## 1.2.20 — Timetable import progress and Toronto calendar archives

- Publish the owner-authorized timetable/calendar updates (`7d81e1a`, `8d847a7`) on production baseline `74b9c27` (1.2.19), retaining page delivery performance, compact review and fixed clock times. Refresh package and entry asset versions; no database migration or model-quality change.

- Show the actual recognition, saved-calendar lookup, official-calendar search and duplicate-review stages with elapsed waiting time; record phase durations without logging uploaded content. Keep image detail/model quality and JSON API compatibility; stop recognition on disconnect.
- Add campus/faculty profile fields and prefer timetable campus evidence. Share verified regular undergraduate archives across course sets using campus/faculty scope, while rejecting mixed-campus reuse.
- Preload official St. George Arts & Science Winter 2027 and UTSC Fall 2026 / Winter 2027 dates. Preserve reading weeks, holidays and UTSC makeup days; explain the instructor-optional St. George April 12 makeup without automatically scheduling it.

- When calendar lookup fails, retain extracted drafts and offer year/term/campus/faculty archive matching before manual date entry. Retry reads saved calendars only, preserves edits and selections, and blocks conflicting campus codes. Log failure categories without exposing provider responses or timetable data.

## 1.2.19 — Faster page refresh and static delivery

- Combine each entry’s ordered scripts and full CSS cascade into two content-addressed bundles. Defer JavaScript until parsing finishes and request authentication configuration and identity concurrently. Keep Office loading on demand and stop preloading the large Chinese font before it is needed.
- Cache fingerprinted public assets for one year; revalidate legacy URLs with ETags. Keep entry HTML, authentication redirects and the push worker uncached. New file contents automatically produce new bundle URLs without relying on a manual version bump.
- Negotiate and reuse Brotli/gzip representations for static assets only; retain API/AI event-stream behavior. Local app entry measurement: 67 script/style requests → 2, approximately 1.28 MB uncompressed external assets → 354 KB Brotli bundles, including the former inline CSS (about 72% less transferred). These are payload measurements, not a production latency guarantee.
- Publish the owner-authorized performance update on 1.2.18, retaining compact timetable review, reminder layout, failed-login protection and all audit fixes. Enable HTTP/2 for the existing domain and IP Nginx hosts with a locked, validated backup-and-restore installer. Retain private data, configuration, AI quality and existing release rollback; no database migration.
- See [verification and release notes](docs/page-load-performance.md) for cache behavior, streaming protection and tests.

## 1.2.18 — Compact timetable review and aligned reminder settings

- Publish both owner-authorized layout improvements (`ac51ebf`, `19a7d5f`) on the latest `45aaadc` (1.2.17) baseline, preserving its login protection, security and dependency fixes. Refresh package/frontend/cache versions to 1.2.18 through the existing verified-backup AWS workflow.
- Show extracted classes, times, course/location and selection as compact rows. Keep every editor closed initially, including incomplete items; open only the requested item or the first required correction when confirming.
- Summarize shared term dates and generated event counts once, with holidays, official sources and manual term editing behind a disclosure. Mark missing details visibly, retain duplicate checks, and add select-all and collapse-all controls without losing edits or selections.
- Chrome/WebKit checks cover collapsed defaults, keyboard editing, selection, missing details, language changes, actual saves and failed-save retries, plus 320–1280 px light/dark layouts with simulated extraction.

- Place the system-reminder settings action inside the schedule content column, aligning its right edge with the calendar cards and sharing their responsive margins and vertical spacing. Use a compact desktop button and retain a 44 px touch target on phones.
- Verify Chrome/WebKit alignment and settings navigation across 320–1920 px, Chinese/English and light/dark appearances. Release validation passes all 615 merged regressions, 307-file source/assets/package checks and deployment-shell syntax; the production dependency audit reports no vulnerabilities.

## 1.2.17 — Whole-site audit and failed-login protection

- Add a separate sign-in failure budget: ten failures per normalized email/client-address pair in a 15-minute window, counting pending attempts. Successful login clears that pair; system failures do not count. Return a non-cacheable 429 with Retry-After and bilingual feedback while retaining form input, existing sessions and other users on the same network.
- Trust forwarded client addresses only from the loopback Nginx proxy, canonicalize IPv4/IPv6, bound memory and login payloads, and cover expiry, concurrent attempts, proxy spoofing, shared networks and transient service failures.
- Pin Nodemailer 10.1.4 to fix the three moderate recipient-parser advisories; retain simulated mail coverage and add recipient-boundary regressions.
- Stop unchanged AI allowance polling from writing the full local database or transacting in DynamoDB. Keep expired-hold reconciliation, weekly rollover, reservations, pricing and AI behavior unchanged.
- Move password work off the HTTP event loop with the same scrypt strength and existing hashes; bound work/queue sizes and preserve the account-security attempt limit under concurrency. Reject malformed login values and ignore malformed unrelated cookies safely.
- Mark API responses private/non-cacheable and add same-origin framing and MIME-sniffing protection. No production data or configuration migration.
- Validate 614 full-suite tests, 307-file source/assets/package checks, 84 Chrome/WebKit page/language/viewport combinations and 24 bilingual login limit/overload feedback checks, including retained inputs and successful sign-in. Official advisory lookup reports no advisories for 261 production dependency names; CI independently gates the production dependency audit.
- Publish the owner-authorized audit fixes and login protection together using the existing backup, unchanged-data/configuration verification and code rollback workflow. Update package/frontend versions to 1.2.17; keep AI models, reasoning, prompts, retrieval, context and independent review unchanged. See [the audit report](docs/full-site-audit-2026-11-06.md) and [login protection operations](docs/login-protection.md) for scope and limits.

## 1.2.16 — Smooth streamed answers without reducing AI quality

- Publish the owner-authorized rendering optimization on production baseline `887c6ba` (1.2.15), retaining all existing AI quality, allowance, billing and video restrictions.
- Reuse unchanged answer blocks and bounded in-memory formula output instead of rebuilding the whole reply on every streamed update. Preserve complete Markdown semantics, late reference links, math, code and table scrolling.
- Coalesce visual updates at 80 ms intervals; terminal events still flush the complete answer immediately and cancel queued paints. Keep all received text, input drafts, stop-generation and navigation behavior.
- Leave AI models, reasoning, prompts, retrieval, context, answer length and independent review unchanged. This reduces browser rendering overhead, not model thinking time.
- Local Chrome stress test (4× CPU slowdown, 16,162 characters / 180 formulas / 100 updates): total update work 11,781 → 824 ms, p95 215 → 11 ms, updates over 50 ms 81 → 0; final HTML identical. These are controlled local measurements, not production latency guarantees. See [performance verification](docs/render-performance.md).
- Validate 594 merged automated regressions, 302-file source/assets/package checks, deployment-shell syntax, and isolated Chrome/WebKit streaming, navigation, draft, stop and mobile-display checks. The production dependency audit remains a required CI deployment gate.

## 1.2.15 — Compact percentage-only AI allowance

- Publish the owner-approved allowance interface from `4b60516` on the latest 1.2.14 production baseline `6fbb226`, preserving the tutoring reliability and recovery updates.
- Move AI allowance into a collapsed-by-default row in the desktop sidebar and mobile main menu. Show remaining percentage and local reset time without dollar budgets; keep the Study composer and document workspace clear.
- Retain expansion across navigation, reset it on account changes, support keyboard toggling/Escape and keep the full allowance page in Settings.
- Give refresh a pressed state, spinning/loading feedback and brief completion checkmark even when the balance is unchanged. Keep its width and focus stable, honor reduced motion, share in-flight requests and offer retry after failure.
- Preserve internal metering, weekly limits, membership pricing and existing payment eligibility. Refresh package/frontend cache versions to 1.2.15 and use the existing verified private backup, unchanged-data/configuration checks and code rollback workflow.
- Release validation: all 592 merged regression tests, 302-file source/assets/package checks and deployment-shell syntax pass. The production dependency audit passes the high-severity gate with one pre-existing moderate Nodemailer advisory. Test-branch browser checks cover desktop/mobile, Chinese/English, unchanged workspace geometry, retained drafts, keyboard handling, Settings and refresh feedback.

## 1.2.14 — Reliable AI tutoring and practice review

- Publish all three owner-approved tutoring review rounds together on `fe7f8a3` (1.2.13), retaining weekly allowances, video restrictions, calendar updates and payment settings. Meter independent background reviews to the task owner, stop on allowance errors without accepting unverified answers, and refresh package/frontend cache versions to 1.2.14.
- Release validation: all 592 merged regressions, 31 focused allowance/tutoring regressions, 302-file source/assets/package checks and deployment-shell syntax pass. HTTP accounting verifies planning, solving and independent review all charge the correct account. Production dependency auditing remains a required deployment-workflow gate.
- Missing-input follow-up: stop conversational generation when required originals are unavailable or text refers to a missing figure. Keep independent readable background questions progressing when another original fails to load, with a specific recovery message and retry limited to blocked questions.
- Give every incomplete task an add-image/details entry carrying the original request and unfinished question numbers, preserving drafts and completed answers. Keep retry available for mixed failures; reject no-op retries when clearer input is required. Independently review unreadable-labelled prose too, and require helpful, approachable teaching without guessed conditions or answers.
- Missing-input validation: 582 full-suite regressions pass, plus 23 focused regressions after hardening thrown file-read failures; source/assets/package checks cover 295 JavaScript files. HTTP regressions cover both chat transports, missing originals, supplied transcriptions and restored visuals with simulated AI.
- Second review: preserve detected subparts and inspected PDF pages; distinguish reference filenames from solving targets; pass verified prerequisite results across batches and block dependent answers when prerequisites are unreadable. Keep retry actions on mixed unresolved/failed tasks and reject missing visuals at solve time. Retain earlier full derivations alongside later clarifications.
- Hide both proposed answer indices and author explanations during quiz review; store independently derived explanations in the resolved learning languages.
- Respect hint-only, interactive, specific-question and time-budget requests before routing whole-paper jobs. Preserve the complete-teaching shortcut and all files in a retained upload group.
- Keep every numbered section and numbering gap, distinguish subpart headings from function arguments, and preserve section givens. Explicitly inspect mixed text/PDF/image inventories; unreadable or uninspected attachments cannot be reported as a completed paper.
- Preserve relevant middle calculations for follow-up questions within a bounded history budget, including older numbered sections and scoped background-task context.
- Independently review background solutions before saving them and retry only rejected questions. Review generated quizzes without revealing the proposed answer index; reject ambiguous, unsupported or inconsistent questions before creating learning records.
- Second-review validation: all 574 full-suite regressions pass with the complete Node runtime path under UTC, plus the strengthened reference-filename HTTP regression. Source/assets/package checks cover 293 JavaScript files. AI transports are simulated.
- Use selected wrong answers and their explanations to target follow-up practice. Add regression coverage for scope routing, full inventories, missing visuals, failed reviews, persistence, history and misconception feedback. Additional model reviews add latency/usage and do not guarantee correctness.

## 1.2.13 — Weekly AI allowances and video production restriction

- Publish the owner-approved weekly allowance and video restriction together, retaining the 1.2.12 calendar archive and stable schedule clock times.
- Give standard accounts US$0.50 and effective Plus accounts US$2.00 per seven-day cycle. Show remaining allowance, pending usage and the local reset time in Study and Settings. Keep spending and reset time on upgrade; unused allowance does not roll over.
- Meter account AI requests through durable reservations and actual usage settlement, retain estimated usage for interrupted requests, and block exhausted accounts without an unmetered fallback.
- Retain the C$19.99 / 30-day membership price and existing payment activation settings. Show the upgrade action only when live checkout is open for that account.
- Permanently disable video production, remove its tool/provider paths, reject legacy enable flags, and show the Chinese/English restriction in Settings → Help & about. Apply the same rule to assistant and creative instructions.
- Refresh package/frontend/cache versions to 1.2.13 and use the existing verified private backup, unchanged-data/configuration checks and automatic code rollback workflow.
- Validate all 553 regression tests, 296-file source/assets/package checks, deployment shell syntax, Chrome/WebKit desktop/mobile bilingual screens, and schedule fixtures in UTC, Shanghai and Toronto. Production dependency auditing passes the high-severity gate with one existing moderate Nodemailer advisory.

## 1.2.12 — Academic calendar archive and stable schedule clock times

- Keep timetable imports, manual plans, deadlines and learning reviews at their entered dates and clock times across device time-zone changes. Recover older UTC entries through their saved original time zone, with a stable UTC fallback when that metadata is absent.
- Align calendar grouping, editing, duplicate detection, countdowns and automatic class completion with those clock times. Update existing device push subscriptions to the locally reported time zone when the app is used.

- Reuse verified university teaching calendars across timetable imports and server restarts. Include 2026–27 regular undergraduate fall and winter/spring calendars for Waterloo, UC Berkeley and HKUST, with official links, holidays and weekday substitutions where applicable.
- Check configured upcoming terms in the background and keep previously verified dates when an update cannot be confirmed. Retain live lookup and one shared manual calendar form for unmatched imports.
- Publish both owner-authorized schedule updates together through the existing AWS release workflow. Refresh package/frontend/cache versions to 1.2.12 and preserve user data, private configuration and existing notification subscriptions.
- Validate all 545 automated regressions, 289-file source/assets/package checks and deployment-shell syntax, including calendar archive reuse and cross-zone schedule/reminder behavior.

## 1.2.11 — Classmate system notifications

- Publish the owner-authorized classmate system notifications from `a931776`, retaining the existing `43640a7` (1.2.10) schedule push release, persistent private VAPID keys, accounts and user data. Refresh package/frontend/cache versions to 1.2.11; use the verified private backup and automatic code/environment recovery.
- Add explicit per-device opt-in for classmate new-message Web Push alongside independently selectable schedule reminders. Keep existing devices on schedule-only until the user opts in; retain browser permission, VAPID keys and account/session isolation.
- Check recent unread incoming messages in the background, coalesce each chat to its latest eligible message, skip read/outgoing/historical messages, and persist per-device deduplication and chat watermarks with existing conditional leases. Recheck membership/read state before sending; include only generic lock-screen text, never chat contents.
- Add a notification-settings entry to Classmates and authenticated notification links into the corresponding conversation, including existing-tab focus and cold opening. Deploy through the existing owner-authorized AWS release workflow.
- Validate 536 automated tests and 287-file source/assets/package checks. Isolated HTTP tests verify delivery with no page open, retry deduplication and read suppression. Chrome/WebKit checks cover independent notification selections, conversation links, bilingual settings and 320/390/1280 px layouts; push delivery is simulated pending production/device acceptance.

## 1.2.10 — Authorized schedule push production release

- Publish the owner-approved background schedule notifications from `d9d2859`. Preserve the existing main baseline and all account, course, schedule, payment and authored-file data; refresh package/frontend versions to 1.2.10.
- Generate persistent VAPID keys only in the server's private environment after the verified release backup. Reuse valid existing keys on future deployments, enable the sender, verify both key readiness and the running worker after restart, and restore the previous environment with code rollback on failure. Keep all key material out of GitHub and logs.
- Validate 527 automated regressions, 285-file source/assets/package checks and deployment-shell syntax, including persistent key reuse and environment/code recovery when the sender is not running. Preserve the concurrently released image-dialog palette fix from `9fbd685` and the reviewed at-time class/network-failure fixes from `38649d9`.
- Use the application's canonical/proxied HTTPS origin for notification-setting requests. Continue without installation or Home Screen prompts; physical-device lock-screen delivery remains subject to user permissions and system/network settings.

## Unreleased — Background schedule system notifications

- Fix at-time reminders for lectures/tutorials without end times while retaining explicit completion, catch-up and duplicate checks. Display generic push notifications without an account API dependency; validate account ownership on click, with a safe app-only fallback on logout, account changes or request failures. Add regression coverage for both fixes.
- Add opt-in per-device Web Push with reminder timing, test delivery, disable and refresh controls, and bilingual availability states. Include no installation or Home Screen prompts.
- Send from the server with durable local/DynamoDB subscriptions, conditional device leases, bounded retries and deduplication, current schedule/completion checks and session/account isolation. Keep lock screen content generic and open the item’s calendar date on click.
- Document private VAPID configuration and real-device acceptance; prepare on a task branch without AWS deployment. Production keys and delivery remain a deployment-time setup.
- Validate 513 automated tests and 284-file source/assets/package checks. Isolated Chrome/WebKit checks cover bilingual settings and 320/390/1280 px layouts; Chrome verifies service-worker registration, subscription/timing/test/disable flows with simulated transport. Both browsers verify notification links select the scheduled month. Real lock-screen delivery requires production configuration and physical-device acceptance.

## 2026-11-04 — Image preview palette consistency

- Use the shared theme surface, text, border and accent tokens in image preview dialogs and their keyboard focus rings. Remove the fixed blue colors so custom daytime palettes and independent dark mode apply consistently. Recheck phone and short-screen dialog frames, internal scrolling and visible close/actions across the existing palettes.

## 2026-11-02 — Stable application dialog layout

- Give learning, settings, schedule management, image previews and invitation confirmation dialogs one fixed 860 × 576 CSS-pixel frame, clamped to the available viewport. Keep headings and actions stationary and scroll overflowing content internally, including the settings navigation. Learning tabs retain the same frame for empty, short and long content, with centered empty states for topics, materials and practice history. Keep image previews contained without resizing the surrounding dialog.

## 2026-11-02 — Course learning loop

- Remove dark rectangular tab backplates by excluding self-themed learning controls from the global dark-control reset. Keep navigation and secondary actions flat across list, materials, source, practice, history and planning views; remove filled count badges and switch-thumb shadows, and use restrained neutral shadows for the dialog and optional suggestion. Refresh both affected stylesheet URLs together so the fixes reach existing previews.

- Follow the existing account palette and independent dark mode throughout the refined learning panel. Use shared charcoal surfaces and champagne accents at night; prevent the older global dark-control reset from overriding text navigation, primary actions, inputs and suggestion switches.

- Refine the complete learning panel to match StudyBridge's quieter workspace: compact brand/course heading and icon close control, understated text navigation, slim status indicators, a clear primary practice action, lighter source/history/calendar links, an optional add-topic disclosure, and a compact automatic-suggestion switch with private-record status. Apply the same typography and surfaces to materials, practice, feedback and history, retain account palettes/dark mode, and preserve disclosure, input and scroll state during redraws.

- Fix the course header overflowing its former 54 px height when learning actions wrap. Let it size to its contents, give narrow screens a separate full-width action row with touch-sized controls, and compact course countdown reminders so navigation, actions, reminders and chat no longer overlap.

- Add a permanent course learning entry with reviewed, editable topic drafts from selected materials; manual topics and verified source links; optional teaching prompts that preserve existing chat drafts; private three-question practice, saved mistakes and assisted/independent results; confirmed calendar review tasks and new-question retests that update the next suggested review.
- Keep student choice at every step. Offer nonmodal automatic suggestions after relevant study activity or when a topic is due, without stealing focus or making automatic AI calls. Support dismissal, a one-day snooze and account-saved per-course disabling while preserving the manual entry. Keep learning records private and Community sharing separate.
- Persist course state and quizzes in local/DynamoDB storage with conditional updates, hidden pre-submission answer keys, server grading, source-version guards and atomic linked-task completion. Preserve existing course/chat/calendar data; no migration is required. Document the initial single-choice quiz format and review rules in `docs/learning-loop.md`.
- Validate 491 automated tests and 271-file source/asset/version checks. Isolated Chrome/WebKit checks cover nonintrusive suggestions, persistent opt-out and manual entry, topic confirmation, quiz recovery/feedback, linked calendar retests, assisted practice, retained answers after failed submission, 320/390/1280 px layouts, English and dark mode. AI generation uses fixtures; real-course question quality remains a separate acceptance check.

## Unreleased — Restore the clear 2D course flow

- Restore the earlier materials-to-course-to-learning composition with restrained scroll-driven card movement and simple source connections. Keep the blended brand copy and aligned vector arrows; remove the experimental spatial volumes and knowledge-space narrative from the preview. Preserve the existing reduced-motion and short-viewport static flow.
- Prepared on the preview branch without deployment.
- Validate 20 focused regressions and the 269-file source/assets/package checks. Browser verification confirms the restored course card, four materials and three outcomes, with no experimental canvas/solid faces or horizontal overflow.

## Unreleased — Spatial course-flow preview

- Give the course story a shared perspective camera and actual CSS 3D solids, including front/back/top/bottom/side faces, a folder tab, material thickness and a restrained spatial shadow. Rotate the view with native scroll while materials approach from different depths and learning outputs rise from the course into separate volumes.
- Keep the monochrome palette, copy, intake-to-output sequence and reversible scrolling. Reduce depth, solid thickness and camera angles on phones; preserve a complete flat static flow for reduced motion and short viewports. Add no rendering dependency. Prepared on the preview branch without deployment.
- Validate 20 focused regressions and the 269-file source/assets/package checks. Browser review confirms visible solid faces and different object depths, all three phases and reverse scrolling, Chinese/English at 320 × 640, 689 px, 900 × 640 and 1440 px, and the 580 px static fallback without clipped content or horizontal overflow.

## Unreleased — Aligned landing-page arrows

- Replace the homepage's native language-select chevron with a symmetric vector chevron and its action/scroll arrow characters with consistently sized, rounded-stroke SVG icons. Center icons within their controls and preserve native select behavior, accessible link names and the system high-contrast fallback. Prepared on the preview branch without deployment.
- Validate 10 language/page-entry regressions and the 269-file source/assets/package checks. Browser checks confirm centered 20 px entry arrows, a symmetric dropdown chevron, keyboard language selection, unchanged link labels and Chinese/English layouts at 320 and 689 px without horizontal overflow.

## Unreleased — Learning rhythm and grounded understanding

- Blend the original connection-and-rhythm brand voice with course-grounded AI guidance. Restore the broader hero and feature headings, give the course animation a connection-to-understanding narrative, and carry curiosity and insight through the learning and closing sections.
- Keep uploaded-material guidance explicit in the opening description, practical examples and course citations; retain the course intake/output animation and useful feature, permission and FAQ details. Update matching English copy and description metadata. Prepared on the preview branch without a new deployment.
- Validate 20 focused regressions and the 269-file source/assets/package checks. Browser review confirms fully translated headings, body copy and metadata, responsive Chinese/English layouts at 320 × 640, 689 px, 900 × 640 and 1440 px, and no clipped headings or cards, horizontal overflow or pinned-scene clipping.

## Unreleased — Materials into one course, learning from that course

- Replace the generic interface assembly with a course-centered scroll story: Lecture Slides, Syllabus, Problem Set and Lecture Notes converge into one Calculus course, populate its stored file list, then give rise to guided learning, a review outline and assignment reasoning connected back to the course.
- Use responsive normalized paths, staggered file intake and output emergence, reversible native scrolling, monochrome cards and the existing static/reduced-motion fallback. Update bilingual scene copy and choreography regressions. Prepared on the task branch without AWS deployment.
- Validate 20 focused regressions and the 269-file source/assets/package checks. Browser checks cover file intake, the populated course and emerging outputs in Chinese/English, including 320 × 640, 390 px phones, 900 × 640 compact desktop, 1440 px desktop and the 580 px static fallback, with no card clipping or horizontal overflow.

## Unreleased — Course-grounded AI guidance

- Lead the Chinese/English homepage with AI-guided learning, review and assignment help grounded in uploaded course materials. Strengthen the course-first story, learning feature, description metadata and materials FAQ; show a course-source marker in the illustrative answer.
- Keep the distinction accurate: course materials are the primary basis, while the backend retains external lookup support with source differentiation. No AI routing, access rules or production deployment changes.
- Validate 20 focused regressions and 269-file source/assets/package checks. Browser checks confirm complete bilingual headings/metadata, the course-source marker and no clipping or horizontal overflow in 320 px phone, 900 × 640 compact desktop and 1440 px desktop scene layouts.

## Unreleased — Homepage editorial pass

- Rewrite the Chinese/English introduction around course understanding, problem solving, revision, planning and expression. Remove registration/invitation/login explanations, membership categories, refresh/retry selling points and repetitive filler; replace setup-oriented steps and FAQs with useful learning starting points and calendar-control information.
- Make sample interfaces concrete, simplify calls to action and update description metadata. Retain optional read-only mailbox access, calendar confirmation and the privacy-policy link beside the relevant feature. Preserve the monochrome layout and scroll presentation. Prepared on the task branch without AWS deployment.
- Validate 20 focused regression checks and 269-file source/assets/package checks. Browser verification confirms the removed setup/recovery text is absent, English translations and metadata are complete, the new FAQ expands, and both languages fit 320/390/768/900/1100/1440 px layouts including the compact 900 × 640 scene.

## 2026-11-01 — Scroll-driven product presentation

- Add a pinned monochrome product scene with rising/rotating icons, an exploded course/AI/schedule interface and a final assembled workspace. Tie translation, 3D rotation, depth, scale and opacity to native scroll progress, including reverse scrolling; link the hero's feature preview to the scene.
- Keep the application palette, typography and thin frames. Scale the choreography for phones and show a complete static composition for reduced motion, short viewports or unavailable JavaScript. Keep explanatory copy accessible and skip hidden/offscreen updates. Prepared on the task branch without AWS deployment.
- Validate 20 focused scene/motion/language/page-entry checks and 269-file source/assets/package checks. Browser verification covers both directions, all three phases, Chinese/English at 320/390/768/900/1100/1440 px, 640 px compact heights, the 580 px static fallback and card boundaries without horizontal page overflow.

## 2026-11-01 — Restrained homepage parallax

- Add subtle, scroll-linked depth to the study preview, its schedule note, feature demonstrations and closing bridge mark. Keep the existing monochrome palette, layout and stationary reading/action areas.
- Reduce movement on phones/tablets, honor reduced-motion preferences (including live changes), limit transform distances and pause hidden/offscreen updates without an animation loop. Keep all content visible without JavaScript. Prepared on the task branch without AWS deployment.
- Validate 15 focused motion/language/page-entry checks and 267-file source/assets/package checks. Browser checks verify opposing hero layers, layered document previews, clean console output and Chinese/English layouts at 320, 390, 768, 900, 1100 and 1440 px without horizontal overflow.

## 2026-11-01 — Homepage clarity and readability

- Explain course-based AI learning in the first screen, clarify invitation-free Google/email registration and add source-reference, full problem-set and saved-progress highlights in Chinese and English.
- Increase supporting text sizes, simplify the phone study preview, allow the header/actions to wrap and keep brand punctuation fixed during language switching. Translate homepage description metadata with the selected language. Prepared on a task branch without AWS deployment.
- Validate 10 focused language/page-entry regression checks and 265-file source/assets/package checks. Browser checks cover Chinese and English at 320, 390, 768, 900, 1100 and 1440 px without horizontal overflow, plus language switching, metadata and fixed brand punctuation.

## 1.2.9 — Alipay live integration preparation (2026-11-01)

- Completed the separately authorized private credential setup at production commit `7979a53`: create a dedicated limited live key (7 read / 2 write permissions), save it and the webhook signing secret in encrypted deployment configuration, and verify the AWS installer succeeds with checkout closed and draft prices unapproved. Alipay now shows Enabled in Stripe. Online status confirms live configuration is ready while purchase controls remain disabled; unsigned webhooks are rejected. No orders or real payments were created, and signed Stripe-origin delivery / real-payment acceptance remain untested. No credential values are recorded in source or chat.

- Owner authorized the initial closed-sales AWS deployment and live webhook destination on 2026-11-01. Deployment at `e8f2d78` succeeded and the separate Stripe destination was created. At that stage, credentials and signed-delivery/real-payment acceptance were outstanding. The optional private GitHub Actions credential installation path required separate specific owner consent and cannot open checkout; the later credential setup is recorded above.

- Add a separate Alipay-only 30-day/month and 120-day/semester payment integration, with isolated sandbox/live records and a pinned merchant account. Draft prices stay CAD 19.99 / 69.99; no owner approval of final pricing or public charging is implied.
- Keep all new checkout access closed by default. Support a separately configured owner-only verification stage; require explicit approved pricing and a current consent version before any Checkout can be created.
- Verify signed notifications, current provider payment/capture details, exclusive CAD price, automatic tax and successful refunds before committing expiring paid membership. Closing sales preserves purchased validity; invitations and manual Plus remain separate.
- Add bilingual Alipay preparation/consent UI, a private server configuration installer that always retains closed sales and draft prices, and local/DynamoDB/HTTP/UI/configuration checks. No live credentials or real payments are included.
- Initial external status on 2026-11-01 was Pending approval; the later Enabled/configuration verification is recorded above. Official sandbox, signed live delivery and owner-completed real payment verification remain outstanding; existing AI usage/feature limits have not been changed.


## 2026-10-31

- Release `1.2.8`: publish the owner-authorized payment preparation from `32f5625` and `b62ce7e` to AWS. Add Settings → Subscription & billing, card monthly test subscriptions and WeChat Pay/Alipay 30-day/120-day test passes with manual renewal, verified payment status and refund reconciliation. Refresh release/frontend cache versions. Billing stays disabled by default, live keys and live events remain rejected, existing membership/access stays unchanged, and no production Stripe credentials are installed by this release. AI routing source files retain the `c5e27ea` baseline. Use verified private backups, configuration/data checks and automatic code rollback. Previous production code: `c5e27ea` (`1.2.7`).
- Release checks: 467 regression tests, 259-file source/assets/package checks, deployment script syntax and the high-severity production dependency audit gate pass. Nine moderate advisories remain in existing dependencies. An isolated Chrome check verifies simulated wallet purchase/return, unpaid-order closure, verified test validity, existing card cancellation/portal actions and 320/390/1280 px Chinese/English light/dark layouts. Live-account credentials, live transactions and production automatic-tax integration are outside this disabled-billing release.

## 2026-10-30

- Prepare WeChat Pay/Alipay monthly (30-day) and semester (120-day) passes with manual renewal in test-only Stripe Checkout. Display configurable provisional CAD 19.99/69.99 prices, reuse or close unpaid orders, show verified test expiry and extend remaining validity. Persist each purchase under existing local/DynamoDB atomic billing leases; verify current sessions/items/amounts/owners/PaymentIntents/wallet charges, recover uncertain responses and reconcile successful partial/full refunds without duplicate time grants. Keep card monthly renewal, account access and real charging unchanged; leave the wallet switch disabled by default and do not deploy.
- Validate 475 automated regression tests and 260-file source/assets/package checks. Chrome and WebKit verify simulated wallet purchase/return, unpaid-order closure, paid validity, existing card renewal/portal actions, mobile back navigation and 320/390/1280 px Chinese/English light/dark layouts without page overflow. Additional checks cover event-cache eviction, lost Session IDs recovered through PaymentIntent notifications, failed-payment retry, expired leases, refund pagination and storage rollback. No owner Stripe credentials, wallet capability approval or official Stripe wallet test transaction was available; real charging remains disabled.
- Prepare subscription payments without enabling real charges: add Settings → Subscription & billing with a configurable CAD 19.99/month test plan, Stripe-hosted Checkout and invoice/payment-method portal, status refresh, period-end cancellation and renewal resumption. Default to disabled; accept only test keys/objects/events. Keep test billing separate from existing invitations, manual Plus classification and feature access. Persist customer ownership and per-account leases atomically in local/DynamoDB stores, validate prices/CSRF/origins/signatures, reuse open/idempotent Checkout attempts and reconcile current provider state for duplicate/out-of-order events. Include setup/privacy documentation; keep work on a task branch without AWS deployment.
- Validate 461 regression tests, final settings/billing checks and 258-file source/assets/package checks. Isolated Chrome and WebKit verify hosted-page redirects through simulated Stripe, return-to-settings, mobile back navigation, cancellation/resumption and failed-payment state, with 320/390/1280 px light/dark Chinese/English layouts and no page overflow. The high-severity production dependency audit passes; nine moderate advisories remain in other existing dependencies. No real Stripe account credentials or official test-card transaction were used; owner-account Stripe test verification remains required.
- Prioritize answer accuracy in cost-aware routing: require complete objective questions, retain Sol for traps, multiple-answer selection, quantifiers, conditional/symbolic/advanced work and vague chapter reviews, and upgrade answer-verification/correction requests to Sol. Apply a shared accuracy instruction to ordinary and background answers without changing Learning Style, evidence validation or the two-worker limit. Keep the change on the task branch; fixture checks are not a measured answer-quality guarantee, and real answer-key comparisons remain a release requirement.
- Validate 446 regression tests, 13 final routing checks and 250-file source/assets/package checks. HTTP fixtures verify the correction upgrade and shared accuracy instructions on outgoing requests. No model API key is configured in this local environment, so real-model answer-key comparison has not been run.
- Reduce Study AI cost through question-based routing: use Luna for basic review, definitions and short readable objective questions across study modes, while retaining Sol for demanding, multipart, dependent, visual or unclassified work. Separate simple and complex background question batches, preserve task routing on continuations and re-evaluate remaining retry questions without another classification API call. Keep existing learning instructions, citations, progress/cancellation/recovery and concurrency limits. Prepared on a task branch without AWS deployment; actual savings depend on question mix and real provider usage.
- Validate 444 automated tests, 11 final routing checks and 249-file source/assets/package checks. An isolated HTTP test verifies configured model names on real outgoing mock requests: six simple questions use Luna and two derivations use Sol in one eight-question task, while all answers remain ordered and complete. These fixtures verify routing and persistence, not real model answer quality or billed savings.

- Release `1.2.7`: publish owner-approved persistent problem-set solving and private course-index/storage optimizations from `fd09cc5`. Preserve existing learning preferences, citations, classmate notifications, accounts and courses; refresh frontend/package versions. Do not add PDF parsing concurrency or upload restrictions. Use verified private-file/database backups and compatibility-aware code rollback. Previous production code: `72739ac` (`1.2.6`).
- Release checks: all 438 automated tests, 249-file source/assets/package checks, deployment script syntax and the high-severity production dependency gate pass.

- Add persistent background problem-set solving: detect numbered questions/subparts, expand bilingual retrieval phrases once per paper, retrieve evidence per question, group independent work with at most two global AI batches, and show verified partial results with progress, cancellation, selective retries and restart recovery. Preserve Learning Style and mode instructions, retain source annotations, and reject stale course revisions and invalid/missing question-part citations. Mock-test generation, hints-only and narrowly scoped requests retain their existing behavior. Prepared on a task branch without AWS deployment.
- Prepare reusable private course indexes at upload and after edits, keep recent selected fragments within a 4 MB cache, load each source index once per answer batch, and send only needed original PDF pages. Store original attachments and derived task payloads outside resident local JSON with integrity-checked references and legacy compaction; reuse one original across batches. Extend daily/release backups and safe code rollback for the private files. Do not add PDF parsing concurrency limits or upload restrictions; existing upload size limits remain.
- Validate 436 full-regression tests, followed by 13 focused final checks including the new seven-source/five-question index-reuse and incomplete-scan checks; syntax/assets/package checks cover 249 JavaScript files. An isolated browser confirms progressive 2/20 through 20/20 answers, source locations, refresh recovery and retained composer drafts. These use a simulated AI provider; real model latency, answer quality, costs and production capacity still require measurement.

- Release `1.2.6`: publish owner-approved global classmate unread indicators and ten-second in-page message reminders from `3bb41ee` and `c493553`. Preserve the latest `1.2.5` retrieval/source citations and existing image/file messaging, update release/frontend cache versions, and retain existing accounts, courses, uploads, messages, schedules and configuration without migration. Use the verified private-backup and automatic code-rollback deployment. Previous production code: `d1506bd` (`1.2.5`).

- Add a bilingual in-page classmate message notification that closes automatically after 10 seconds or manually. Replace the reminder and restart the timer for later messages, suppress the current visible conversation and duplicate/outgoing/background events, and retain the unread dot after dismissal. Keep Study drafts/focus/streamed answers intact and clear reminders on sign-out/account changes. Live event metadata includes only message, conversation and sender identifiers. Prepared on a task branch without AWS deployment.
- Validate 416 automated tests and 235-file source/assets/version checks. Isolated Chrome/WebKit checks verify actual ten-second expiry, manual dismissal, retry deduplication, visible-chat suppression, returning from the phone menu, retained Study DOM/draft/focus, bilingual labels and 320/390/1280 px light/dark notification layouts.

- Add a persistent unread red dot beside **同学 / Classmates** across all student pages, plus a matching phone **Main menu** cue. Keep it visible until all incoming conversations are read, synchronize other-device reads, and avoid marking a hidden mounted chat read behind the phone menu. Preserve the existing per-conversation unread badges and all drafts/focus without rebuilding the Study page.
- Keep one account-bound live event connection across navigation and reconcile missed events with a private unread-only endpoint every 15 seconds while visible. Isolate accounts/admin mode/logout, discard superseded responses and retain the last known indicator during transient failures. Prepared on a task branch without AWS deployment.
- Validate 411 automated tests and 235-file source/assets/version checks on the latest 1.2.5 base. Isolated Chrome/WebKit checks cover cross-page messages, retained Study DOM/drafts/focus, multiple unread chats, other-device reads, hidden phone conversations, English accessible labels and 320/390/1280 px light/dark layouts without overflow or page errors.

- Release `1.2.5`: publish owner-approved bilingual course retrieval and inline uploaded-source citations from `d30ba9e`. Retain the latest mobile homepage fix, update package/frontend cache versions and preserve historical accounts, courses, uploads, chats and configuration without migration. Use the existing private verified-backup and automatic code rollback deployment. Previous production code: `f2bfe7d` (`1.2.4`).

- Add default inline course-source annotations beside source-backed claims and worked steps, with filename/title and verified PDF page or slide positions where available. Preserve PDF physical-page offsets through storage/retrieval, follow PowerPoint presentation/notes order, and give legacy sources explicit extracted-text line/character locators or short locating quotes. Disambiguate duplicate names, clear stale PDF locations when source text is replaced, and distinguish AI derivations from quoted source content. Prepared with bilingual retrieval on a task branch without AWS deployment.

- Improve large-course retrieval with bounded Chinese/English query expansion, synonyms and academic terminology, then rank source passages by original/expanded terms, exact phrases, term rarity and filenames. Preserve complete small collections, current-upload priority and course/conversation isolation; use only real source passages as evidence. Add an eight-second fallback and stream cancellation without a shared query cache. Prepared on a task branch without AWS deployment.

- Release `1.2.4`: publish the owner-approved Chinese / English interface, preserving the `1.2.3` community post editor and all existing data/configuration. Refresh release and frontend cache versions. Use the existing verified private backup, data/configuration checks and automatic code rollback deployment. Previous production code: `52c4d6e` (`1.2.3`).
- Follow-up live verification: allow English homepage headings/actions and the mobile language header to wrap naturally, and preserve spacing before the accented hero word. Verify both languages at 320, 390, 768 and 1440 px without horizontal overflow. The follow-up contains presentation assets only.
- Validate 389 automated tests and 227-file syntax/asset/version checks. Isolated Chrome checks cover homepage and authentication switching/persistence, all six destinations, retained profile/chat/document/file drafts, settings and 390 px layout, plus community post editing in English with unsaved content retained across language switches. No production test content is written.

- Add Simplified Chinese / English interface switching to the homepage, authentication, sidebar and Personalization settings. Translate navigation, settings, study controls, community, classmates, schedule, mailbox, creative tools and Office editor controls through a shared catalog. Use the browser’s supported language initially, retain the explicit choice locally, synchronize tabs, update accessible labels and locale-aware dates, and preserve active drafts while switching. Keep AI Learning Style and user-authored course, chat and document content independent from interface language. No database migration is required.
- Release `1.2.3`: add owner-only community post editing for the topic, content, publishing channels and anonymous setting. Keep the same post ID, original creation time, likes and replies; show edited time and retain failed drafts. Save channel/search index changes with the post in one conditional cloud transaction and reject stale edit revisions while preserving concurrent likes. Include legacy destinations when prefilling edits. Refresh frontend/package/cache versions. Previous production code: `5bad7cb` (`1.2.2`).
- Validate 384 automated tests and 223-file syntax/asset/version checks, including edit permissions, channel additions/removals, updated search, concurrent likes/edits, atomic failures, local save rollback/retry, stale-edit rejection, delayed feed responses and account-isolated drafts. Isolated browser checks cover all-to-major and all-to-school editing, retained replies/likes, edited labels and the 390 px form without horizontal overflow or page errors.

## 2026-10-29

- Release `1.2.2`: publish owner-approved Classmates fixes and private image/file sharing from `b768286` and `eaf811e`. Include removable previews, image enlargement, original downloads, attachment-only messages, retry deduplication and account/chat isolation; retain the latest Google verification disclosures from `3558c69`, existing accounts, sessions, mailbox configuration and all learning data. Refresh package/frontend cache versions. Use the existing private verified-backup, unchanged data/configuration and automatic code rollback workflow. Previous production code: `3558c69` (`1.2.1`).

- Add images and original files to Classmates chat: a compact attachment picker, screenshot paste/file drop, removable previews, image enlargement, downloadable filename/size cards and sending feedback. Allow attachment-only messages; limit each send to 6 files, 12 MB per file and 20 MB total. Keep unsent files separate by chat, preserve new text/files typed during delivery, and retain retryable drafts on failure. Keep the latest message in view when the attachment queue changes height.
- Store originals privately outside message records, validate actual bytes and image dimensions, and authorize both chat participants on every preview/download. Publish files/messages atomically in local storage and with conditional DynamoDB writes; retain committed files after lost database responses. Deduplicate network retries using account/chat-bound message identities, preserve original download bytes through restart, and include attachment summaries in the classmate list. Prepared on a task branch without AWS deployment.
- Validate 375 automated tests and 221-file source/assets/version checks. Isolated Chrome/WebKit checks cover multi-file selection, image-only sends, screenshot paste/drop, exact original downloads, image enlargement, chat-scoped drafts, failed/lost-response retries without duplicate messages, retained new files/text during delivery, refresh and 320/390/1280 px light/dark layouts without page errors or horizontal overflow. Fetch individual files independently to avoid rereading every attachment for each preview.

- Audit Classmates and fix delayed request/message responses forcing users back after navigation, duplicate submissions after redraws, and successful delivery clearing a newly typed message. Preserve the SB ID draft and request-list expansion across refreshes; isolate live updates and read acknowledgements by account.
- Make friend requests and acceptance atomic in local storage and DynamoDB, coordinating concurrent requests across server instances. Reuse the original request/chat IDs, prevent duplicate chats and conflicting accept/ignore decisions, retain pending requests on save failure, and immediately notify both users when requests change. Prepared on a task branch without AWS deployment.
- Validate 363 automated tests and 216-file source/assets/version checks. Isolated browser checks cover live requests/acceptance, two-account messaging and unread/read state, retained drafts during delivery and page changes, profile return, delayed navigation responses and 320/390/1280 px layouts without overflow or page errors. Use fixture accounts and temporary local storage only.

## 2026-10-28

- Prepare Google production-verification prerequisites: bilingual public privacy policy disclosing optional read-only Gmail/Outlook access, server-side AI classification (including messages classified as unrelated), processing providers, retention/backups and deletion controls; add homepage mailbox description/privacy/contact links and a Settings disclosure link. Document observed Google project gaps, scope justification, real-consent demonstration script and required independent assessment. Owner approved publication and operation under the policy, domain verification and switching Google to production once configuration is ready. Search Console domain ownership is verified using a separate TXT record; existing DNS and provider permissions are preserved. Google review and the independent assessment remain pending. Validate 344 automated tests, 213-file source/assets/version checks and browser policy/homepage-link checks on the current 1.2.1 base.

- Release `1.2.1`: deploy the owner-approved schedule fixes from `7b1389e`: retained ambiguous clocks and noon/midnight choices, automatic review positioning, responsive waiting/cancellation, and bounded date/time controls on desktop/mobile Safari. Refresh package/frontend cache versions, retain the latest mailbox layout and all existing accounts, schedules, courses, conversations, settings and private authorization configuration. Use the existing verified private-backup, data/configuration checks and automatic code rollback workflow. Previous production code: `00438d9` (`1.2.0`).

- Preserve ambiguous clocks such as “12点” in text/voice schedule drafts and offer noon / that-date midnight choices without guessing or changing the date. Focus and scroll to extracted results on desktop/mobile. Replace waiting-time full-page rendering with a spinner, elapsed status, cancellation and bounded requests that retain input on failure; route short descriptions to the configured simple model. Constrain review labels and native date/time/end-time controls within their cards, including mobile Safari. Prepared on a task branch without AWS deployment.
- Validate 344 automated tests and 213-file source/assets/version checks. Isolated Chrome and WebKit browser checks cover 320/390/430/1280 px layouts, review visibility, noon/midnight/manual time selection, persistence, steady waiting UI, cancellation and failed-request retry without overflow or page errors.


- Put **学习通知** before **邮件解读与回复** in Email Assistant and open notices by default. Make the full Gmail/Outlook status strip a keyboard-accessible shortcut to **设置 → 邮箱授权**, with hover/focus feedback. Preserve reply drafts, notice edits and provider authorization configuration; refresh only the mailbox asset cache keys and retain version `1.2.0`.
- Validate 339 automated tests and 212-file source/assets/version checks. Isolated browser checks cover desktop/390 px phone layouts, light/dark modes, bound/unbound mailbox states, click/Enter/Space shortcuts to the authorization settings, and retained reply text and notice edits. Prepare on a task branch for review.

- Activate real Gmail and Outlook configuration for `1.2.0` online testing. Enable Gmail API and its separate callback/read-only scope, and register an Outlook Web app supporting organizational and personal accounts with delegated `Mail.Read`, `User.Read` and `offline_access`. Keep provider secrets in encrypted GitHub Secrets and private server configuration; retain the existing mailbox encryption key. Validate the live callbacks, encrypted OAuth state, scopes, health and existing Google login, confirm both binding controls are available in Settings, and compare 23 existing learning-data fingerprints without changes. Individual inbox consent and real mail synchronization remain user-initiated tests. The initial Outlook application credential expires on `2027-04-26` and must be renewed before then.

- Prepare real mailbox activation through a manually dispatched, revision-guarded GitHub workflow and private server configurator. Reuse existing Google credentials, accept optional provider credentials only through encrypted secrets/SSH stdin, retain a stable mailbox encryption key, back up private configuration, validate read-only OAuth and existing login, and roll back failed activation. Keep provider-console setup and each user's inbox consent explicit; retain version `1.2.0` for this configuration work.
- Validate 339 automated tests, 212-file source/assets/version checks, and private-configurator syntax. Real provider activation remains separate from fixture tests and requires provider-console configuration plus the user's own inbox consent.

- Release `1.2.0`: make **邮件解读与回复** the default Email Assistant workspace with a visible received-mail/intent form and reply draft, replacing the collapsed footer. Put extracted mail and calendar confirmation under **学习通知** with its own refresh/sync controls. Reduce the header to read-only Gmail/Outlook binding state and linked addresses; all authorization management remains in Settings. Retain typed drafts, completed replies and notice edits across view switches, and open learning notices after a successful OAuth callback. Update package/frontend cache versions and continue the owner-authorized AWS online test release through the existing verified private-backup and rollback workflow. Previous production code: `959d682` (`1.1.123`).
- Validate 337 automated tests and 211-file source/assets/version checks. Browser checks cover default expanded reply panels, mock reply generation, retained mail/replies/review edits across views, passive connection status, Settings authorization management, phone layout and dark mode. Capture 20 production content fingerprints for post-release comparison; preserve accounts, course materials, chats, schedules, preferences and private configuration without a data migration.

- Release `1.1.123`: publish the owner-authorized sixth **邮箱助手** destination and **设置 → 邮箱授权**, including Gmail/Outlook inbox synchronization and confirm-before-calendar review, from `1cf567a`. Include the already-prepared course-specific Cheatsheet workspace. Refresh package/frontend cache versions. Use the existing verified private-backup, unchanged configuration/data checks and automatic code rollback workflow; retain accounts, sessions, course notes/materials, conversations, schedules and preferences. Do not activate local demo transports, accounts or simulated mail in production. Real mailbox binding remains unavailable until private provider/encryption configuration and applicable provider approval are complete. Previous production code: `d5f1eb1` (`1.1.122`).
- Release validation: 334 passing automated tests, 211-file source/assets/version checks and deployment-script syntax validation. Capture private content fingerprints for the existing account's four visible courses, 73 documents/schedule records, five course conversations, four course-chat messages, 14 general-chat messages, appearance and profile/learning preferences before deployment; compare the same read-only responses after deployment. Retain the production dependency audit and verified private-backup gates.

- Promote **邮箱助手** from Tools to the sixth main student destination on desktop/mobile; retain manual paste/reply drafting and legacy navigation. Add **设置 → 邮箱授权** for separate read-only Gmail and Outlook/Microsoft 365 consent, linked account status, relinking and unlinking. Return authorization feedback to the assistant.
- Add durable background Inbox synchronization, recent-seven-day backfill, Gmail history/Outlook delta pagination, encrypted credentials, refresh/backoff and cross-process leases. AI extracts learning notices into source-linked review cards; students select/edit items and complete missing dates/times before explicit, atomic, duplicate-safe calendar confirmation. Disconnect stops sync and removes extracted mailbox data while retaining confirmed schedules. Document private provider configuration and launch requirements. Prepared on a task branch without AWS deployment.
- Validate 334 automated tests and 211-file source/assets/version checks. Isolated browser checks cover both authorization flows, explicit consent, waiting for confirmation, incomplete-time correction, duplicate prevention, immediate unlink cleanup, all six navigation destinations, retained review edits, desktop and 320/390 px phone layouts, and dark mode. Real-provider registration, credentials and applicable Google production review remain required before live mailbox use.

- Consolidate Cheatsheet creation in **Tools → Cheatsheet PDF** and remove the Study Area mode/PDF shortcut. Add an account-remembered course selector; use the selected course’s uploaded materials and historical images, keep drafts/print settings/uploads/results separate per course, and require a valid owned course before generation. Existing revisions retain their original course. Prepared on a task branch without AWS deployment.
- Validate 323 passing regression tests and 203-file source/assets/version checks on the latest 1.1.122 mobile/compact-chat base. Browser checks verify legacy-mode fallback, required course selection, course-specific drafts/settings/uploads/history/revisions, selected-course evidence in generated AI requests, remembered selection and a 390 px layout using isolated fixture accounts.

- Release `1.1.122`: publish the owner-approved mobile main-menu/full-screen navigation, **轻量横排** Study input on desktop/mobile and denser phone reply layout from `220bea1`. Retain the 1.1.121 navigation icons and all existing accounts, sessions, memberships, courses, materials, conversations, schedules, authored files, palettes, dark mode and authentication settings. Refresh package/frontend/cache versions without a data migration. Use the existing verified private backup, unchanged configuration/data checks and automatic code rollback. Previous production code: `7697805` (`1.1.121`).
- Release validation: 319 passing automated tests, 203-file source/assets/version checks and deployment-script syntax validation. Retain the production dependency audit and private verified-backup gates. Record four courses, 73 agenda entries, account classification and saved appearance for read-only post-deployment comparison; retain prior 32-theme-combination, mobile navigation, attachment, draft and reply-density browser checks.

- Improve phone Study reading density without shrinking the 14 px body font: use 1.65 line spacing, wider reply columns and smaller bubble/paragraph/list gaps; retain accessible speaker labels without their side column. Remove the non-actionable empty-deadline placeholder from phone reading space while retaining real upcoming schedules. Keep desktop typography, themes, formulas and scrollable tables unchanged; prepare on the existing task branch without deployment.
- Validate 26 related regression tests and 203-file source/assets/version checks. Compare identical Chinese prose, lists, four formulas and a table at 320/390/430/1280 px: at 390 px the reply height falls from 845 to 691 px, text width grows from 284 to 339 px and the empty-schedule chat viewport grows from 458 to 558 px. Desktop measurements remain identical. Verify light/dark layout, no page overflow, retained formula geometry and a visible real upcoming-deadline fixture using only isolated local data.

- Apply the approved **轻量横排** Study composer on desktop and mobile: quiet text shortcuts, a compact mode selector, an upward-opening More menu and a shared rounded field with attachment/send/stop icons. Retain all Study/general prompts, modes, Cheatsheet PDF and attachment workflows. Grow wrapped/restored input on both layouts and inherit all eight palettes and independent dark mode from existing account settings. Retain mobile menu navigation; prepare on a task branch without AWS deployment.
- Validate 319 passing automated tests and 203-file source/assets/version checks after retaining 1.1.121 navigation icons. Inspect 32 desktop/mobile theme combinations (eight palettes in light/dark), retained drafts, restored saved themes, 320 px menus in all seven modes, general chat, multiline input, file selection/sending through the in-app browser and simulated send/stop recovery. The new input/placeholder and send-icon contrast remains above 4.5:1 in every tested combination; replace inherited dark gradients and strengthen secondary text where needed.

- Fix the mobile Study composer clipping a wrapped placeholder or typed second line. Use a short mobile prompt and grow the input with its text up to 120 px, then scroll within the field; recalculate after draft restoration and screen resizing. Retain the desktop prompt and sizing.

- Add mobile-only main-menu navigation at widths up to 700 px: all five student destinations open as full-screen pages sliding in from the right, with an upper-left return and browser Back support. Keep the current page mounted when returning/reopening so forms, file selections and unsent chat text survive. Open Study directly to chat and move course selection/materials/preferences into a separate accessible panel. Preserve larger-screen and creator-console layouts, account themes and existing data. Prepared on a task branch without AWS deployment.
- Validate 316 passing automated tests and 201-file syntax/assets/version checks. Browser checks cover 320/390/430 px layouts, all five destinations, direct page links, browser Back/Forward, retained unsent chat and schedule text/disclosures/scroll position, and matching 1280 px desktop Study/Tools geometry against the unchanged application using isolated fixture accounts.

- Release `1.1.121`: publish the owner-authorized navigation icon flicker fix from `024e94d`. Render the same five main icons inline, preserving their appearance and all navigation behavior, and refresh package/frontend/cache versions. Retain the current agenda scroll fix, memberships, branding, settings, accounts and learning data. Use the existing private backup, unchanged configuration/data checks and automatic code rollback. Previous production code: `e315a95` (`1.1.120`).

- Prevent the five main navigation icons from flashing during route changes by drawing their existing SVG paths inline instead of recreating external sprite references whenever the sidebar renders. Keep the same shapes, dimensions, colors, selection highlights and destinations, retain the legacy sprite for already-open clients, and refresh the application asset cache key. Prepared on a task branch for review; no AWS deployment.
- Validate 310 passing regression tests and 199-file source/assets/version checks. With external sprite loading blocked, reproduce five missing legacy icons, then verify all five fixed icons across 30 day/night route switches and 624 sampled frames without blank geometry or page errors; confirm every SVG path exactly matches its existing symbol.

- Release `1.1.120`: publish the owner-approved agenda filter scroll fix with trailing space for short/empty results and restored schedule scroll position across redraws. Refresh frontend/cache versions; retain all accounts, schedules, course management and preferences. Previous production code: `33e3058` (`1.1.119`).

- Keep the full-agenda area at least one viewport tall with natural-height cards and trailing blank space for short/empty filters. Restore the schedule page's scroll position across redraws so switching from a long list to a single item does not push the filter controls down the screen.

- Release `1.1.119`: publish both owner-approved schedule features from `7cd4b00`: course-wide management across months and individual event editing for title, date, start/end time, location and notes. Keep the latest 1.1.118 membership, Google entry, admin controls and branding. Refresh release/cache versions and retain accounts, sessions, courses, materials, chats, schedules and preferences. Use the existing verified private backup, unchanged-data checks and automatic code rollback. Previous production code: `75919e2` (1.1.118).
- Release validation: 310 passing combined regression tests, 199-file source/assets/version checks and deployment-script syntax checks. Keep the production dependency audit and verified private backup gates; verify the two live controls and compare the existing 73-entry schedule count without saving changes.

- Release `1.1.118`: publish owner-approved PR #7 (`b21cc31`) with ordinary/Plus classification, direct Google first entry, optional signup and deferred invitation redemption, visible badges/counts and administrator classification controls. Retain the latest book-and-bridge branding, personalization, credentials, administrator roles, sessions, SB IDs and learning data. Refresh release/cache versions; use the existing verified private backup and unchanged-data checks. Previous production code: `95a2aa9` (1.1.117).

- Add per-user **设为 Plus / 设为普通用户** controls and classification counts in the developer console, retaining visible user badges in the sidebar and Settings. Authenticate administrators, bind changes to their session/actor and expected current tier, and atomically preserve credentials, roles, invitation history and learning data. Explicit stored classifications override historical invite evidence; keep adjustment metadata private and allow later redemption of a new valid code.
- Synchronize user labels through Settings reads and existing active-user heartbeats without rebuilding learning pages or losing drafts. Update visible admin classifications/counts during existing polling, guard against stale account/response updates, and retain creator access when changing an administrator's membership. Authorized for this production release; preserve existing accounts and learning data.
- Validate 303 passing combined regression tests and 194-file source/assets/version checks after retaining the latest 1.1.117 branding release, covering administrator-only changes, CSRF/actor/target checks, stale decisions, explicit historical-user downgrades, local/DynamoDB persistence and unchanged credentials/roles/sessions/data. Verify desktop and 390 px admin controls, upgrade/downgrade counters, retained admin input, synchronized user/Settings badges and retained learning drafts using isolated fixture accounts.

- Let both Google login and registration immediately enter the site, creating an ordinary account for a new verified Google email and retaining existing accounts. Recover concurrent first-login account creation without duplicates; preserve browser-bound OAuth and PKCE.
- Add **设置 → 账号与资料 → 账号类型 → 补填邀请码**. Authenticated ordinary users can redeem a valid one-use code to become Plus after entry. Bind redemption to the current session/account, atomically claim the code and upgrade the existing account, preserve credentials/roles/sessions/learning data, and avoid consuming additional codes on retries or already-Plus accounts. Show immediate membership updates and retryable errors without storing codes in browser storage. Extend the existing review branch; no AWS deployment.
- Validate 295 passing regression tests and 194-file source/assets/version checks; cover direct first Google login, concurrent account creation, deferred redemption, CSRF/account isolation, one-code and two-code races, idempotent retries, failed persistence and unchanged credentials/admin rights. Confirm the local Google-first → Settings → Plus flow, Chinese errors, immediate sidebar updates, retained SB ID after reload, and a 390 px form without overflow using isolated fixtures.

- Open email and Google registration with optional invitations: empty codes create standard users; valid one-use invitations create Plus users. Always validate supplied codes, including with legacy invitation-gate settings; retain delivered email verification, verified Google identities, one-use redemption and administrator roles.
- Add server-owned membership classification and show it in Settings, the sidebar and admin user management. Legacy users with saved invitation evidence automatically resolve to Plus without rewriting credentials, roles or learning data. Both tiers currently have the same features. Make invitation-free DynamoDB registration atomic to preserve email/account uniqueness. Prepared on a task branch; no AWS deployment.
- Validate 291 passing automated tests and 194-file source/assets/version checks, including ordinary/invited email and Google signup, delivered email-code enforcement, historical classification without record changes, one-use/invalid codes, client tier/role tampering, concurrent DynamoDB registration and retained Google/password identity. Inspect desktop registration, both membership badges, admin classification and 390 px Settings without overflow using isolated fixtures.

- Add **日程 → 按课程管理日程** with one-action bulk editing/deletion across all months. Review affected counts and examples, choose not-yet-started or all course entries, and restrict by Lecture, Tutorial, assignments/exams or personal plans. Add individual edit/delete actions with scope selection; preserve course materials and chats. Time edits retain occurrence dates and school-local daylight-saving conversion, with selective room/link/notes edits and single-entry title/date edits.
- Validate all selected edits before saving; process larger course selections in batches with atomic local/DynamoDB writes, user/schedule ownership checks, conditional conflict protection and retryable outstanding batches. Prepare on a task branch without deployment.
- Validation: 294 passing tests and 196-file source/assets/version checks. Browser verification covers 82-occurrence editing, retrying only the remaining two after a failed second batch, scope/type counts, cancellation, cross-month full-course deletion, retained material/other courses, persistent individual title/date editing and a 390 px dialog without horizontal overflow.

- Release `1.1.117`: publish the owner-approved monochrome book-and-bridge logo by default and the blue-purple/mint alternative in **设置 → 个性化 → 品牌 Logo** from `5a0f0a7`. Refresh release/cache versions and retain existing accounts, courses, chats, schedules, authored files, login configuration, palettes and dark-mode settings without migration. Use the existing verified private backup, unchanged-data checks and automatic code rollback workflow. Previous production code: `f351b25` (`1.1.116`).
- Release validation: 287 passing tests, 191-file syntax/assets/version checks and deployment-script syntax checks; require the production dependency-audit gate before installation. Record the existing online account's five courses, appearance and learning preferences for read-only post-deployment comparison.

- Keep both approved book-and-bridge identities: use the monochrome logo by default on the homepage, login, app sidebar and browser tab, and add an indigo/mint option under **设置 → 个性化 → 品牌 Logo** with visual previews and account-scoped saving. Retain existing palettes and dark-mode choices independently, reset the logo on logout, include it in preference exports and preserve both original design proofs alongside scalable SVG assets. Prepared on a task branch for review without deployment.
- Validate 287 passing tests and 191-file syntax/assets/version checks against the latest registration-verification release. Browser checks cover the homepage/login/app identity, immediate logo switching, refresh and new-login restoration, palette/dark-mode independence, failed-save retry, logout/account isolation and a 390 px layout without horizontal overflow.

- Release `1.1.116`: enable owner-approved SES registration email codes with branded HTML cards, prominent selectable six-digit codes, 15-minute expiry and plaintext fallback. Keep code values out of subjects. Validate 282 passing tests and 191-file source/assets/version checks. Store SMTP credentials in encrypted Actions Secrets and apply private server settings with backup/rollback; retain latest 1.1.115 account and schedule behavior.

- Prepare SES SMTP activation through an encrypted deployment secret and SSH input. Restrict the dedicated sender to `noreply@studybridge.ink` in Canada Central, validate TLS/authentication before activation, preserve unrelated private settings and restore configuration after failed startup. SES production access, mailbox delivery, SPF and DKIM verified; alternate verified senders rejected. Validate 278 passing tests and 188-file source/assets/version checks after merging current 1.1.114 account-security and schedule updates; website activation awaits release approval.

- Prepare delivered six-digit email verification for invited registration, with server-driven requirements, accessible code entry, 60-second resend countdown, retained form contents and code clearing when the mailbox changes. Forward registration invitations to Google, whose verified email remains accepted.
- Enforce mailbox/purpose binding, one-time use, 15-minute expiry and five-attempt limits; serialize concurrent code operations in the single application process. Disable page-code fallback in production, remove failed-delivery challenges and return safe retry feedback. Existing password logins and manual reset requests remain available. Add isolated service/HTTP coverage and activation documentation; mail provider setup, live inbox verification and AWS deployment remain pending.
- Validate the full automated suite and source/assets/version checks, plus isolated browser registration with simulated mail, incorrect-code feedback, successful account creation, form retention, email-change clearing and restored resend countdown after switching tabs. Use strongly consistent DynamoDB challenge reads to avoid stale attempts or consumed codes.
- Release `1.1.115`: clear and collapse manual schedule input immediately after saving, retain complete visible fields on validation/save failure and distinguish calendar refresh failure from save failure. Refresh frontend/cache versions; preserve accounts, schedules, security and appearance settings. Previous production code: `372b391` (`1.1.114`).

- Clear and collapse the manual schedule form immediately after a successful save, independently of calendar refresh. Capture all visible fields before validation/save so errors retain a complete retryable draft; distinguish a refresh failure from a save failure to avoid duplicate additions.

- Release `1.1.114`: collapse course-file import and clear uploaded file, extracted results and temporary semester settings after all confirmed batches save. Keep failures and partial saves retryable, preserve saved courses and unrelated quick-entry text. Refresh frontend/cache versions; previous production code: `b7271dc` (`1.1.113`).

- Collapse course-file import after all confirmed batches save successfully; clear the uploaded file, extracted preview/source, recognized-course preview and temporary semester settings, and show a success toast. Retain file, preview and settings after failed or partial saves for retry; preserve saved courses and unrelated quick-entry text.

- Release `1.1.113`: after confirming AI-organized text/voice schedules, collapse Add schedule and clear the input/transcription/audio state. Preserve input and preview on failed or partial saves, and leave file-import quick drafts intact. Refresh frontend/cache versions; retain all account and schedule data. Previous production code: `0344fe4` (`1.1.112`).

- After successfully confirming AI-organized typed or voice-transcribed schedules, collapse Add schedule and clear the input text, transcription status, audio retry file and source. Keep the success notice visible as a toast; retain drafts/text on failed or partial saves for retry.

- Release `1.1.112`: publish owner-approved Add schedule and Import from course files entry points above the full agenda. Refresh frontend/cache versions; preserve drafts during clock refreshes and retain all accounts, calendar data, security and appearance settings. Previous production code: `c453ed5` (`1.1.111`).

- Move Add schedule and Import from course files between the monthly calendar and the full agenda so long lists no longer bury either entry point. Keep form drafts/disclosure state intact during calendar/agenda clock refreshes.

- Release `1.1.111`: publish the owner-approved **黑白灰简约** appearance option from `118b744`. Add it alongside the seven existing palettes without changing defaults, saved appearance records or dark-mode choices. Retain all accounts, courses, calendars, chats, authored files and login configuration; use the existing verified private backup and unchanged-data checks. Refresh release/cache versions. Previous production code: `6e665ce` (1.1.110, including account security).
- Release validation: 266 passing tests and 182-file syntax/assets/version checks, including retained account security, an existing graphite/dark selection retained across restart, new-palette persistence, account isolation and unchanged preferences. Record the signed-in production account's appearance/mode and courses for read-only post-deployment comparison.

- Add **黑白灰简约** as an eighth optional Settings → 外观与显示 palette (`monochrome`), matching the homepage's white/light-gray/charcoal surfaces and thin frames. Retain all original palettes, current selections, account-scoped saving and independent dark mode; retain semantic calendar/status colors and authored Office content. Prepared on a task branch without deployment.
- Validate 256 passing tests and 181-file source/assets/version checks, including new-palette HTTP acceptance, persistence through restart, account isolation and dark/light restoration. Local browser checks cover eight choices, saved selection after reload, night-mode restoration, retained unsent drafts, a 390 px option list without overflow, other main destinations and neutral editor surrounds with unchanged white document paper.
- Release `1.1.110`: publish the owner-approved **账号安全** settings from `bf4a641`, enabling Google-first password setup and current-password-verified changes while retaining the same accounts, Google bindings, SB IDs and saved data. Refresh release/cache versions. Use the existing verified private pre-install backup, data/configuration checks and rollback workflow; previous production code: `fc0cc7d` (1.1.109).

- Add **账号安全** to Settings. Google-first users can set a website password after a recent Google sign-in; password users can change it by confirming their current password. Both methods retain the same account, SB ID, Google binding and saved data. Add explicit save/status/retry feedback, matching confirmation, 8–128-character limits, and clear password drafts on close/navigation.
- Protect password changes with session-bound CSRF, account checks, per-account attempt throttling, atomic expected-hash writes in local/DynamoDB storage, and credential-version session revocation. Rotate the current session after saving, retain Google login and creator-assisted recovery, and preserve legacy sessions until a password changes. Authorized for production release; existing credentials and sessions are retained until their owner changes a password.
- Validate 266 passing automated tests and 182-file syntax/assets/version checks. Cover Google-first setup, both sign-in methods returning the original account/course, wrong/mismatched passwords, expired Google proof, CSRF/account isolation, concurrent local/DynamoDB password writes, session rotation/revocation and manual recovery. Inspect desktop and 390 px Settings layouts and the re-verification state with isolated fixture accounts.

- Release `1.1.109`: match login and registration to the approved homepage with white/light-gray surfaces, charcoal buttons, thin frames, the shared bridge wordmark and a homepage link. Scope all new styling to authentication so saved learning-space themes remain unchanged. Retain existing field IDs, action handlers, invitation/email-code registration, password help, Google sign-in and authenticated redirects. Refresh release/cache versions; deploy with the existing verified private backup and data/configuration preservation checks. Previous production code: `5662fef` (1.1.108).
- Validate 256 passing tests and 181-file source/assets/version checks, plus isolated browser checks for incorrect-password feedback, successful login/logout, one-use invitation registration, post-registration profile routing, enabled Google controls and a 390 px registration layout without overflow. Confirm authentication styles disappear on entry to the learning space.

- Release `1.1.108`: publish the owner-approved neutral StudyBridge homepage, dedicated `/login` and authenticated `/app` entry, retaining legacy bookmarks and the already-deployed browser-bound/PKCE Google sign-in. Refresh package/frontend/cache versions. Use the existing verified private pre-install backup and rollback workflow; retain production accounts, session/configuration, courses, schedules, community, chats and authored files without migration. Previous production code: `1165f3c` (1.1.107 with Google sign-in).
- Combined release validation: 256 passing automated tests and 181-file syntax/assets/version checks, including retained password login, Google identity/account/course preservation, browser-cookie validation and homepage redirects. Keep the existing production dependency-audit gate and private verified-backup prerequisite.

- Restyle the introduction homepage in neutral white, light gray and charcoal, replacing every green and colored demo accent. Add a thin header divider, simplify the headline underline and straighten the framed previews with lighter shadows. Retain mobile layouts, content and entry/login routing. Verify 5 entry-route regression tests, 177-file syntax/asset checks, neutral-only color values, and desktop/390 px browser layouts without overflow. Prepared on the review branch without deployment.

- Add a responsive StudyBridge introduction homepage at `/`, with upper-right **进入 StudyBridge** and **开始使用** links into `/app`. Route guests to `/login` and valid sessions directly into the learning space; keep the homepage accessible to both. Retain existing account, registration, course, schedule, tools, appearance and data behavior. Preserve legacy root/index bookmarks and requested pages through login, return Google sign-in to the appropriate entry, show escaped OAuth errors and link login back to the homepage. Prepared on a task branch for review; no AWS deployment.
- Validate 253 passing automated tests and 177-file syntax/asset/version checks, including isolated HTTP checks for authenticated/guest/revoked sessions, legacy bookmarks and simulated Google callbacks. Verify desktop and 390 px mobile layouts, 320 px overflow bounds, homepage entry before/after login, logout, legacy schedule-page restoration, feature anchors and expandable FAQs in Chrome with an isolated temporary database.
- Correct the Google activation preflight for the existing server's development runtime: explicitly enable production mode with the private Google settings so host-prefixed OAuth cookies and login session cookies are Secure. Preserve and restore the previous runtime mode on failure, and report only non-secret validation labels when configuration checks fail.

- Prepare owner-authorized Google sign-in on the verified domain, with server-only encrypted credentials, the canonical callback, browser-bound signed state, PKCE, strict verified-email/Google-subject checks, and existing-account/course preservation. Preserve password login and invitation-gated registration. Add private configuration backups, atomic updates and startup rollback; Google Cloud setup, production activation and real account login require live verification.

- Connect `studybridge.ink` and `www.studybridge.ink` to the existing AWS site, with independent Nginx domain routing, canonical HTTPS redirects, a two-name Let's Encrypt certificate, existing automatic renewal, DNS propagation checks and configuration rollback. Verify successful issuance and simulated renewal, trusted TLS on both names, HTTP/www redirects preserving paths and queries, identical new/IP website responses, and continued access to the other hosted site. The domain setup workflow and repository checks passed; retain the application version, accounts and data.

- Release `1.1.107`: deploy the owner-authorized account-save, cloud-pagination, local-transaction and stale-page-load repairs from `a3ec3a5`, retaining all prior releases, current data formats, account/session configuration, seven daytime palettes, saved dark mode, navigation updates, courses, schedules, discussions, chats and authored Office content. Keep the password-reset/email fallback behavior unchanged as requested. Refresh package/frontend/cache versions; previous code release/rollback target: `caf5c5f` (`1.1.106`).
- Require a verified private server-side backup of the existing database, configuration and local authored files before installation. Pause application writes during backup, retain raw paginated DynamoDB items when cloud storage is configured, refuse incomplete snapshots, check unchanged local data/configuration and the expected served application before declaring success, and restore previous code on failure without restoring or deleting user data. Serialize production deployments so another release cannot cancel a backup in progress. Backups and credentials remain outside Git and workflow artifacts.
- Release validation: 248 passing automated tests, JavaScript/asset/version and deployment-script checks, and isolated browser regression across pages, saved themes/dark mode, retained drafts, existing Office projects, admin access and a 390 px Settings view. Deployment backup failure and startup-check failure tests preserve source user records and recover the previous code.

- Add pre-deployment checks for task branches/pull requests and a documented regression matrix covering all existing release workflows. Verify 240 passing tests, 172-file syntax/asset/version checks and isolated Chrome checks for late-response draft retention, all six pages, existing Docs/Sheets/Slides projects, seven daytime palettes, saved dark mode, admin access and a 390 px Settings view. Preserve seeded legacy records and course content. Password-reset/email fallback behavior remains unchanged at the owner's request. Prepared on `codex/data-navigation-integrity`; no AWS deployment or production-data changes.

- Apply the same request lifetime to every page: reject stale data/errors/completion after navigation or account changes, preserve newer loading state and inputs, and load the normalized destination of legacy saved routes. Retain the existing community/classmates lifecycle, chat identities and background streamed replies.

- Prepare an integrity repair from `1.1.106` (`caf5c5f`): preserve existing data formats and release features while preventing concurrent account saves from overwriting unrelated fields, retrying conditional DynamoDB account conflicts, and following every cloud directory scan page, including filtered empty pages.
- Extract the local store into a dedicated module with isolated transaction drafts and single-flight startup loading. Publish memory only after durable file replacement; failed creations, nested edits and deletions cannot leak into later saves. Retain large upload strings, unknown legacy fields, schedule deduplication and Office/conversation save protection; remove superseded per-operation rollback callbacks.

- Release `1.1.106`: publish the owner-authorized 暮色深灰 dark mode and outline navigation icons, retaining the existing seven daytime palettes and restoring the selected one when dark mode is disabled. Keep the `1.1.105` 日程/学习 naming update, refresh package/frontend/cache versions, and preserve production accounts, course materials, schedules, chats and authored Office content. Previous code release/rollback target: `d33bb89` (`1.1.105`).

- Add an account-saved 黑夜模式 in Settings with the reviewed 暮色深灰 charcoal/champagne appearance. Preserve all seven daytime palettes and restore the selected one when dark mode is disabled; retain legacy appearance records, serialized saves, retries, account isolation and authored Office content colors. Replace the five main navigation letters with outline icons and matching rounded selection highlights without moving the layout. Prepared on a task branch for testing; no AWS deployment.
- Validate the display update with 225 passing tests, syntax/asset/version checks and real browser checks across the five destinations, all seven daytime palettes, saved dark mode after reload, retained input drafts and a 390 px Settings view. Confirm Docs paper, Sheets cells and Slides backgrounds retain their content colors.

- Release `1.1.105`: rename the main navigation modules 时间表 to 日程 and 学习区 to 学习. Align the schedule heading, back links, import/accessibility text, settings shortcuts/help and deployment guide with the new names. Refresh package/frontend/cache versions. Previous code release: `9efdd9d` (`1.1.104`).

- Release `1.1.104`: publish the owner-tested three-entry calendar cells with increased desktop space and accurate overflow counts. Refresh frontend/cache versions; retain the deployed community upgrade and all saved schedules/accounts. Code rollback target: `bf6b9e6` (`1.1.103`).

- Show up to three schedule entries directly in each calendar date cell, increase desktop cell space to accommodate them, and count only entries beyond the third in the overflow indicator. Keep compact mobile dots/counts and full day details.

- Release `1.1.103`: deploy the owner-approved community upgrade: explicit multi-channel anonymous posts, concurrent/idempotent likes, paginated history/search, anonymous replies, deletion and private reply notifications. Refresh package/frontend/cache versions and retain `4c2bcf7` (`1.1.102`) as the previous code release. Preserve existing accounts and study/calendar data; cloud historical community indexing advances in bounded restart-safe pages.

- Add explicit multi-channel community publishing with one shared discussion and consistent anonymity; omit profile school/major metadata from public posts. Add anonymous replies, author/admin deletion of posts and replies, channel topic/body search, and private paginated reply notifications with read tracking and discussion links.
- Replace the 80-post cutoff with 40-post history pages. Bound cloud search to 100 feed references per request, replies to 50 and notifications to 30; avoid notification polling. Introduce canonical cloud post records, conditional/idempotent like updates, atomic reply/notification writes, deletion tombstones and a checkpointed incremental legacy index. Keep old posts/replies and legacy-client visibility compatible. Prepared on a task branch for review; not deployed to AWS.
- Validate with 219 passing tests and 169-file syntax/asset/version checks, including 32 concurrent simulated DynamoDB likes, legacy indexing/restart, history beyond 80 posts, anonymous notices and delete permissions. Local browser checks cover explicit all+major publishing with school exclusion, notification opening/read state, anonymous reply drafts/sends, and a 390 px layout without horizontal overflow.

- Release `1.1.102`: apply the approved vivid calendar palette: rose deadlines, sky-blue lectures, bright-green tutorials and yellow personal plans. Match legend dots, calendar chips and agenda badges with soft tinted backgrounds and readable dark text. Refresh frontend/cache versions; preserve schedule and account data. Code rollback target: `ce9e4d6` (`1.1.101`).

- Release `1.1.101`: publish the viewed-month navigation label and relocated return-to-today action. Refresh frontend/cache versions; preserve saved schedules and account data. Code rollback target: `ccad539` (`1.1.100`).

- Show the viewed month between the calendar navigation arrows and update it when changing months or years. Move the return-to-today action beside today's date below the header.

- Release `1.1.100`: publish Sunday-first calendar columns and matching date-grid alignment. Refresh frontend/cache versions; preserve all saved course/event dates and account data. Code rollback target: `3e8d44e` (`1.1.99`).

- Start the monthly calendar week on Sunday, followed by Monday through Saturday. Shift the date grid with the headings so saved meetings, adjacent-month dates, leap days and today/selection markers retain their correct dates.

## 2026-10-27

- Make mock-exam generation default to the format and structure of available previously uploaded questions in the current conversation or shared course materials. Preserve supported question types, sections, numbering/subparts, answer requirements, marks and difficulty while generating new content; honor current overrides and identify references or source gaps.

- Release `1.1.99`: publish amber highlighting and inline guidance for incomplete import fields, persistent validation messages and automatic focus/scroll before saving. Refresh frontend/cache versions; preserve accounts, course materials and calendar data. Code rollback target: `49113ee` (`1.1.98`).

- Highlight incomplete selected import drafts and exact missing/invalid fields with fixed amber status colors, inline guidance and accessible descriptions. Keep a persistent issue count beside confirmation; block saving before progress starts and expand/focus/scroll to the first problem. Clear highlighting as fields are corrected or items deselected, retain nonblocking source warnings and show server/save errors inside the preview.

- Release `1.1.98`: remove university-calendar availability as a prerequisite for weekly import duplicate review. Include bounded-date comparison, conservative unknown-range pattern matching and both upload-order regression coverage. Refresh frontend/cache versions; preserve existing account/schedule data. Code rollback target: `61be81b` (`1.1.97`).

- Fix weekly import duplicate review when university-calendar lookup fails: compare explicit source date ranges independently, or conservatively flag matching stored weekly patterns when boundaries are unknown. Default fully matching patterns to unchecked, retain new dates/weekdays and distinct sections/assessments, preserve manual selection and keep final batch duplicate checks. Comparison-only ranges do not create or replace a university calendar.

- Release `1.1.97`: publish preservation of explicit dates with missing clock times, visible/unchecked existing timetable and syllabus entries, and theme-independent developer health lights. Refresh frontend/cache versions; preserve existing accounts, course materials, saved schedules and chat data without migration. Code rollback target: `2b4b06c` (`1.1.96`).

- Keep developer system-health indicator colors independent of appearance themes: normal stays green, warning stays orange and failure stays red, including under gray-toned themes. Scope the semantic colors to status lights without changing theme accents or status detection.

- Retain duplicate timetable/syllabus entries in import review, mark calendar/batch duplicates and default fully existing entries to unchecked in either upload order. Keep manual checkbox choices, show counts for partly overlapping weekly templates and recheck edited dates/course/calendar settings. Preserve source details, quiz/assignment separation and final server duplicate protection.

- Preserve explicitly extracted dates when a deadline has no clock time. Split draft date/time inputs, show the known date with a missing-time hint, and recover a unique explicit due date from item evidence/notes without using a late-acceptance cutoff or guessing a year/time. Keep source details, incomplete-item validation, timezone conversion and duplicate checks; update file and natural-language extraction contracts.

- Release `1.1.96`: publish the additional 16 px indentation for course conversations and their selected backgrounds. Refresh frontend/cache versions so existing browsers receive the new spacing. No account or data migration; code rollback target: `cdb3b70` (`1.1.95`).

- Increase the indentation of conversations within each course by 16 px so chat titles and selection highlights clearly sit beneath their parent course without adding card borders or vertical spacing.

- Release `1.1.95`: publish individual course conversation deletion with private-attachment cleanup and late-reply protection, together with the compact flat course directory. Refresh frontend/cache versions; preserve existing courses, shared materials, schedules, accounts and undeleted chat history. Code rollback target: `bc275be` (`1.1.94`).

- Simplify the course sidebar into a compact, flat directory: remove nested rounded course cards, tighten row spacing and indentation, omit repetitive default Current term subtitles, and retain custom term labels, selected chat highlighting and visible action buttons.

- Add deletion for individual course conversations, including the legacy default: confirm before removing messages and private attachments, preserve shared documents/schedules and other chats, switch away from deleted selections and discard their drafts. Persist deletion markers so late AI replies and renames cannot revive removed chats.

- Release `1.1.94`: publish all pending fixes together: continuous reply loading/stop button, academic-only learning preferences, hidden internal planner chat, multi-select agenda type filters and removal of repetitive course-folder help. Refresh frontend/cache versions; preserve production accounts, schedules and chat data without a data migration. Code rollback target: `1a18a2c` (`1.1.93`).

- Remove the repeated conversation-independence/material-sharing hint from each expanded course folder to keep the course list compact.

- Add multi-select type filters below the agenda status tabs: Lecture, Tutorial, assignments/deadlines, Quiz, exams and personal plans. Combine types across pending/all/completed lists, keep chronological ordering, update counts and overdue notices, and clear with All types. Classify legacy quiz/exam titles for display without rewriting stored records; retain the full month calendar and completion rules.

- Hide the internal Schedule & Deadlines folder from the study chat/course list and skip it when restoring a selected chat. Preserve its course record, historical chats and documents, calendar reads, personal-event saves and duplicate checks; this is a presentation change without a data migration.

- Scope saved academic response preferences to actual learning intent, including academic questions in general chat. Let the reply model infer scope from the current question and relevant follow-ups, with explicit everyday/product-question and mixed-topic rules. Ordinary questions follow the user's language without forced bilingual duplication, while useful API/HTTPS/BYOK terms remain intact. Preserve explicit language requests, academic checkbox combinations and saved preferences; clarify scope in the sidebar and settings.

- Show a continuously rotating loading ring with a clear 停止 action on the Study Area send button while a reply is pending. Keep stop-generation behavior and accessible action labels, respect reduced-motion settings, and preserve the spinner node across streamed updates so the animation does not repeatedly restart.

- Release `1.1.93`: organize courses as expandable folders containing independently titled conversations. Add new chats, first-question titles and manual renaming; isolate each chat's history, retained uploads, drafts, learning mode and streaming reply while sharing course documents. Keep all historical messages in a compatible default conversation without rewriting data. Include automatic timetable/syllabus course creation, reuse existing names/codes, and file confirmed calendar items under their matching courses. Preserve batch saving, duplicate checks, original course information and account data; code rollback target is `c2bbee1` (`1.1.92`).

- Release `1.1.92`: batch confirmed calendar imports in groups of 80, with real processed/saved/duplicate progress and one final calendar refresh. Check duplicates on the server against all saved meetings (including completed records), preserve complete notes/evidence/time zones/end times/recurrence sources, and make retries safe after interrupted responses. Save each local batch in one file replacement with rollback on failure; use guarded atomic transactions in DynamoDB. Read calendar entries through one authenticated endpoint instead of downloading every course document separately.

- Assign default eight-character alphanumeric SB IDs on the server for email and Google registrations. Accept 1–8 letters/digits with case-sensitive uniqueness, profile saving and classmate lookup; allow existing single-character IDs such as `1`, preserve omitted profile IDs, and align Profile/Settings input rules.

- Configure trusted HTTPS for the existing AWS public IP with an isolated Certbot IP certificate, HTTP challenge/redirect, Nginx forwarding to the existing StudyBridge process, 70 MiB proxy requests and unbuffered AI streaming. Check renewal every six hours and reload Nginx after successful renewal; preserve the other hosted site's certificate and all StudyBridge accounts/data.

- Prepare the authorized `1.1.91` AWS release of the 待完成 agenda: retain past/overdue personal plans and assignments until manual completion, preserve automatic class completion and chronological order, and distinguish the separate 下一项安排 highlight. Refresh package/frontend/cache versions; keep `1325a14` (`1.1.90`) as the rollback target and preserve production accounts, data and credentials.

- Rename the agenda's upcoming tab to 待完成 and retain every unfinished assignment and personal plan, including past/overdue items, in chronological order. Preserve automatic Lecture/Tutorial completion and manual task completion; label the separate future-event highlight 下一项安排 to distinguish it from the pending list.

- Prepare the authorized `1.1.90` AWS release of the monthly calendar and unified agenda, automatic Lecture/Tutorial completion with manual assignment completion, syllabus assessment extraction and duplicate checks, compact mobile import review with complete notes, and everyday-language/voice entry. Refresh package/frontend/cache versions and retain `cb0a035` (`1.1.89`) as the code rollback target. Preserve production credentials, accounts and stored materials; exclude databases and temporary previews. Direct microphone recording needs HTTPS/browser permission; voice-file upload and phone-keyboard dictation remain available on HTTP.

## 2026-10-26

- Add everyday-language and voice entry to Schedule. Parse multiple personal plans/classes/deadlines into editable compact drafts with explicit timezone/current-day/selected-day context, end times and duplicate checks; save only after confirmation. Record bounded audio with microphone cleanup/cancellation or import a voice file, transcribe through the server, and retain editable text on errors. Keep manual entry and file imports, with accessible recording states, retry, mobile layout and an HTTPS/keyboard-dictation fallback.

- Compact pending Schedule imports into selectable, expandable cards. Keep title/type/time, course/location and a two-line notes preview visible; preserve complete notes, tutorial topics, evidence, warnings and editable fields inside each card. Open incomplete items for correction, retain disclosure/draft state during navigation, and keep a selected-count confirmation bar within reach on mobile without pagination or a nested scrolling list.

- Prioritize syllabus quizzes, tests/exams and assignment deadlines as separate manually completed tasks. Match repeated timetable Lecture/Tutorial occurrences by normalized course, meeting type, actual instant and compatible section identifiers rather than title, including school time zones and UofT term suffixes. Skip duplicates during extraction review and recheck fresh saved items at confirmation; preserve distinct courses/sections and same-time assessments, count only new occurrences in previews, and avoid creating an empty planner for duplicate-only imports.

- Automatically treat elapsed Lecture/Tutorial meetings as completed at their valid end time (or recorded start time when no end is available), with no manual completion button or database rewrites. Share the rule across calendar/day/agenda views and server AI context; keep overdue assignments unfinished and visible until explicitly completed. Preserve prior manual completion records and refresh class status while the calendar stays open.

- Label unfinished Schedule actions 完成; reserve 已完成 for the status and completed view after the student clicks the action.

- Redesign Schedule as a monthly calendar with today/month navigation, selectable day details and a separate chronological agenda spanning all months. Show the next event and ongoing classes, distinguish Lecture/Tutorial/deadlines/personal plans, retain completed and overdue entries, and add day-prefilled personal arrangements with optional end times. Preserve existing imports, upload selections and manual drafts during calendar navigation; retain imported duration/time-zone/recurrence data when marking entries complete.

- Prepare the user-authorized `1.1.89` AWS release containing all five locally reviewed updates: school suggestions, 50 MiB course materials, community replies, profile-photo compression and weekly timetable/calendar defaults. Bump package/frontend/cache versions and retain `3348e36` (`1.1.88`) as the code rollback target; exclude databases, credentials, browser fixtures and temporary verification files.

- Treat timetable LEC/TUT grids as weekly patterns, preserving original image/PDF layout. Look up teaching dates and no-class periods from the Profile school's official calendar with source/year/scope checks, then expand only upcoming teaching-day occurrences through the last class day with DST-aware school-local times. Show one shared semester/source summary and grouped meeting rules; preserve one-off deadlines and ask only for genuinely missing weekday/time or unverified semester information. No reminders are created before confirmation.

- Accept profile source photos up to 25 MiB and resize/compress avatars and covers locally before upload instead of rejecting photos over 2 MiB. Bound encoded images for profile storage, preserve saved images when no replacement is selected, show save progress and actionable decode errors, and reject oversized API image values instead of silently truncating them.

- Add persistent per-post community discussions: authenticated replies with account names and timestamps, isolated post threads, older-reply pagination, refresh, retained drafts and retryable errors. Store replies separately in local JSON/DynamoDB so concurrent responses do not overwrite the original post or likes; exclude account IDs from public reply responses.

- Raise authenticated course-material uploads to 50 MiB per file, with a shared browser/server limit and a route-specific JSON limit that includes base64 overhead. Read multi-file uploads sequentially, show progress and retain successful files after a partial failure. Preserve smaller limits on chat, Schedule and Office-editor imports, private PDF storage and bounded AI visual context; document reverse-proxy requirements and large scanned-PDF limitations.

- Restore school-name suggestions in Profile and Settings, including dynamically created forms. Match full names, abbreviations and Chinese aliases; selecting a suggestion fills the full school name. Preserve manual entries and explicit profile saving, and support arrow keys, Enter, Escape and IME composition without submitting the form.

- Prepare the authorized `1.1.88` AWS release: compact course materials/preferences (`b6ad697`), rename 自定义要求 (`5b21033`), and add Enter-to-send with Shift+Enter/IME safeguards (`9c1d643`). Preserve production data and credentials; record `b8e34fe` (1.1.87) as the rollback target. Recheck source/assets, full tests, actual browser save/upload/keyboard behavior and the high-severity production audit gate before deployment; one existing moderate Nodemailer advisory remains outside this UI-only release.

- Study Area and General Chat now send with Enter and retain Shift+Enter for a newline. Ignore IME composition/legacy key code 229, held-key repeats, modified Enter, empty submissions and active replies; reuse the existing send action and error handling.

- Renamed the Study Area learning-preference instruction label from 补充要求 to 自定义要求, without changing its saved value or behavior.

- Updated to `1.1.88`: compacted Study Area course materials and learning preferences. Aligned note/title/file controls with accessible save/upload icons, reduced textarea heights, styled the native file picker, and bounded long material lists. Replaced repeated bilingual preference explanations with concise checkbox labels, a labeled optional instruction field and a compact save/retry action. Preserved account-level autosave and Settings synchronization.
- All 141 tests and 141-file source/asset checks passed. Real isolated-account browser checks verified note save, file upload, preference save/reload, 1440/1100/390/320px layouts and overflow; the complete Settings browser regression also passed. Prepared on `codex/study-sidebar-layout` for local review; not deployed to AWS.

- Prepare the user-authorized `1.1.87` AWS release of the complete settings center and six optional muted themes (`49c47c1`), retaining the original blue/green default and the already released invitation clipboard fix (`e331ddd`). Refresh package/frontend/cache versions and preserve `e331ddd` as the rollback target. Production data and credentials are excluded; deployment and live verification follow the main push.
- Merged release validation passed all 141 tests, 141-file source/asset checks, settings browser checks and the configured high-severity production dependency audit gate. The audit reports one existing moderate Nodemailer advisory; no dependency changes are included in this interface release.

- Expand Settings into a category-based center with account/profile, learning/AI, appearance, courses/reminders, privacy/data, and help/about panels. Keep a left sidebar on desktop and category-list/detail/back navigation on mobile, with logout inside Settings.
- Connect real profile edits, shared autosaved Learning Style controls, the existing password-reset request, course/timetable/profile navigation, preference-only JSON export and usage help. Preserve avatar/cover images on text saves, form drafts across category changes, and current chat/editor state; clearly identify unavailable push notifications without dummy switches. Prepare `1.1.86` on the existing review branch.
- All 135 automated tests and 139-file source/asset checks passed. Browser checks covered category navigation, real profile save/rejection/retry, shared learning preferences, JSON downloads, timetable links, all seven themes, saved settings after login, pending preference saves immediately before logout, draft/attachment retention, live replies, authored Office colors, and 1600/1100/390/320px layouts without browser errors or horizontal overflow. Not deployed to AWS.

- Add Settings beside StudyBridge in the former logout position and move logout into its accessible dialog. Keep the current blue/green appearance as the default; offer six white-based muted themes: 烟紫灰, 石墨灰, 雾蓝灰, 灰玫瑰, 青瓷灰 and 冷银灰.
- Apply colors without rebuilding the current page, preserving drafts, attachments and active replies. Save appearance per account in a separate local/DynamoDB record with serialized writes, save/retry feedback and account-scoped browser caching. Restore original colors on default selection and logout; leave authored Office content colors intact.
- All 134 automated tests and 137-file source/asset checks passed. Local Chrome verification covered all seven themes, the six student pages, original-color restoration, saved account settings after refresh/login, save failure/retry, retained drafts/attachments, changes during a streamed reply, authored Docs text-color preservation, and 1600/1100/390/320px layouts without horizontal overflow or browser errors. Prepared `1.1.85` on `feat/personal-appearance-settings` for review; not deployed to AWS.

- Prepare the user-authorized `1.1.86` AWS release of clipboard compatibility (`9308e89`) from stable `1.1.84`. Keep the unrelated, unfinished `1.1.85` appearance work outside this release. Bump package/entry versions and preserve `27f1535` as the rollback target; production databases and credentials are excluded.

- Fixed invitation copy buttons on HTTP sites and browsers without an available Clipboard API. Fall back to a temporary selected text field when modern clipboard access is unavailable or denied, check actual copy acceptance, restore focus/selection, and show an honest success/failure message. Reuse the helper for the existing reply-copy command.
- Invitation copy feedback no longer rerenders the admin page, preserving invitation drafts and scroll position. Verified actual clipboard contents and pasting of a newly generated disposable invitation on a non-loopback HTTP origin. Private invitation data remains outside source control.
- All 132 tests and 137-file source/asset checks passed. Verified separate buttons for two invitations, matching clipboard/pasted text, retained drafts, temporary-field cleanup, and desktop/mobile layouts. Initially prepared on an isolated fix branch without unrelated appearance changes; authorized for release above.

## 2026-10-20

- Prepare the user-authorized `1.1.84` AWS release of complete uploaded problem-set coverage and retained native PDF inputs (`eeb84ef`). All 126 tests, 135-file source/asset checks and the zero-vulnerability production audit passed. Preserve `74fcb6a` (`1.1.83`) as the rollback target. Deployment and live verification follow the main push; legacy attachments require re-upload to retain their original PDF.

- Prepare `1.1.84` on a fix branch: correct guided teaching that stopped after the first subpart of an uploaded exam. Enumerate detected questions/subparts, complete the requested scope before optional checks, preserve explicit single-part/hints/interactive requests, prioritize the current upload and retain prior reply completion summaries. Route short PDF tutoring and multipart source tasks to the complex model.
- Retain original chat/course PDFs in private local/DynamoDB material storage and supply native PDF file inputs in both AI APIs and streaming fallback, preserving graphs, table alignment and mathematical notation that text extraction loses. Hide originals from display metadata and delete private course-source files when their source is deleted or its text replaced. Distinguish missing legacy/over-budget visuals and incomplete provider responses instead of presenting partial/unreadable work as complete.
- A real streamed guided request using the reported original PDF and the unchanged earlier shortcut produced 16,113 characters covering all 24 parts, 1(a)–6(d), through `gpt-6.1-sol`; graph-based question 4 was checked against the original page. The full response is retained in the local test account for review. All 126 tests, 135-file source/asset checks and the production audit passed. Desktop/mobile browser checks confirmed all 24 rendered part headings, math rendering, no console errors and no horizontal overflow. Native-file byte preservation, restart/fallback, private storage/deletion and truncated-provider handling have regression coverage. Included in the authorized release above.

- Prepare the user-authorized `1.1.83` AWS release, including manual Office editors (`41db172`) and in-place AI revisions for Docs (`20cff47`), Slides and Sheets (`a91d419`). Upgrade pinned markdown-it and its self-hosted browser bundle to `15.0.3` to resolve newly published denial-of-service advisories and pass the production dependency gate. Preserve `204b67c` (`1.1.79`) as the rollback target. Deployment and live verification follow the main push.
- Repeated release validation after the dependency update: all 120 tests, 132-file source/asset checks, production dependency audit (zero vulnerabilities), and desktop/mobile Office revision/native-download browser checks passed.

- Prepare `1.1.82` for local testing: extend the permanent **AI 赋能** bar to SB Slides and SB Sheets. Preview and apply edits directly to existing slide text/styles/positions, image geometry, notes, backgrounds and transitions, or to multiple spreadsheet values/formulas/styles. Add page/presentation/element and worksheet/range/cell/workbook scopes, contextual shortcuts, named before/after targets and calculated formula previews.
- Share strict source/patch validation between client and server, reject unknown/duplicate/out-of-scope targets and unsafe fields/formulas, preserve untouched data/image bytes/formatting, and apply each batch as one undo step. Invalidate stale and in-flight previews after edits; skip redundant focus checkpoints during undo. Keep the separate full-file AI generator.
- All 120 automated tests and 132-file source/asset checks passed. Browser verification covered all revision scopes, existing-element/image preservation, multi-cell formula/style changes, recalculation/cross-sheet dependencies, stale/in-flight protection, undo/redo, persistence, native PPTX/XLSX downloads and 1600/1100/390/320px layouts; the Docs workflow passed again. Real provider calls through the local service edited slide text/transitions and applied a formula with bold/currency formatting and a checked result of 30. Updated the review branch; not deployed to AWS.

- Prepare `1.1.81` for local testing: add a permanent **AI 赋能** bar beneath the SB Docs title in manual editing. Submit a custom request or polish/academic/concise/translation shortcut for the whole document or selected text, inspect before/after changes, and apply them directly to existing prose instead of appending suggestions. Retain the separate complete-file AI generation workflow.
- Preserve untouched text, paragraph/list/heading structure, images and marks; inherit nearby formatting for rewritten spans and group application into one undo step. Reject stale previews after intervening edits, validate bounded source blocks and AI target IDs, and keep previews separate from persisted work.
- All 116 automated tests passed. Browser checks covered explicit requests, selected/whole-document replacement, formatting/images/lists/line breaks, single undo/redo, stale and in-flight previews, invalid targets, no-op/deletion/emoji changes, persistence and 1600/1100/390/320px layouts. A real provider call returned a valid academic rewrite through the running local service. Source/asset checks passed. Updated the review branch; not deployed to AWS.

- Prepared `1.1.80` with real manual SB Docs, Slides and Sheets editing alongside the existing AI file generator. Docs adds a paper canvas, rich text/font/size/color controls, paragraph line spacing including Double, headings/lists/alignment, page settings, images, undo/redo, DOCX export and printing/PDF.
- Added editable slide pages, visual thumbnails, add/duplicate/reorder/delete, movable/resizable native text and image elements, numeric geometry, fonts/colors/backgrounds, notes, presentation mode, and Fade/Push/Wipe transitions preserved in PPTX exports. Sheets adds multi-sheet editing, formatting, formula bar, TSV paste, row/column growth, safe formula calculation, cross-sheet references, errors/cycle limits and formula-preserving XLSX exports.
- Added private versioned cloud projects with local/DynamoDB storage, immutable chunked content, autosave, browser draft recovery, stale-save conflict handling and save-as-copy. Added Office imports with explicit conversion limitations and preserved the existing AI-generation, image and Cheatsheet workflows. AI suggestions preview writing, editable slide drafts or formulas and apply only after an explicit click.
- Bundled and licensed the lazy-loaded Tiptap/formula editor locally; pinned export dependencies and patched advisory-bearing transitive dependencies. Added model, formula, export/import, authentication/isolation, conflict, DynamoDB chunk and AI-preview coverage. All 114 automated tests passed; browser verification covered 1600/1100/390/320px layouts, manual edits, images/drag/transitions, recalculation, AI apply, native downloads/imports, project switching, cloud reload, conflicting saves and offline draft recovery. Source/asset checks and dependency audit passed. Saved on a review branch; not deployed to AWS.

## 2026-10-16

- Prepare user-authorized `1.1.79` main/AWS release of the Community redesign and school/major channel selection (`73b1702`, `c039cc8`). Refresh package/frontend versions and entry asset cache keys; retain `6a8023a` (`1.1.78`) as the rollback target. Deployment and live verification follow the main push.

- Let students browse school and major communities beyond their profile defaults with searchable suggested channel names, free-text entry, and one-click return to their own school/major. Discover published channel labels without exposing profile directories; keep browsing choices separate from saved personal details.
- Pass the selected destination through feed, publishing and liking APIs; retain profile-based defaults for existing clients and support Chinese channel names. Preserve composer drafts during channel changes, expose loading/retry states, and reject stale channel responses. Keep DynamoDB likes in the post's actual channel and allow liking school/major posts from the combined feed.
- All 107 automated tests and 116-file syntax/asset checks passed, including cross-profile filtering/posting, invalid input, anonymous posts, restart persistence, DynamoDB like storage and channel-load races. Local Chrome verification covered school/major defaults, switching to another school/major, returning to defaults, posting to the selected school, draft retention, and the 390px selector layout. Updated `design/community-layout`; not deployed to AWS.

- Redesign Community with a centered, spacious discussion feed on the left and a separate sticky composer on the right. Stack discussions above composing on phones and in narrow workspaces; add channel navigation, school/major destination labels, author/channel metadata, visible like states, and an illustrated empty state linking to the composer.
- Add scoped community styling, accessible input labels and focus indicators, and input limits matching the posting API. Preserve existing publishing, anonymous posting, channel filtering and like/unlike endpoints; refresh the app asset cache key.
- Verified local Chrome layouts at 1440px, 1100px, 980px, 390px and 320px without horizontal overflow, plus empty-state focus, channel switching, regular/anonymous posting, and like/unlike. All 24 server integration checks and 115-file syntax/entry-asset checks passed. Prepared on `design/community-layout` for review; not deployed to AWS.

- Prepare user-authorized `1.1.78` main/AWS release combining formula rendering (`e023e4c`) with clearer default study explanations. Preserve `fabeba9` (`1.1.77`) as the rollback target; deployment and live verification follow the main push.
- Teach each academic part in goal/method/reason/worked-calculation/answer order, including beginner-relevant intermediate steps, coefficient/exponent changes, substitutions, derivative rules and limit/bound evaluation. Keep conceptual explanations relevant and honor explicit answer-only, brevity, hints, quizzes, print constraints and time budgets.
- Apply Learning Style without reducing explanation depth. Bilingual solutions now teach each part in Chinese before its English answer, rather than listing all final answers first. Recognize image tutoring requests including `teach me`, `walk me through this` and `教我` as complex tasks while preserving ordinary Luna routing.
- All 102 automated tests, 115-file syntax/asset checks and a zero-vulnerability dependency audit passed, including all seven provider prompt contracts, style combinations, saved-image model routing and streaming snapshots. Live AWS behavior is verified after deployment.
- Replace the chat's plain-text math instructions with a shared typeset-notation contract across Learning Style and all study modes. Render inline/display roots, fractions, powers, integrals and limits through pinned, self-hosted KaTeX and local WOFF2 fonts.
- Render balanced arithmetic `sqrt(...)` / `cbrt(...)` calls in older reply prose as real radicals, including nested fractions and grouped fractional powers, without modifying saved history, code or URLs. Keep incomplete/unsupported expressions readable, block trusted HTML/URL commands, bound expansion and formula length, and allow long formulas to scroll locally on phones.
- Add regressions for the reported arc-length expression, nested radicals, streaming prefixes, currencies/code/links, malicious math and identical Node/browser rendering. Originally prepared on `fix/math-typesetting`; included in the authorized `1.1.78` release above.
- All 100 automated tests, 115-file source/asset checks and a zero-vulnerability dependency audit passed. Local Chrome verification at desktop and 390px confirmed historical radicals, a real-model streamed arc-length answer, correctly loaded local math fonts, safe code text and persistence after refresh.

## 2026-10-15

- Prepare the user-authorized `1.1.77` AWS release of the approved profile layout (`2246406`). Update package/frontend versions and entry asset cache keys; retain `27807cc` (`1.1.76`) as the rollback target. Deployment and live profile verification follow the main push.

- Redesign the sidebar profile entry as a compact avatar-and-identity row with a subtle cover accent and navigation arrow. Rebalance the personal profile page with a larger avatar, separate school overview, grouped two-column basic fields, styled image upload controls and a distinct save footer. Stack fields on phones and cards on narrower workspaces; retain existing profile/upload saving behavior.
- Verified the layout at 1440px, 1100px, 390px and 320px, including long names/schools, profile saving, avatar upload and keeping the saved avatar on later edits. All 111 JavaScript/entry-asset checks passed. Prepared on `design/profile-layout` for review; not deployed to AWS.

- Prepare user-authorized `1.1.76` AWS release: connect course Cheatsheet PDF generation/revisions to saved Learning Style, synchronize pending preference saves, and supply selected historical course images as vision inputs and Python reference files.
- Persist private workspace sources per PDF version; carry source copies, previous artifact, selected image names and bounded earlier requests into continuous revisions across refresh/restart. Re-read current course materials and account preferences for each submitted revision, inherit print settings, and reject cross-course/foreign parents. Keep source data out of public job/download responses and clean it up on failure/deletion.
- Add regression coverage for actual HTTP request contracts, late course text, named old images, two successive revisions, changed preferences, restart persistence, deleting an earlier version, original workspace image retention and private-source permissions. Production deployment/live verification follows the main push; rollback target is `d3c2202` (`1.1.75`).
- All 94 tests, 111-file source/asset checks and dependency audit passed. Real Sol generation produced a one-page bilingual slope-field PDF from a retained image; a new service instance revised it without re-upload, switched to English-only preferences, retained the verification footer and added H=60 with slope -8/3. Independently rendered and inspected both PDFs; each passed page/font/margin/monochrome checks.

- Prepare the user-authorized `1.1.75` main-branch AWS release of detailed study explanations (`7f29be1`), durable image message previews (`31ee951`), independent Learning Style preferences and synchronized saving (`21825d6`), and Ctrl+V screenshots with pending image previews (`263efba`). Bump entry asset versions and record `084340b` (`1.1.74`) as the rollback target. Production deployment and live behavior are verified after the main push.

- Support Ctrl+V screenshot/image pasting in the Study Area question input across General Chat and all course modes. Add clipboard images to the existing attachment flow, give repeated screenshots distinct identities, preserve mixed-paste text/caret/focus, and leave ordinary text pasting and other fields unchanged.
- Show removable image thumbnails before sending, release preview object URLs when attachments leave the composer, and validate entire file batches before adding them. Sent screenshots retain the existing private, durable image-message previews.
- All 91 tests and 109-file checks passed. Local browser verification used actual PNG clipboard data and Ctrl+V to check repeated pastes, removals, ordinary/mixed text, loaded thumbnails, sending and refresh persistence. Prepared on the task branch; not deployed to AWS.

- Fix Learning Style preferences being ignored when all three checkboxes were enabled with an empty custom instruction. Resolve English answers and Chinese explanations independently, remove conflicting bilingual prohibitions, and apply the same language contract to all seven study modes. Latest explicit requests override custom style, then checkbox defaults; ordinary Chinese/English question wording does not disable saved preferences.
- Auto-save checkbox/custom-instruction changes with accurate unsaved/saving/saved/error status and a plain-language style summary. Serialize rapid saves, retain drafts on failure, and wait for the latest saved snapshot before sending a question. Keep the explicit save button and use saved profile preferences for API clients that omit the snapshot.
- All 89 tests and 109-file source checks passed, covering eight checkbox combinations, save races/failures/account disposal, every mode, persisted preferences after restart, streaming snapshots and account isolation. Local browser verification with the retained original slope-field image produced an English answer plus Chinese teaching steps; immediately disabling Chinese explanations produced an English follow-up, and an explicit Chinese-only request overrode the saved bilingual settings. Prepared on the task branch; not deployed to AWS.

- Display uploaded question images and filenames in the student's own message bubbles, including immediate local previews, lazy-loaded saved previews, and click-to-enlarge dialogs. Refresh and re-login retain the original question image for comparison with its answer; other attachments show filename cards.
- Serve saved images through authenticated account/course-scoped endpoints with no-store responses and safe raster MIME types. History carries metadata only. Backfill previews for older retained uploads using their originating message IDs without rewriting historical messages; deleting a course removes access to its images.
- All 83 tests and 107-file source checks passed, including stream metadata, image bytes, restart persistence, legacy backfill, invalid/external preview URLs, unauthorized access, and deletion. Verified the reported picture through the actual input uploader, refresh, enlargement, and logout/login in an isolated local browser. Not deployed to AWS.

- Improve academic problem explanations across all seven learning modes: short solve requests now ask for concept definitions, interpretation of given facts and diagrams, justified steps, a concrete calculation when helpful, and a clear conclusion/takeaway. Preserve explicit brevity, hint-only, interactive quiz, cheatsheet and cram limits, language preferences, and general-chat separation.
- Route current/retained problem images with short solve requests to Sol, including follow-up questions, while preserving Luna for photo descriptions and everyday questions. Remove the blanket preference for concise solution steps.
- All 80 automated tests and 105-file checks passed. A live, same-model comparison using the reported slope-field image verified that the revised prompt explains axes, segment slopes, the negative derivative, the H=50 substitution, and why solving H(t) is unnecessary. Prepared on a task branch; not deployed to AWS.

## 2026-10-13

- Updated to `1.1.74`: connected course Cheatsheet conversations to a real PDF workspace. Carry over the current request/uploads and recent course guidance; adjust content, A4/Letter paper, orientation, single/double-sided sheets, columns, minimum text size, margins and monochrome output. Preserve course-scoped drafts/history and earlier versions; offer previews, downloads and authenticated native PDF-viewer printing.
- Check all PDF pages for exact page count/dimensions, selectable text, minimum font size, text bounds and monochrome vector/text colors. Retry a print-layout failure once, without publishing invalid output. Added embedded-font regression coverage for server-only PDF inspection. Printer duplex/scaling settings remain under the user's control; automated checks do not guarantee column structure or raster-image colors.
- All 78 tests and 105-file source/asset checks passed; dependency audit reported zero vulnerabilities. Verified the course-to-PDF workflow, attachments, layout controls, revision history, reload and print links at 1440px/1100px/390px/320px. Prepared the authorized AWS release including `1.1.72` General Chat and `1.1.73` document/image extensions; video remains closed.
- Live API generation produced a selectable Chinese A4 one-page, two-column economics PDF with an actual-content PNG preview, passing all print checks after fixing the legacy PDF.js embedded-font namespace. One earlier provider request returned temporarily unavailable; failures were not published as successful output.

- Updated to `1.1.73`: replaced text-only document/table/slide helpers with authenticated generation jobs for real Word/PDF, editable Excel/PowerPoint and PNG images. Added source uploads, optional owned-course context, previews, downloads, per-tool drafts, revision history, cancellation and deletion; preserved the existing email and Study Area workflows.
- Documents use a fresh hosted Code Interpreter environment with layout/content review instructions and mandatory primary/PDF/PNG deliverables. The app checks file formats/Office structure, rejects macros/OLE/external workbook links, and never executes generated code on the host. Images support both generation and actual-source editing. Prepared asynchronous video generation, but disabled its UI and API by default before any provider call.
- Stored private files outside public assets and outside the main local JSON database, with account-scoped DynamoDB material storage as an alternative. Added durable hourly quotas, bounded file sizes/concurrency, restart recovery, timeout/error handling, partial-output cleanup, and authenticated no-store downloads. Documented API permissions/charges, backup requirements and quality/native-layout verification limits.
- All 74 automated tests and source/asset checks passed, including real HTTP permissions/download headers, durable local/DynamoDB storage, quotas, file validation, revisions and cancellation. Verified 1440px/1100px/390px/320px previews, downloads, draft/upload preservation and closed video controls. Live API checks generated four document formats and an image; confirmed selectable Chinese PDF text, Excel formulas with cached totals 1520/480, editable three-slide PPT with notes, one-page Word revision, and an image edit retaining its original composition. Inspected generated previews; independent native Office rendering on this machine was unavailable. No real video generation was requested.

- Updated to `1.1.72`: added a permanent General Chat entry beside courses in the Study Area, with everyday-question shortcuts, a neutral welcome, and no academic mode selector or course-material controls. It works without creating any course and remembers the selected conversation per account.
- Reused authenticated, account-scoped message and attachment storage for separate durable general history, JSON/streaming answers, cancellation, Markdown, and newest-message scrolling. General questions do not inherit other courses' materials or study workflows; course lists/counts remain unchanged, and general messages are included in DynamoDB user statistics. Protected the virtual entry from course deletion and document writes.
- Cleared the previous conversation while switching spaces so loading does not temporarily display another course's history. All 62 automated tests and 96-file source checks passed, including account/course isolation, restart persistence, attachment follow-ups, mode enforcement, and streamed replies. Verified 1440px, 1100px, 390px, and 320px layouts, no-course entry, selection persistence, existing study modes, sidebar positions, and streaming/cancellation regressions.

- Released `1.1.71`: preserve task model selection through web search, preview retries, and Chat Completions fallback. Complex tasks always use the configured Sol model instead of a 15% lottery; ordinary tasks remain on Luna even with large saved course materials or long old replies. Retain task complexity across short follow-up questions.
- Verified the pre-release AWS runtime was already configured with `gpt-6-luna` and `gpt-6.1-sol`. Updated defaults and removed legacy percentage/web-model overrides. Added admin-only runtime web-routing and last-completed-model/API diagnostics without storing question text. Updated the frontend version marker to match the release.
- All 59 tests and the 94-file source checks passed, including JSON/streaming web routes, deprecated overrides, compatibility fallback, repeated complex requests, ordinary questions with long saved context, and follow-up routing.

- All seven Study Area modes now reference complete saved course text and durable chat attachments. Removed the first-eight-document and 1,800/9,000/12,000-character truncation paths; retrieve relevant passages across the entire corpus for larger collections, while retaining full smaller collections and source filenames.
- Persist extracted attachment text and vision inputs per account/course for later questions, mode changes, and restarts. Chunk large DynamoDB materials, paginate queries, keep attachment payloads out of chat-history responses, and remove saved material when its course is deleted. Mark interrupted replies as incomplete in subsequent prompts.
- Previously discarded text and historical filename-only chat attachments require re-upload; unreadable/scanned files still need readable text. Prepared the user-authorized 1.1.70 main-branch AWS release.
- All 54 automated tests and the 92-file source checks passed. Coverage includes all seven modes, late material in the 50th source, Chinese queries, retained images, stream-upload follow-ups, restart persistence, course isolation, Unicode chunk reconstruction, deletion, and paginated DynamoDB queries.

## 2026-10-12

- Updated to `1.1.69`: fixed desktop creator-console scrolling with a viewport-height, independently scrollable admin workspace. Invitation, user, and reset sections remain reachable with the wheel while the sidebar stays in place. Same-page renders preserve the admin scroll position; mobile document scrolling and student chat layouts retain their existing behavior.

- Prepared the user-approved `1.1.68` AWS release with recent user activity only, based on the stable `1.1.66` production branch. The unreleased `1.1.67` Tools workspace redesign remains on its original test branch. Updated entry asset versions and recorded the previous production rollback target.

- Added admin-only recent online timestamps with relative minute/hour/day labels and exact-time tooltips. Successful logins and visible, recently active browser sessions update a server-timed record at most once per minute; hidden or five-minute-idle tabs stop heartbeats. Existing users without recorded activity show no history rather than a guessed timestamp.
- Stored activity separately from profiles in both local and DynamoDB databases to preserve concurrent profile edits. The creator console refreshes activity labels without replacing forms or user input; ordinary users cannot view other users' activity or supply another user's timestamp.
- All 47 automated tests passed, including activity persistence, throttling, conditional DynamoDB writes, permission boundaries, legacy accounts, and relative-time/idle-tab behavior. Verified responsive admin labels with isolated preview data.

## 2026-10-11

- Prepared the user-approved `1.1.66` production release through the existing main-branch deployment workflow, including the tested `1.1.59`-`1.1.66` updates. Recorded feature commits, verification, and the previous `1.1.58` rollback target in the version archive; private local data and credentials remain excluded.

- Updated to `1.1.66`: reduced Study Area AI reply text from 16px to 15px on desktop and from 15px to 14px on mobile, with proportionally smaller headings. Retained paragraph spacing, padding, visible reply boundaries, and the existing font families. All 42 automated tests and asset checks passed; verified readable layouts without overlap or overflow at 1440px, 1100px, 390px, and 320px.

- Updated to `1.1.65`: render Study Area AI replies with semantic Markdown headings, lists, quotes, code blocks, and source links. Fixed double-converted links that exposed HTML attributes; historical and streamed replies use the same formatter.
- Increased paragraph and section spacing and responsive reply padding, with 16px desktop and 15px mobile text. Retained visible AI reply boundaries, compact user bubbles, pinned bars, and existing composer dimensions; wide tables and code scroll within the reply.
- Bundled pinned `markdown-it` 15.0.2 locally with its dependency licenses and a reproducible vendor script. Raw HTML, unsafe link protocols, and remote tracking images are not rendered.
- All 42 automated tests and JavaScript/asset checks passed, including incomplete streamed Markdown, safe links, and browser/server renderer parity. Verified screenshots at 1440px, 1100px, 390px, and 320px, plus streaming, stop-generation, course isolation, sidebar positions, learning modes, and latest-message scrolling. Dependency audit reported zero vulnerabilities.

- Updated to `1.1.64`: stream Study Area AI answers through authenticated SSE rather than waiting for a complete response. Added a shared UTF-8/event reader, animated stage indicators, and a stop-generation control; forward answer text only, with actual preparation/search/integration/generation/save states instead of internal reasoning.
- Retained JSON compatibility for Tools and older clients, existing prompts and attachments, final conversation persistence, and isolated in-flight replies per account/course. Canceled, failed, and truncated replies retain their received text with an interrupted marker; disconnects cancel upstream work, partial output is never retried into a second answer, and requests have a timeout and bounded reply buffers.
- Preserved drafts, sidebar positions, pinned reminders, and compact reply formatting during updates. New requests/first answer text scroll to the latest message; subsequent chunks follow the bottom unless the student scrolls up. Added reduced-motion support and ordinary HTTP compatibility.
- All 36 automated tests passed, including split UTF-8/CRLF, both AI streaming protocols, incremental delivery before persistence, authentication/isolation, early fallback, interruption, and cancellation. Verified chunked HTTP browser behavior and screenshots at 1440px, 390px, and 320px, plus existing mode/sidebar/layout regressions. A live local AI check delivered 39 text chunks, with the first text at about 2.5 seconds and completion at about 3.3 seconds; its temporary course was removed afterward.

- Updated to `1.1.63`: preserve sidebar scroll position through course-switch loading and completed renders, scoped to the same account, mode, and page. Preserve the shared page scroll on mobile without carrying study positions into other pages.
- Verified switching both directions and reselecting the current course at 1440x900, 1100x600, and 390x844, plus mode changes and page navigation. New courses still show the latest conversation; pinned reminders, drafts, attachments, and automatic scrolling for new requests/replies passed desktop/mobile regression checks. All 26 automated tests and JavaScript/asset checks passed.

- Updated to `1.1.62`: unified product typography with self-hosted Inter Variable and Noto Sans SC, lighter controls/labels, and consistent chat fonts. Bundled the OFL licenses and font source/subsetting notes; the Chinese asset covers GB2312 ideographs with platform sans-serif fallback for rarer characters.
- Added WOFF2 delivery and immutable caching for versioned font assets, preloaded fonts, and preserved latest-message positioning after asynchronous font loads unless the user starts reading older messages.
- Verified actual bundled Latin and CJK glyph rendering, consistent headings/buttons/form controls across student and developer pages at 1440px and 390px, delayed-font scroll behavior, and existing 320px-1440px conversation layouts. All 26 automated tests passed, including font signatures, MIME types, caching, and missing-font responses.

- Updated to `1.1.61`: added a light gray AI reply background, a visible fine outline, and a muted green left edge to separate replies from the white conversation surface while retaining compact padding, paragraph spacing, and independently scrolling nested tables.
- Verified reply/background separation at four desktop/mobile widths, no overlap or overflow, compact questions, nested tables, pinned reminders, and newest-message scrolling; all 26 automated tests and JavaScript/asset checks passed.

- Updated to `1.1.60`: compacted Study Area questions into content-sized right-aligned bubbles, presented AI responses as unframed text, constrained reading width, and tightened paragraph spacing with smaller role markers and neutral text on a white conversation surface.
- Replaced descendant-wide message box styling with direct-child rules so nested answer tables no longer acquire extra cards; added scoped table typography and horizontal scrolling, and kept mobile question alignment consistent with desktop.
- Verified compact 48px short questions, paragraph spacing, long questions/URLs, escaped markup, wide tables, no overlap or page overflow at 1440px, 1100px, 390px, and 320px; rechecked pinned reminders, draft/attachment preservation, mode selection, and newest-message scrolling. All 26 automated tests and JavaScript/asset checks passed.

- Updated to `1.1.59`: display the Courses, Course Materials, and Learning Style sidebar sections only inside the Study Area. Other student pages keep the profile and primary navigation without study-specific controls; returning to the Study Area reveals the existing course data and saved preferences. Developer-side hints remain unchanged.
- Verified direct entry, navigation, refresh, Study Area re-entry, and developer/student switching at 1440px and 390px; all 26 automated tests and JavaScript/asset checks passed.

- Updated to `1.1.58`: standardized workspace page headers on the Study Area's compact size (54px height, 22px title, shared spacing), including Community, Classmates, Schedule, and Tools. Reduced the back button and retained page guidance as title tooltips and accessible descriptions; removed conflicting mobile Classmates header sizing.

- Updated to `1.1.57`: moved Email Assistant from the sidebar into Tools alongside Docs, Sheets, and Slides; retained email drafting and copying, remembered the selected tool, and redirected legacy email links to the new location. Aligned the wrapping tool selector with the workspace content.
- Preserved email inputs and generated replies when switching tools or copying a reply. Verified 1440px and 390px layouts, drafting/copying with an isolated AI response, tool switching, refresh selection, and legacy redirects; JavaScript and asset checks passed.

- Released `1.1.56` after live AI upload testing found a PDF parser failure caused by pooled Buffer offsets. Copied PDF bytes into an independent zero-offset array for both document uploads and chat attachments, and added repeated HTTP upload regression coverage.
- Verified actual AI extraction using generated PDF, DOCX, XLSX, and CSV samples: exact DDL / LEC / TUT timestamps, a missing-time warning, no reminder creation before confirmation, and three confirmed reminders with countdowns retained after page reload in the local preview account.

- Released `1.1.55` with a full-width Schedule layout, compact file selection and import steps, a collapsible manual form, and a primary reminder list with a clear empty state and completed-items disclosure.
- Added responsive review cards and form spacing based on available content width; preserved manual drafts and disclosure state through page updates and verified desktop, narrow-panel, and mobile layouts alongside the existing import workflow.

- Added Schedule file imports for PDF, Word, PowerPoint, Excel, and text formats, with an authenticated AI extraction endpoint scoped to the selected file.
- Added editable DDL / LEC / TUT review drafts with source evidence, ambiguity warnings, selection, and cancellation. Reminders are created only after confirmation; incomplete dates/times require correction, duplicates are skipped, and remaining drafts survive partial save failures.
- Added manual reminder types and continuously refreshed countdowns, UTC persistence, browser timezone guidance, complete document extraction with an explicit long-document limit, and Excel cell/shared-string reconstruction.
- Released `1.1.54`; verified PDF/Office/text API extraction with isolated AI transport, confirmation and persistence in desktop/mobile browsers, duplicate handling, and input validation. Real AI extraction quality still depends on the configured service and source document.

- Added seven current-platform Study Area workflows based on the original presets: preview, guided learning, review, assignment help, mock exams, cheatsheet creation, and exam cramming, without restoring legacy UI or scripts.
- Added four full-question shortcuts per mode and shared course/deadline shortcuts in the compact composer; mode changes preserve the draft, attachments, and reading position.
- Remembered the selected mode per signed-in account and course in the local browser, and passed the selected workflow to backend AI instructions while preserving explicit requests and learning preferences.
- Bumped StudyBridge Cloud to `1.1.53` and refreshed entry asset versions. Existing fixed-bar spacing and newest-message scrolling remain unchanged.
- Added shared browser/server configuration checks and isolated AI transport tests covering all seven workflows, learning preferences, course evidence, chat persistence, and both AI request formats without contacting external AI services. Verified desktop/mobile mode shortcuts, selection memory, preserved drafts/attachments, and a 101px composer locally.

## 2026-10-10

- Released StudyBridge Cloud `1.1.52` with full-window classmate conversations, responsive message layout, and back navigation preserving drafts and reading position.
- Added real-time direct-message updates with authenticated server events and automatic reconciliation, persistent unread counts, and latest-conversation ordering.
- Added peer avatars and names to incoming messages, with clickable public profiles showing school, major, and SB ID; messages received while viewing a profile remain unread.
- Corrected legacy classmate request endpoints and response handling, and added local and DynamoDB read-receipt and messaging integration coverage. Local test accounts and data are excluded from deployment.
- Enforced single-use invitations for new and existing codes, removed the usage-count setting, and made invitation redemption and account creation atomic for email and Google registration in local and DynamoDB storage.
- Added confirmed invitation deletion to the creator console with admin-only API access, local and DynamoDB persistence, and preservation of existing users and password reset requests.
- Displayed ordinary-task and complex-task model configuration separately in the creator console, clarified that AI connectivity checks probe only the ordinary-task model, and updated the health request for GPT-6 compatibility.
- Aligned local AI model configuration and documented setup with GPT-6 Luna and GPT-6.1 Sol.
- Reorganized creator-console invitations and users into responsive full-width lists, labeled invitation fields, separated row actions and user statistics, and wrapped long account details without overlap.
- Corrected creator-console AI status details and distinguished an unconfigured AI service.
- Released StudyBridge Cloud `1.1.51` with the reviewed Study Area scrolling and compact fixed-bar improvements; updated the entry script version to refresh browser caches.
- Reduced the Study Area composer height with a compact input row and quick prompts, moved upload guidance to the attachment tooltip, and added breathing room to deadline notifications.
- Dismissed signed-in notification toasts without rebuilding the page, preserving draft questions and focus while typing.
- Compacted the fixed Study Area course header and deadline banner, and kept quick prompts on one horizontally scrollable row to leave more height for conversations.
- Kept the Study Area deadline banner and composer visible while chat history scrolls independently.
- Opened, reopened, refreshed, and switched course conversations at the newest message.
- Scrolled to new requests and completed AI replies, including when sending from an older history position.
- Preserved the reading position when attachments or other unchanged chat UI are rendered; verified desktop and mobile layouts.
- Recorded the project owner's preference to update related source, documentation, and changelog and sync completed changes to GitHub automatically.
- Bumped StudyBridge Cloud to `1.1.50` and reconciled local source with the existing Git history.
- Excluded private database backups, caches, and local verification copies from commits.
- Updated ZIP and email dependencies to versions with no reported npm audit vulnerabilities.
- Made local database saves atomic, preserved corrupt files, and recovered the write queue after rejected operations.
- Blocked static paths outside the public directory and returned proper errors for malformed requests.
- Corrected creator console database status, auto-sync status, and invitation usage fields.
- Fixed mobile spreadsheet and creator-console overflow and kept the chat composer from covering content.
- Added syntax and integration checks before deployment and locked dependency installation.
- Archived historical one-time workflows, including invalid definitions, to prevent source rewriting after pushes.

## 2026-10-07

### Added

- Bumped StudyBridge Cloud to `1.0.24`.
- Made the older student router delegate sidebar clicks to the stable router so Community, Classmates, Email Helper, Schedule, Study Area, and Profile no longer get intercepted into a blank workspace.
- Bumped the sidebar routing script URLs to force browsers and the AWS server to load the corrected navigation bundle.
- Bumped StudyBridge Cloud to `1.0.23`.
- Fixed the student sidebar router so Profile, Community, Classmates, Email Helper, Schedule, and Study Area open their target workspace immediately instead of leaving the right panel blank.
- Restored the shared `studybridgeDirectOpenPage` navigation hook used by the later stability scripts.
- Bumped StudyBridge Cloud to `1.0.22`.
- Disabled the legacy sidebar router and old student navigation hardening scripts that were still loaded by the live page and could blank the right workspace when opening Community, Classmates, Email Helper, Schedule, or Profile.
- Added a safe no-op `nav-dashboard-stability.js` so the live page no longer receives HTML for a missing JavaScript file.
- Bumped StudyBridge Cloud to `1.0.21`.
- Added an early final student router so Profile, Community, Classmates, Email Helper, Schedule, and Study Area open from the sidebar before older patch scripts can hide the workspace.
- Reduced old sidebar router loading from the compact patch bundle to prevent blank right-side pages after navigation.
- Bumped StudyBridge Cloud to `1.0.16`.
- Added a final student page shell router so Profile, Community, Classmates, Email Helper, Schedule, and Study Area cannot be hidden by older navigation patches.
- Added a fallback Profile page with account-saved profile editing so the profile entrance still works even if older profile UI scripts fail.
- Bumped StudyBridge Cloud to `1.0.15`.
- Restored the developer console entrance after the student navigation hardening added in the `1.0.13` line.
- Added a developer access guard so student page restore/navigation loops cannot hide the admin panel.
- Bumped StudyBridge Cloud to `1.0.14`.
- Added server-side local database backup checks and automatic JSON backups for the local file database.
- Added developer system-status cards confirming account-based data persistence and latest backup time.
- Bumped StudyBridge Cloud to `1.0.13`.
- Fixed secondary student pages so Community, Classmates, Email Helper, Schedule, and Profile render inside the shared workspace shell instead of being hidden with the Study Area container.
- Bumped StudyBridge Cloud to `1.0.12`.
- Fixed the student page shell so Study Area no longer stays forcibly visible over Profile, Community, Classmates, Email Helper, or Schedule.
- Added a stronger active-page guard so older layout patches cannot visually cover secondary pages with Study Area.
- Bumped StudyBridge Cloud to `1.0.11`.
- Added a final navigation stability layer so Community, Classmates, Email Helper, and Schedule open directly from Study Area.
- Added repeated cleanup for duplicate Schedule dashboard cards so the "Next Due" reminder only appears once.
- Bumped StudyBridge Cloud to `1.0.10`.
- Hardened student feature navigation so Community, Classmates, Email Helper, and Schedule cannot be pulled back to Study Area by older patch loops.
- Prevented repeated Schedule dashboard cards when the planner scripts are loaded through multiple patch bundles.
- Bumped StudyBridge Cloud to `1.0.9`.
- Added a direct sidebar router so Community, Classmates, Email Helper, and Schedule open from Study Area without being blocked by older page patches.
- Bumped StudyBridge Cloud to `1.0.8`.
- Updated the public entry scripts so the live site loads the latest student navigation fix instead of cached older helpers.
- Bumped StudyBridge Cloud to `1.0.7`.
- Stabilized the student sidebar navigation so Community, Classmates, Email Helper, Schedule, and Study Area open directly without flicker or needing another page first.
- Bumped StudyBridge Cloud to `1.0.6`.
- Reworked the Study Area into a native viewport shell so the chat history scrolls through the browser's own scroll container instead of intercepted wheel events.
- Bumped StudyBridge Cloud to `1.0.5`.
- Added ChatGPT-style progressive assistant reply typing in the Study Area.
- Bumped StudyBridge Cloud to `1.0.4`.
- Added Study Area attachments: upload button, screenshot paste, drag-and-drop, image vision input, PDF/text extraction, and file metadata support.

## 2026-10-07

### Fixed

- Bumped StudyBridge Cloud to `1.0.3`.
- Made the student sidebar navigation open Study Area, Community, Classmates, Email Helper, and Schedule directly from any student page without needing to click Email Helper first.

## 2026-10-07

### Fixed

- Bumped StudyBridge Cloud to `1.0.2`.
- Restored vertical scrolling in the developer console without changing the student learning area layout.

## 2026-10-07

### Changed

- Bumped StudyBridge Cloud to `1.0.1`.
- Adopted the rule that each shipped update should bump the app version so the developer system status can confirm the deployed build.

## 2026-05-08

### Added

- Added a local server start command so StudyBridge can be opened at `http://127.0.0.1:5173`.
- Documented that the local server uses the same static app files as the direct `index.html` version.
- Added a macOS `start.command` launcher so the app can run locally without npm.
- Changed study-mode quick prompts into a slide-out drawer so mode-specific shortcuts are easier to notice.
- Kept the quick prompt drawer open after selecting a shortcut until the user manually closes it.
- Added per-course Past Chats keyword search across titles, messages, and image attachment names.
- Added an assignment assistance study mode focused on prompts, rubrics, task breakdown, and draft checking.
- Added quick prompt drawer controls to clear only the current typed text and reopen shortcuts after closing.
- Reduced the quick prompt drawer height for a slimmer toolbar-style layout.
- Replaced composer action glyphs with cleaner SVG icons for trash, image upload, and send controls.

## 2026-05-07

### Added

- Added Semester Courses so each course has its own Course Pack, Past Chats, and study workflow section.
- Added a welcome cover page that appears on each app open before entering the workspace.
- Added Semester Course deletion with cleanup for that course's Course Pack and Past Chats.
- Added customizable Learning Style controls for bilingual teaching preferences.
- Added fast and thoughtful AI answer modes, including visible thinking time and expandable high-level thinking directions.
- Added browser-local preference memory that adapts to English-answer, Chinese-explanation, problem-solving, and cheatsheet usage signals.
- Added image attachments in the chat composer with local preview and saved conversation history.
- Added drag-and-drop plus paste support for screenshot/image attachments in the chat composer.
- Added local Course Pack persistence for extracted text from uploaded and pasted course materials.
- Added local conversation history with session switching and browser-local memory.
- Added answer generation that can reference recent past conversations.
- Added cheatsheet support for compact exam-facing study sheets.
- Added urgent exam review mode focused on minimum knowledge, question patterns, and how to solve problems quickly.
- Added browser-local PDF text extraction with PDF.js for readable PDFs.
- Added fallback guidance for scanned PDFs that do not contain selectable text.

### Changed

- Reframed the app away from assignment completion and toward full-course learning support.
- Replaced the previous mode set with preview, guided study, review, mock exam generation, course overview, and deadline summary.
- Updated prompts and default goal to focus on understanding the course, keeping pace, preparing for exams, and planning deadlines.
- Refined the visual design with a richer workspace sidebar, chat history list, and stronger study-mode controls.
- Updated coaching responses to explain concepts in Chinese while preserving English exam terms and English answer formats.
- Changed the welcome cover behavior so it appears once per day after the user clicks start, instead of on every refresh.

### Added

- Added mock question generation for standalone questions and full midterm/final-style practice exams.
- Added deadline summary behavior for syllabus schedules, exam dates, due dates, and preparation checkpoints.
- Added course overview responses that introduce what the course is like and how to study it.

## 2026-05-04

### Changed

- Repositioned the product for international students in North American schools.
- Replaced the Chinese classroom teacher persona with an academic coach style.
- Updated the interface language around syllabus, rubric, assignment, office hours, quiz prep, and academic writing.
- Adjusted the visual style to feel more like a modern campus productivity tool.

### Added

- Added Course Pack upload and paste workflow.
- Added the first study mode set for course support workflows.
- Added course material type detection for syllabus, rubric, assignment, and lecture notes.
- Added quick prompts for common North American college study workflows.
