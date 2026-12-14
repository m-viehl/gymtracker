# Gym Tracker – Spec

Personal, sideloaded Android app. One user, one phone, data as JSON files in a folder the user picks.

## Concepts

- **Exercise** (global catalogue): name, which metrics it tracks, default set count, global notes.
- **Session type**: a named set of exercises, e.g. "Push", "Legs".
- **Session**: one gym visit, started from a session type. It has a start time, an end time, the exercises selected for it and an entry for each exercise done.
- **Entry**: what was done for one exercise in one session (weight and reps for each set, verdict, note).

## Features

### Exercises (the "abstract" definition)
- Global exercise list: add, rename, archive (never hard-delete, because history refers to them).
- Turn each metric on or off per exercise:
  - **weight**
  - **reps per set**
  - With **neither**, only the number of sets is recorded (at least 1); the log screen shows a single −/+ for the set count and there is no plot.
- Default number of sets per exercise is **3** and can be edited.
- **Global notes** per exercise: free text. Editable from both the exercise editor and the logging screen; both edit the same text.
- **Progress plot** per exercise: one point per session, showing the average weight per set and the average reps per set over time. Reachable from both the exercise editor and the logging screen.

### Changing an exercise's metrics
Stored entries are never changed when the metric configuration changes. **What is shown follows the current configuration:**
- A metric that is **turned off** is hidden everywhere (previous run, history, plot). The values stay in the files, so turning it back on shows them again.
- A metric that is **turned on** later is missing from older entries. Those show "–" for it. The plot only has a point on a line for sessions that have
  the value. Prefill uses the default when the previous entry lacks the value.

### Session types
- Create and edit session types by picking exercises from the global list.
- Each type has an exercise **order** (↑/↓ buttons in the editor; newly added exercises go to the end). A session starts with that order.
  There is no reordering inside a single session.

### Sessions
- Start a session by picking a session type. All of that type's (non-archived) exercises start out selected.
- **Skip button** on every exercise in the session list: one tap removes the exercise from this session's selection. It is disabled for exercises marked done.
  - Skipped exercises are listed in a collapsed "Skipped" section at the bottom. One tap puts an exercise back, at its place in the session type's
    order (right after the last selected exercise that comes before it in the type). Exercises that aren't in the type go to the end.
  - If the exercise already has data, ask for confirmation first. Confirming discards that entry.
- **Edit selection**: add any exercise from the global list to the current session. Removing one works like Skip, including the confirmation.
- Logging an exercise (separate screen, see "Log"):
  - Show the **previous run**: the last session's entry for this exercise (weight and reps per set, verdict, note, date).
  - Each set has its own weight and reps, changed with **− / + buttons** next to the value (no keyboard).
    - Weight: steps of 2.5, from 12.5 to 300.
    - Reps: 0..50.
    - **Prefill** each set from the same set of the last session's entry for this exercise if there is one (extra sets copy that entry's last set).
      Otherwise use the lowest weight and 10 reps.
  - The number of sets starts at the exercise's default (or the last entry's set count, if larger) and can be changed for this session
    (add or remove a set). A new set copies the values of the set above it.
  - Verdict toggle: **keep / increase / decrease** (exclusive choice; tapping the selected one clears it).
  - Custom **note** for this session.
  - Prefilled values (from last time, or the defaults) are shown **grey** until they are changed with −/+ or tapped. Tapping a value only confirms it;
    it never opens a keyboard. Which values were confirmed is remembered while the app runs; after a restart, values equal to the prefill are grey again.
    Values of a finished exercise are never grey.
  - A **"Done"** button saves the entry, marks the exercise done and goes back to the session. Only "Done" marks an exercise done.
  - Opening the screen and leaving without changing anything does not log the exercise. Any change (or tapping a grey value) saves the entry
    as **in progress**; the session list shows it as in progress (✏️) until "Done" is tapped.
  - Changes are saved **3 s after the last one**, and at once on "Done", when leaving the screen, and when the app goes to the background
    (screen locked, home button). Android freezes a background app only after a few seconds, which is enough for that save.
    Text fields elsewhere (names, notes) work the same way with a 1 s delay.
- **Deleting**: aborting the open session (Home) and deleting a finished one (Recent sessions / calendar day) both ask for confirmation,
  take a snapshot first and then remove the session from its month file. If the snapshot fails, nothing is deleted.
  The user waits for the snapshot and the month file; deleting old backups beyond `backupsToKeep` happens afterwards in the background.
- **Session timing**
  - Start = when the session is created.
  - The session can be ended manually. It ends at once (the app goes back to Home); the files and the snapshot are written in the background,
    and a failure shows in the error banner like any other failed save.
  - **Auto-end**: if a session is still open and the last edit was more than `autoEndHours` (setting, default 3) ago, it is closed with end = last edit time.
    Check this lazily on app start/resume; there is no background job.
  - Only one session can be open at a time. Opening the app with an open session goes straight back into it.

## Storage

