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
- **Recycle bin**: delete moves a file to `.dsh-file-curator/recycle/`; it can be
  restored or permanently purged.
- **Session ownership**: every file an agent produces is automatically tagged
  with the session that made it (persisted in meta.json as `producedBy`). The
  "This session" scope shows only files owned by the current window — historical
  sessions no longer dump the whole workspace into every window.
- **Manual claim**: old files — including external inputs brought in from
  outside the workspace — can be claimed to the current session with the ○
  button in the file row (open the session that made them, then claim). A file
  can belong to many sessions at once.
- **Unowned section**: in the "Whole workspace" scope, files nobody claimed yet
  sit in a dedicated Unowned section instead of being mistaken for some window's
  outputs.

## Where it lives

All metadata and the recycle bin are stored under `.dsh-file-curator/` in each
workspace — they travel with that workspace and survive restarts. Ownership tags
(`producedBy`) are stored inside `meta.json` per file, so session scoping
survives restarts and cold sessions.

## Open it

Expand the right sidebar → open the guide page → click **File curator** / **文件整理**.