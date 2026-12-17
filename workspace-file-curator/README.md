# Workspace File Curator

A right-sidebar tab for curating the workspace files of each session. Keeps the
messy pile of files tidy so you can tell final deliverables apart from scratch
work, external inputs and scripts — and pin the ones that matter (e.g. meeting
memos).

## Features

- Lists workspace files, skips node_modules/.git/monitor/bundles etc.
- Per-file **category** (final output / intermediate / external input / script),
  **audience** (human / AI / both), **pin**, **important**, and a free-text **note**.
- Filter by All / Pinned / Important / Archived and by name/path; pinned and
  important files float to the top.
- **Type filter**: a second row of chips breaks the current category down by
  file type (extension, e.g. `.xlsx` 12 `.pdf` 8) so a crowded "Final output"
  of dozens of files can be narrowed to one extension.
- **Recycle bin**: on Windows, delete moves the file into the **system Recycle
  Bin** (`$Recycle.Bin`), so it is recoverable from Explorer and Windows empties
  it on the 30-day Storage Sense timer — the bytes are actually reclaimed. The
  panel lists the items it deleted, can restore them back to their original
  path, and tells you when the bin has already been emptied (such an item can
  no longer be restored). On other platforms, or if the system bin refuses the
  file, it falls back to `.dsh-file-curator/recycle/`.
- **Delete forever** only applies to the local fallback bin, and asks twice
  because it cannot be undone. Items in the system Recycle Bin are emptied by
  Windows itself — the panel will not pretend to delete them again.
- **Session ownership**: files an agent produces through DSH are tagged with
  the session that made them (persisted in meta.json as `producedBy`). This
  includes files recorded by workspace-change summaries, successful
  write/edit/patch tools, and every deliverable published with `present` —
  even when a script or shell command generated the deliverable. The "This
  session" scope shows only files owned by the current window; historical
  sessions no longer dump the whole workspace into every window.
- **Manual claim**: old files — including external inputs brought in from
  outside the workspace — can be claimed to the current session with the ○
  button in the file row (open the session that made them, then claim). A file
  can belong to many sessions at once.
- **Unowned section**: in the "Whole workspace" scope, files nobody claimed yet
  sit in a dedicated Unowned section instead of being mistaken for some window's
  outputs.
- **Scratchpad** (速记板): two layers, switchable at the top of the panel —
  **This session** (private to the current conversation window, stored at
  `.dsh-file-curator/sessions/<sessionId>/scratch.md`) and **Whole workspace**
  (shared by every window, `.dsh-file-curator/scratch.md`). The selection
  toolbar's "Save to scratchpad" writes to the session layer. Every new
  entry begins with a write-time separator line (`—— YYYY-MM-DD HH:mm:ss ——`)
  so different writes stay visibly distinct: typing into an empty pad stamps
  the first note, each selection-save appends its own stamped entry, and
  continued typing never re-stamps. The local tidy pass treats separator
  lines as headings, and the AI pass splits on them and keeps each entry's
  timestamp. Each layer can be tidied up two ways:
  - **Tidy up** — a local, deterministic pass: parses the text into headings,
    bullets and paragraphs, drops exact duplicates, groups everything under its
    nearest heading, and keeps tables / ASCII diagrams / code fences verbatim.
    Wording is never rewritten. The previous text is always saved to
    `scratch-backup/` first (last 20 kept), and any backup can
    be restored from the **History** view.
  - **Let AI organize** — runs inside the plugin: the host calls this session's
    model directly (`llm.stream`, plain-text in/out, no tools, nothing sent to
    chat). The default pass **summarizes, it does not reformat**: it rewrites
    the pad in the model's own words — one short paragraph per topic (no
    sequence numbers or bullets; the timestamps and original order already
    show the sequence), topics kept in their original (chronological) order
    with no importance ranking and no regrouping across topics, at roughly a
    third of the original length. Copying the raw text line-by-line into a
    numbered list is explicitly forbidden; load-bearing facts (URLs, numbers,
    dates, code identifiers, conclusions, next steps) are kept, filler and
    minor enumerations are dropped, and no "why" notes are invented. Time
    separator lines are entry boundaries: each stamped entry is summarized
    separately with its timestamp kept, and entries from different times are
    never merged. The raw
    pad is backed up to History first, and the result is written to
    `scratch-ai.md` next to the pad — the original is never overwritten. The
    panel then shows the AI version as the main view with the raw text folded
    away (expandable, and removable to fall back to the raw pad).
  - **Whole workspace view is two blocks**: the shared pad you wrote for the
    whole workspace (editable in place), plus **this session's** pad surfaced
    as a read-only reference block — so the workspace view includes the
    current session without merging the two pads on disk. Other windows'
    pads are never included.

## Where it lives

All metadata and the recycle bin are stored under `.dsh-file-curator/` in each
workspace — they travel with that workspace and survive restarts. Ownership tags
(`producedBy`) are stored inside `meta.json` per file, so session scoping
survives restarts and cold sessions.

On Windows the deleted **payload** lives in the system Recycle Bin
(`<drive>\$Recycle.Bin\<sid>\`); `.dsh-file-curator/recycle-index.json` keeps
only the record of what was deleted and where it came from, so a restore knows
the original path. The `.tmp/` draft folder is skipped by the file list — by
convention it holds process junk, not deliverables.

## Open it

Expand the right sidebar → open the guide page → click **File curator** / **文件整理**.