All data lives in **one folder the user picks** with the Storage Access Framework (SAF). There is no internal-storage mode. The app never asks for
"All files access" and never uses `Android/data`. It requests no Android permissions at all, not even network access: nothing leaves the
device except through the folder. The files are ordinary files in shared storage, so external tools (Syncthing etc.) can sync them.

### The folder
- First launch shows a "Choose folder" screen. The button opens the system folder picker (`ACTION_OPEN_DOCUMENT_TREE`). The app keeps the permission across
  reboots and updates (`takePersistableUriPermission`, read + write).
  - Suggest `Documents/GymTracker`. The user can create the folder in the picker.
  - Since Android 11 the picker refuses the root of internal storage and the `Download` folder itself, so the folder must be a subfolder somewhere.
- If the folder already contains Gym Tracker data (e.g. after reinstalling), it is loaded. Otherwise the app starts empty there.
- The folder's URI is the only thing stored on the phone itself (in the native plugin's `SharedPreferences`). Uninstalling forgets it; the files stay.
- If the folder stops working (deleted, permission revoked), keep the in-memory state, show an error, and offer to pick a folder again.

### Files

```
<folder>/
  settings.json                     settings
  exercises.json                    exercise catalogue
  session-types.json                session types
  sessions/YYYY-MM.json             sessions started in that month (local time)
  backups/gym-YYYYMMDD-HHMMSS.json  snapshots (bundle, see below; UTC time in the name)
```
- A session stays in the file of the month it **started** in. During a workout only that month's file is rewritten; older months stay untouched
  unless an old session is edited.
- A missing file means "empty" (or default settings). It is created on the first change.
- Files the app doesn't recognise are ignored (e.g. sync-tool conflict copies).
- Each file is read completely at start and rewritten completely on every change to it. The data is tiny, so this is fine.
- All writes go through one queue, one at a time, in order. Changes are made in memory first and written in the background; a small
  "Saving…" hint appears while the queue has been busy for a moment.

### Safe writes (per file)
Write `name.json.new`, delete `name.json`, rename `name.json.new` to `name.json`.
If the folder's storage doesn't support renaming, overwrite `name.json` in place and leave `name.json.new` as a complete copy.

### Loading (per file)
1. Use `name.json`.
2. If it is missing (but `name.json.new` exists) or doesn't parse/validate, use `name.json.new`.
3. Otherwise take that file's content from the newest backup that contains it.
4. A file that didn't parse is never deleted: it is renamed to `name.broken-YYYYMMDD-HHMMSS.json`, and the recovered version is written in its place.

Tell the user whenever a fallback was used. If **any** file has a `version` newer than the app knows, load nothing and write nothing; show an error.

### Backups (snapshots)
- A snapshot is one **bundle** file with the contents of all data files (format below). It is also the export and import format.
- Snapshots are written when a session ends (manually or by auto-end), before an import, restore, delete (all data or one session) or a "replace" when changing folders,
  and by "Back up now" in Settings.
- Keep the newest `backupsToKeep` (setting, default 30); delete older ones.

### Changing the folder
- Settings → "Change folder" opens the picker.
- If the new folder has **no** Gym Tracker data: write all current files there, copy the existing backups too, then switch.
- If it **already has** data, ask the user:
  - **Use the data in the folder**: a snapshot of the current state is first saved in the old folder.
  - **Replace it with my current data**: the new folder's data is first saved as a snapshot in the new folder.
  - **Cancel**.
- The old folder is left untouched apart from that snapshot; nothing is deleted.

### Export / import / restore
- **Export**: save a bundle to a file the user chooses (`ACTION_CREATE_DOCUMENT`; a download in the browser preview).
- **Import**: pick a bundle file (`ACTION_OPEN_DOCUMENT`) and validate it fully before using it. Show a summary (number of exercises and sessions, date range),
  ask for confirmation, take a snapshot of the current state, then replace all data files (month files not in the import are deleted).
- **Restore**: list the backups in the folder and restore one, with the same confirmation and snapshot as import.

### Delete all data
- Settings → "Delete all data…" opens a dialog that says what will be deleted.
- The delete button stays disabled until the user types `DELETE`.
- Checkbox "Also delete backups", off by default. If it is off, a final snapshot is taken and the backups are kept.
- Afterwards exercises, session types and sessions are empty. Settings and the folder stay.

### File formats (v1)

All files have `"version": 1`. IDs are random UUID strings. Times are ISO-8601 UTC strings, shown in local time. Unknown fields are ignored.

`settings.json`
```json
{ "version": 1, "autoEndHours": 3, "backupsToKeep": 30 }
```

`exercises.json`
```json
{ "version": 1, "exercises": [
  { "id": "e1", "name": "Bench press", "trackWeight": true, "trackReps": true,
    "defaultSets": 3, "notes": "Elbows tucked", "archived": false } ] }
```

`session-types.json`
```json
{ "version": 1, "sessionTypes": [ { "id": "t1", "name": "Push", "exerciseIds": ["e1", "e2"] } ] }
```

