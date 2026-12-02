# PBK Ava Desktop

Privacy-safe Electron wrapper for PBK Command Center. It loads the live dashboard, adds a system tray menu, and maps `CommandOrControl+Shift+A` to the existing Ava voice panel.

## What It Does

- Opens the PBK dashboard in a native desktop window.
- Adds tray actions for `Open Dashboard`, `Start Voice`, `Stop Voice`, and `Quit`.
- Sends `pbk-desktop-start-voice` and `pbk-desktop-stop-voice` events into the dashboard.
- Reuses the dashboard's existing browser mic flow, Deepgram stream session, approval guardrails, and ElevenLabs TTS endpoint when enabled.

## What It Does Not Do Yet

- It does not run wake-word detection.
- It does not always listen in the background.
- It does not bypass browser microphone permission prompts.

## Ava-to-Codex pilot

In Ava Chat, start with `Build with Codex:` and describe the requested PBK
change and how to check it. Review the exact brief in the approval queue.
Once approved and connected, the desktop builds against its current
`origin/main` reference in a dedicated detached worktree. Ava Chat shows the
result and the worktree path for review. A successful runner exit means the
changes are ready to inspect. Read the reported test results before release.

The bridge needs Postgres, `PBK_CODEX_SIDECAR_ID`, and
`PBK_CODEX_BUILD_SECRET`. The desktop needs the same secret, a matching
`PBK_SIDECAR_ID`, its existing sidecar authentication, and absolute paths for
`PBK_CODEX_REPOSITORY`, `PBK_CODEX_EXECUTABLE`, and `PBK_CODEX_JOBS`. Use a
separate, local jobs directory and a signed-in Codex CLI. Use a randomly
generated shared secret of at least 32 characters and keep it out of Git.
Codex pilot mode limits this connection to build, ping, and status.

Decline an approval to stop the job before dispatch. To stop a running build,
create an empty `cancel` file beside its `worktree` folder under
`PBK_CODEX_JOBS`. The runner also stops at 10 minutes. Review the worktree and
`result.txt` on the desktop if the connection is lost or Ava remains on
“Handed off.” An ambiguous dispatch is kept for inspection. Use a new
approval only after checking the original run. Review edits with
`git status --short` and `git diff HEAD` in the worktree, including any
untracked files from the status listing.

- It does not bypass PBK approval mode or provider-write safeguards.

## Run Locally

```powershell
cd "C:\Users\Dell\Documents\New project 2\PbkDesign-main\electron-desktop"
npm install
npm start
```

## Build Installer

```powershell
cd "C:\Users\Dell\Documents\New project 2\PbkDesign-main"
npm run desktop:dist
```

The packaged app is written to `electron-desktop/dist`.

Optional environment values:

```powershell
$env:PBK_DESKTOP_DASHBOARD_URL="https://pbkcommandcenter.netlify.app"
$env:PBK_DESKTOP_HOTKEY="CommandOrControl+Shift+A"
```

## Next Controlled Upgrade

Wake word support should be added as a separate privacy review because it changes Ava from push-to-talk to continuous listening.
