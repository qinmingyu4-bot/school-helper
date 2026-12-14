# Creative Tools

Course notes is the first tool. See [Course notes](course-notes.md) for PDF annotation, saving and device support.

## Office file libraries

SB Docs, SB Sheets and SB Slides open to their own file library. The library
combines saved editable projects with the matching AI-generated DOCX/PDF, XLSX or
PPTX jobs, identifying each source. Images and course-specific Cheatsheets remain
in their own tools. Files sort by last update, with recoverable local drafts first;
name search and source filters operate on the current account's directory.

The first card is always **Blank document**, **Blank spreadsheet** or **Blank
presentation**, including while searching or filtering. Click it to create a file,
or click any existing preview card to open that file. Entering the library never
creates a blank file or automatically opens the last document. **Create with AI** opens the existing generator, and generated
filenames open the corresponding preview/download/revision workspace. Ready files
also have a direct private download link on their library card.

**Back to files** saves current edits before returning. If saving fails or a
version conflict needs attention, the editor stays visible. Recovery drafts are
listed even when their cloud copy is absent. Starting a different file preserves
the existing save/conflict checks instead of discarding recovered work.

The library reuses the existing account-scoped metadata cache and loads native
and generated directories independently, with partial-failure feedback and a
refresh control. The editor bundle may preload but is executed only after an
explicit open/new action. Native first-page thumbnails load only as cards approach
the viewport, with two concurrent reads at most, and are cached by account and file
version/update time. They render read-only content without loading the editor,
executing formulas or fetching embedded remote images. Generated files reuse their
first PNG preview when available, otherwise showing the file type and summary.
A failed preview leaves the file usable; Refresh retries failed native previews.
No schema or file migration is needed.

## Available Features

Tools provides Word/PDF documents, editable Excel workbooks, editable PowerPoint
decks, and PNG image generation/editing. Revisions produce a new version without
overwriting the original. Sources can include up to four uploaded files and an
explicitly selected owned course. These requests do not pollute course chat history.

StudyBridge does not support video production in any form, including text-to-video,
image-to-video, editing, conversion and animated video export. There is no video
creation tab or user/admin switch. Video requests receive HTTP 403 before any
provider call, even if legacy `STUDYBRIDGE_VIDEO_ENABLED=true` is present.
`OPENAI_VIDEO_MODEL` is ignored. Generated outputs accept only documents and static
PNG images. Chat and creative instructions explain this fixed product restriction.
Settings → Help & about displays the restriction in Chinese and English.

## Cheatsheet Printing

Open **Tools → Cheatsheet PDF**, choose a course from **选择课程**, and enter the
content and print requirements. The account remembers the chosen course independently
of the Study Area course. AI uses the selected owned course’s uploaded materials,
chat attachments and latest 16 messages as reference. Requests, print settings,
workspace uploads and history stay separate per course when switching. Without any
courses, add one in Study Area before generating. Revisions retain their original
course and earlier files. Study Area no longer offers a Cheatsheet creation mode.

The default layout groups course-specific material by common exam questions or
tasks. Entries lead with a short cue, then put the formula or method beside its
condition, exception or common mistake. Compact headings, balanced columns and
small comparison tables use the available space. The generator trims repetition,
long examples and optional derivations first, keeps required coverage and honors
the selected paper, sides, columns, margins and minimum font size. Explicit
content requirements and targeted revisions retain their scope.

PDF generation and every revision apply the current saved Learning Style. The
client waits for pending preference saves before submitting the PDF
workspace, and each request snapshots the authenticated account's preferences.
English answers with Chinese explanations produces complementary English sheet
content and concise Chinese teaching notes within the print limits. A latest
explicit request overrides saved style; earlier revision requests do not override
the current language choice.

Each generation reloads current course text, durable chat attachments and recent
course guidance. Selected historical PNG/JPEG/WebP/GIF images are provided as
actual vision inputs and uploaded to the hosted Python environment. Named images
and previously selected image names guide follow-up retrieval. Up to eight image
inputs are selected per generation; large text collections use relevant passages.
Unsupported retained image formats produce a clear error requesting a supported
format rather than silently omitting them.

Cheatsheet workspace source uploads are copied to private job storage and inherited
by the next version along with the latest PDF. Every revision gets its own source
copies, so it can continue after a restart or deletion of an earlier version.
Bounded earlier requests preserve the original and recent revision requirements
(36,000 characters); the latest PDF remains the content baseline. Revisions retain
the original owned course and inherit print settings unless explicitly changed.
Limits: 16 retained workspace sources and 28 MB total sources, selected historical
images and previous artifact. These source files are never exposed as public
downloads/job metadata and are removed with the job or after generation failure.
Existing older PDFs remain revisable; workspace originals discarded by earlier
versions need re-upload, while already-retained course chat images remain usable.

A new sheet starts with one portrait A4 page, two columns, an 8.5 pt minimum
font size and 6 mm margins.

Users control A4/Letter, portrait/landscape, single/double-sided printing, one to
four physical sheets, one to three columns, minimum 8-14 pt text and 5-20 mm margins.
Double-sided output has two PDF pages per sheet. The server checks every page's
dimensions, selectable text, minimum font size, text bounds and neutral vector/text
colors for monochrome output. It does not independently infer column structure or
check embedded raster image colors. Failed layout checks trigger at most one
automatic regeneration, which may incur an additional provider charge.

The preview/print icon opens the authenticated PDF in the browser's PDF viewer;
use its Print command to print the actual PDF, not the chat or preview image.
Choose matching paper, actual-size scaling, and duplex settings in the printer
dialog. The application cannot override the user's printer settings.