`sessions/2026-11.json`
```json
{ "version": 1, "sessions": [
  { "id": "s1", "typeId": "t1",
    "start": "2026-11-24T18:02:00Z", "end": "2026-11-24T19:10:00Z",
    "lastEdit": "2026-11-24T19:10:00Z", "endedBy": "manual",
    "selected": ["e1"], "skipped": ["e2"],
    "entries": [
      { "exerciseId": "e1",
        "sets": [ { "weight": 42.5, "reps": 10 }, { "weight": 42.5, "reps": 9 }, { "weight": 40.0, "reps": 8 } ],
        "verdict": "increase", "note": "felt easy", "done": true } ] } ] }
```
- `end` is null while a session is open. `endedBy` is `"manual"`, `"auto"` or null.
- `selected` is the order shown in the session; `skipped` lists exercises skipped from the type's set. An exercise with an entry is always in `selected`.
- A set only contains the metrics that were recorded: `{ "weight": 40 }` if reps weren't tracked at the time. A missing field means "not recorded".
- `verdict` is `"keep"`, `"increase"`, `"decrease"` or null.
- `done` is false while the exercise is in progress ("Done" not tapped yet). Missing means true (files from before the flag).
- References to unknown exercises or session types are tolerated and shown as "(unknown exercise)".

Bundle (`backups/gym-*.json` and export files): the parsed contents of each data file, keyed by path.
```json
{ "kind": "gymtracker-bundle", "version": 1, "created": "2026-11-24T19:10:00Z",
  "files": { "settings.json": { ... }, "exercises.json": { ... }, "session-types.json": { ... }, "sessions/2026-11.json": { ... } } }
```

If a format changes, bump its `version` and migrate on load. Ask the user before making changes that aren't backwards compatible.

## Screens

A single-page app; each screen has its own URL hash, so the browser history (and Android's back button) moves between screens.

1. **Choose folder**: shown when no folder is set. Explains where the data goes; "Choose folder" button.
2. **Home**: start a session (pick a type), resume or **abort** the open session (asks first; aborting deletes the session). Links to Exercises, Session types and Settings.
   Below: a **calendar** of the last 4 months (small month grids, Monday first, newest first). Days with a session are filled with the
   session type's color (two sessions on one day: split diagonally); tapping such a day shows its sessions. A legend names the colors.
   Under that, "Recent sessions" (last 20, expandable to their sets), collapsed by default. An expanded finished session has a
   **Delete** button (asks first).
3. **Session**: the current session. Lists the selected exercises with their state (not started, in progress, done), a short summary of what's logged and a **Skip** button each. Tapping an exercise
   opens Log. Below that: the collapsed "Skipped" section, an "Add exercise" button and "End session".
4. **Log**: logging one exercise in the current session: previous run, sets with −/+ buttons, add/remove set, verdict, session note, "Done".
   Also shows the global notes (always shown, editable) and a **Progress** button.
5. **Exercises**: the global exercise list, with "Add" and a toggle to show archived exercises.
6. **Exercise**: the abstract exercise: name, metric toggles, default sets, archive. Also shows the global notes (editable) and a **Progress** button.
7. **Progress**: the plot for one exercise, with a list of past entries underneath. Two stacked charts (average weight, average reps),
   because their scales differ; sessions are evenly spaced along the x axis, labelled with their dates (at most ~5 labels, never overlapping).
   The open session's point is paler (in progress). Tapping a point or a history row selects that session: its point is highlighted in both
   charts, its history row too, and its values are shown between the charts and the history.
8. **Session types**: list and edit session types (rename, pick and order exercises). A type can only be deleted while no session uses it.
9. **Settings**: folder (shown, change), auto-end hours, backups to keep, Back up now, Restore, Export, Import, Delete all data.

## Decisions

- (2026-11-25) Weight and reps are recorded **per set**. The plot has **one point per session**: the average weight over the sets and the
  average reps per set, so it stays readable.
- (2026-11-25) If an exercise tracks weight only, the plot shows only the weight line. If it tracks reps only, only the reps line.
- (2026-11-25) Archived exercises keep their history and plot but don't appear in pickers.
- (2026-12-06) Each session type gets a color automatically (no setting): from a fixed palette of 8, picked by hashing the type's id,
  moving on to the next free color on a clash, with types handled in order of first use, so adding a type never changes existing colors.
- (2026-12-06) Buttons use emoji icons (⬇️ Decrease / 🟰 Keep / ⬆️ Increase, ➖/➕, ⬆️/⬇️ for ordering, …).
- (2026-12-06) Sets are listed as `20 kg × 8 | 21 kg × 10` (spaced pipe; a set never wraps), so values can't be misread across sets.
- (2026-12-06) Web UI in a Capacitor shell instead of native Views. SAF folder is the only storage; data split into several files with monthly session files;
  settings live in the folder. Metric changes hide/blank values instead of changing data. Number entry with −/+ buttons.

- (2026-12-10) Exercises may track neither weight nor reps (sets only). Ending a session and auto-end don't wait for the snapshot;
  deletes still wait for theirs (it is the safety net), but not for backup rotation.

## Out of scope for now

Cloud sync, multiple users, Play Store release, rest timers, units other than kg.
