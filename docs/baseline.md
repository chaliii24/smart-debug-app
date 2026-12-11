# Project import and baseline

This guide explains how SmartDebug imports a project, captures the original code and measures
later changes. All of it runs locally. No source code, snapshot, analysis result or generated
fix leaves the computer.

## 1. Import

Two ways to add a project:

| Method | Steps |
| --- | --- |
| Local folder | Sidebar **+** > choose the folder > **Add project** |
| ZIP archive | Sidebar **+** > **Import ZIP** > choose a `.zip` file |

The ZIP is read in memory by `electron/zip.js` and written below
`%APPDATA%\SmartDebug\imports\<uuid>\`. The reader:

- supports stored and deflated entries and rejects encrypted archives;
- rejects absolute paths, `..` segments and entries outside the import folder (zip-slip);
- skips `node_modules`, `.git`, `dist`, `build`, `release`, `out`, `coverage`, `.next`,
  `.nuxt`, `.output`, `.cache`, `.vite`, `.turbo`, `.parcel-cache`, `vendor`, `__pycache__`,
  virtual environments, dot folders and `__MACOSX`;
- limits archives to 20,000 entries, 512 MB total and 32 MB per file.

If the archive has one top-level folder, that folder becomes the project root.

## 2. Initial baseline analysis

Right after the import, before any watcher starts, `ProjectIntelligence.importProject()`:

1. reads every non-ignored text file (up to 2,000 files, 1 MB each) and hashes it with SHA-256;
2. builds a knowledge map with `electron/knowledge.js`;
3. runs the existing static analyzers (`analyzeProject`) for errors and warnings;
4. writes an immutable baseline version;
5. saves the working state and an empty change set.

The knowledge map contains:

- the directory structure and a description for each file;
- functions, methods, classes and React components with line numbers;
- imports and resolved links between project files;
- external packages and the `package.json` configuration;
- entry points (`package.json` main, HTML entry, `src/main.*`, `src/App.*`, server files);
- database tables and columns from `.sql` and Prisma schemas, plus SQL statements found in code;
- test files and configuration files;
- the important exported business logic.

JavaScript, TypeScript, JSX and TSX use the TypeScript parser that ships with the project.
HTML, CSS, SQL and configuration files use small local detectors.

### Optional local AI descriptions

The Baseline page has **Describe with local AI** in the Knowledge map tab. It sends up to six
important files to the local Ollama endpoint on `127.0.0.1:11434` and asks for one sentence per
file. The result is stored in `ai-knowledge.json` beside the baseline. The baseline and the
knowledge map are not modified. The button is optional and the feature works without Ollama.

## 3. Baseline storage

```
%APPDATA%\SmartDebug\baselines\<projectId>\
├─ index.json                        version list (newest first, last 40 kept)
├─ working.json                      hashes of the last known state
├─ changes.json                      latest change summary for the dashboard
├─ ai-knowledge.json                 optional local-AI descriptions
└─ versions\<versionId>\
   ├─ manifest.json                  id, label, date, file hashes, diagnostics summary
   ├─ knowledge.json                 full knowledge map
   └─ files\<relative path>          original file contents
```

Rules:

- A version folder is written once. Nothing in the app edits it.
- A new baseline gets a new ID. The first baseline is kept for the life of the project.
- The manifest records the import date, the project structure, file hashes and the diagnostics
  that existed at that moment. Initial diagnostics are separate from later diagnostics.
- The first scan after import creates the first baseline if it is missing. This covers projects
  added before this feature existed.

## 4. Change monitoring

SmartDebug keeps two separate references:

1. **The original baseline** — the immutable version captured at import. It answers: did this
   error already exist in the uploaded project? The `originalVersionId` in `index.json` is
   written once and never changes, even when you approve a new baseline.
2. **The latest known version** — `working.json`. It holds the file hashes and the findings
   from the last completed analysis. It changes on every scan and answers: is this error new
   since the last check?

Approved baselines form a third, optional history for viewing and restoring. They do not
replace the original reference used for error origin.

When the watcher reports a saved file, `handleFileEvent()` analyses that file and then
`ProjectIntelligence.afterAnalysis()` compares the current project with both references:

- against the latest known version it reports added, modified and deleted files, plus findings
  that are new since the last check (`newSincePrevious`);
- against the original baseline it reports what changed since import and marks each finding
  `Pre-existing` or `Introduced`.

For each changed file the manifest gives added and removed line numbers (using the `diff`
package) and up to 20 first hunks. The knowledge map is used to list functions whose lines
overlap the change.

Diagnostics are matched with the original baseline by file, rule and description:

- a finding that also existed in the original baseline is **Pre-existing**;
- a finding that is absent from the original baseline is **Introduced**;
- a baseline finding that is gone now is **Fixed**;
- an error introduced in a file that had no baseline error is listed as a **possible
  regression**.

A modified file with no new findings is not an error. The UI shows it as a normal change.

## 5. Diagnostic reports

Every diagnostic detail can include:

- the changed line numbers;
- the original code from the baseline and the current code around the finding;
- a likely cause;
- related files from the knowledge map;
- the suggested corrected code and the confidence level;
- whether the issue is pre-existing or introduced.

Background reports now include a `baseline` object and a `changes` object (added, modified and
deleted files; introduced, pre-existing and fixed findings; new errors; possible regressions).
Report findings carry an `origin` field.

## 6. Baseline management

| Control | Action |
| --- | --- |
| Baseline > Baseline | View the current baseline, its date, file count and knowledge summary |
| Baseline > Knowledge map | Search files and descriptions; add local-AI descriptions |
| Baseline > Changes > Compare now | Recompute the difference against the baseline |
| Baseline > Version history > View | Read a version manifest and its stored file hashes |
| Baseline > Version history > Restore | Restore a snapshot after explicit confirmation |
| Baseline > Changes > New baseline | Establish a new baseline after explicit approval |

## 7. Restore and write safety

- Restore never edits or deletes the baseline it restores from.
- Before writing, every current file that will change is copied to
  `%APPDATA%\SmartDebug\backups\restore\<projectId>\<timestamp>\`.
- Only files in the snapshot are written. Files added after the snapshot are kept.
- Paths are checked to stay inside the project folder.
- Applying a generated fix still requires approval, still writes a timestamped backup, and is
  still refused if the file changed after the patch was created (`originalHash` check).

## 8. Privacy

- No cloud AI, external code upload, telemetry or external API request is used.
- The only optional network call is to the local Ollama endpoint on `127.0.0.1:11434`.
- Imported archives, snapshots, knowledge maps and generated fixes stay in the SmartDebug
  user-data folder.
- Removing a project from SmartDebug does not delete its files on disk. Baseline data remains
  under `baselines\<projectId>` so the history is not lost silently.

## 9. Tests

```bash
npm run test:baseline
```

The suite covers ZIP extraction (including zip-slip, `node_modules`, `.git` and `dist`), the
knowledge map, baseline immutability, change detection, introduced/pre-existing classification,
original-code context, line diffs, guarded restore with backup, new baseline approval and the
absence of network calls in these modules.