## Provider Configuration

The server uses its existing private `OPENAI_API_KEY`. Document generation uses
`OPENAI_DOCUMENT_MODEL`, falling back to the configured complex-task model.
The model must support Responses API Code Interpreter. Images use
`OPENAI_IMAGE_MODEL` (default `gpt-image-2.6-sunburst`) for both generation and
editing. These APIs have separate permissions and usage charges.
A missing key or permission error produces an explicit failure,
not a simulated successful artifact. ChatGPT subscription access does not
configure the application's API access.

OpenAI will remove `gpt-image-2` and `gpt-image-2-2026-04-21` on February 10,
2027. An unset or blank `OPENAI_IMAGE_MODEL`, or either of those two legacy
values, now uses Sunburst. Other explicit overrides remain in effect and must
have a verified price in the [AI allowance](ai-usage.md) registry. For faster
iteration, set `OPENAI_IMAGE_MODEL=gpt-image-2.6-flare`. The app still returns one
static PNG using the existing size and quality controls.

Before release, check the effective server-side `OPENAI_IMAGE_MODEL` without
printing the full environment or the API key. Remove a legacy override to keep
the configuration clear. In a test environment using the deployment's OpenAI
project, generate a simple sample image, edit that image, and confirm both PNGs
can be opened and downloaded. This verifies access to the selected model and
both endpoints; the public health check does not verify image generation.

Documents run in a fresh hosted Code Interpreter container. Uploaded source and
prior-version files are re-uploaded for each task, so revisions do not depend on
an expired container. Source uploads and known containers are deleted after the
result is downloaded, including failure paths where their IDs are known. Model
generated code never runs on the StudyBridge host.

Official API references:
- https://developers.openai.com/api/docs/deprecations#2026-11-10-gpt-image-2
- https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst
- https://developers.openai.com/api/docs/guides/tools-code-interpreter
- https://developers.openai.com/api/reference/resources/images/methods/edit
- https://developers.openai.com/api/docs/guides/image-generation

## Quality And Limits

The document instruction requires proper document styles, readable editable
tables/charts, formulas, CJK-capable fonts, speaker notes, and a rendered-content
review. A successful document must include the requested primary format, a PDF
preview, and at least one PNG preview; text-only or incomplete results fail.
Duplicate previews are removed. If native rendering is unavailable to the
generation environment, it must disclose that a content preview was used.

The server checks file signatures, Office package structure, size/dimension
limits, and disallows macros, embedded OLE objects and spreadsheet external links.
These are format/security checks, not an independent factual or visual guarantee.
Users should review important claims, calculations, sources and native Office
layout. We cannot promise every generated artifact matches ChatGPT's quality.

Limits: one active job per account, six active jobs per server process, ten
submissions per account/hour in a durable quota ledger, 100 saved jobs per account,
6000-character requests, 12 MB per source file/16 MB aggregate uploads, 20 MB per
output file and 40 MB total outputs. Jobs time out after ten minutes. Failed and
canceled submissions count toward the hourly limit; deleting a job does not reset
the quota. Existing pending jobs are marked interrupted after a server restart,
rather than being silently retried and billed again. For multi-process deployments,
the durable quota remains shared, but global worker concurrency needs a shared queue.
Execution and restart recovery currently assume one server worker. Before
clustering or using multiple replicas, add shared job leases/queue ownership as
well; one worker must not mistake another worker's active task for an interruption.

## Private Storage And Backup

Metadata is persisted in the existing database. In local/Lightsail mode, binary
files live outside `public`, under `creative-files` beside the JSON database,
in hashed-account and checked-job directories with private permissions. Older
test material-backed files remain readable. Binary files do not inflate the main
JSON database. DynamoDB mode uses the existing chunked material store.

Every preview/download requires the owning account's session. Responses use
private/no-store caching and content-disposition headers; only PDF/PNG/MP4 preview
requests can be inline. Delete removes that job's files without touching other
accounts or versions. Cancel/failure removes partial saved output.

Keep each local snapshot together with its material and asset directories.
The proposed [local backup format](local-backup.md) includes creative outputs
and reference files in both scheduled and pre-release snapshots. It checks
ready jobs against the archived files or their legacy material records. Older
scheduled JSON snapshots may lack creative binaries. Verify their coverage
separately before relying on them for recovery. Keep all private storage,
verification outputs, credentials and backups out of Git and deployment
source archives.

## API

- `GET /api/creative/capabilities`
- `GET /api/creative` lists the account's recent jobs.
- `POST /api/creative` creates a job and returns HTTP 202.
- `GET /api/creative/:id` returns progress/results.
- `POST /api/creative/:id/cancel`
- `DELETE /api/creative/:id`
- `GET /api/creative/:id/files/:fileId` downloads a checked file.

The client preserves per-tool request drafts/settings/uploads through rerenders,
polls only while an active job is visible, and offers revision, cancellation,
refresh and deletion without changing the existing email or Study Area workflows.

### Image history deletion

Each non-running image record offers a compact, rounded delete icon. The shared
StudyBridge confirmation dialog explains that the record and generated files are
permanently removed. Cancellation makes no request; errors stay in the dialog for
retry. Running works retain cancellation instead. Successful deletion clears a
matching preview/revision reference and excludes the deleted ID from late history
responses. Owner authorization and file deletion use the existing creative API;
AI usage/cost history is not erased or refunded by deleting an output.
