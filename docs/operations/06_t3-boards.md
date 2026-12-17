# T3 Boards

Fork-only runbook for T3 Boards, this fork's Linux desktop build, used as the only T3 app on the default T3 home (`~/.t3`). [ADR 0001](../adr/0001-t3-boards-replaces-installed-t3.md) explains why. The order is build, sandbox check, install, then the one-time cutover. After that, each upstream merge repeats build, sandbox check and install.

The installed upstream AppImage (`~/.local/bin/T3-Code-x86_64.AppImage`) stays as the fallback. It cannot open a database T3 Boards has migrated, so only the backup gets you back to it.

## Build

From a checkout of the fork's integration branch:

```sh
cp -n .env.example .env   # keeps an existing .env; check it holds the production values
ldd --version | head -1   # the machine's glibc, e.g. 2.43
env -u T3CODE_DESKTOP_UPDATE_REPOSITORY -u GITHUB_REPOSITORY \
  T3CODE_GLIBC_BUILD_CEILING=2.43 \
  vp run dist:desktop:linux
```

- `.env` holds the production Clerk and relay identifiers, so T3 Connect is on ([T3 Connect setup](./02_connect-setup.md#public-application-configuration)).
- With no update repository, the packaged app has no `app-update.yml` and no update feed, however it is launched.
- `T3CODE_GLIBC_BUILD_CEILING` raises the glibc check to this machine's version. Release builds keep 2.39.

The AppImage is written to `release/T3-Code-<version>-x86_64.AppImage`. Prerequisites are in [Development](./00_development.md#linux-appimage-prerequisites).

## Sandbox check

Run this before every install. It proves the build over a copy of your data and cannot act on the outside world.

- No scheduled task, automation or workflow fires.
- No thread or provider session opens or resumes.
- No checkpoint, git ref or other write reaches a real repo.
- No outside identity, connection or desktop link is used.

Only reads are allowed: provider CLI health probes and `gh` reads for `/boards`. Launch, run the checks, quit. Nothing here writes to `~/.t3/userdata`, and the installed T3 keeps running.

### 1. Snapshot the database

Run from the checkout that built the AppImage. `VACUUM INTO` through a read-only connection gives a consistent copy. Never copy the live WAL database's files.

```sh
APPIMAGE="$PWD/release/T3-Code-<version>-x86_64.AppImage"
SB=$(mktemp -d -t t3-boards-sandbox.XXXXXX)
mkdir -p "$SB/home/userdata" "$SB/profile" "$SB/workflows" "$SB/xdg-data"
(cd apps/server && node -e '
const { DatabaseSync } = require("node:sqlite");
const [source, copy] = process.argv.slice(1);
new DatabaseSync(source, { readOnly: true }).prepare("VACUUM INTO ?").run(copy);
' "$HOME/.t3/userdata/statev2.sqlite" "$SB/home/userdata/statev2.sqlite")
```

### 2. Copy the rest, without identities

```sh
rsync -a \
  --exclude='statev2.sqlite*' --exclude='server-owner.sqlite*' --exclude=server-runtime.json \
  --exclude=environment-id --exclude=secrets/ --exclude=clerk/ --exclude=relay-clients/ \
  --exclude=connection-catalog.json --exclude=saved-environments.json \
  --exclude=desktop-settings.json --exclude=runtime/ --exclude=bin/ \
  --exclude=provider-processes/ --exclude=opencode-servers/ --exclude=device/ \
  --exclude=logs/ --exclude='cli-command-*' \
  "$HOME/.t3/userdata/" "$SB/home/userdata/"
touch "$SB/home/userdata/cli-command-first-launch"
```

The marker stops the first launch from adding `t3` to `PATH`.

### 3. Drop resumable threads

```sh
node apps/server/scripts/migrate-dev-db.ts --drop-resumable "$SB/home/userdata/statev2.sqlite"
```

This drops, in place, every thread family a starting server would resume, and refuses the live database. It does not run migrations: the app must migrate the copy itself. It worked on a 0.1.15 copy (migration 133) with a build at 147. If it fails on an older schema, stop. Do not migrate the copy to get past it.

### 4. Apply the guard

```sh
cat > "$SB/prepare.cjs" <<'EOF'
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const [dbPath, settingsPath] = process.argv.slice(2);

const db = new DatabaseSync(dbPath);
const emptied = db
  .prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND (
       name GLOB 'scheduled_task*' OR name GLOB 'workflow_*' OR name IN (
         'task_folders', 'pending_settle_scripts', 'orchestration_v2_effect_outbox',
         'orchestration_v2_thread_launch_workflows', 'provider_session_runtime',
         'peer_environment_links'))`,
  )
  .all()
  .map((row) => row.name);
db.exec("BEGIN");
for (const name of emptied) db.exec(`DELETE FROM "${name}"`);
db.exec(`
  UPDATE orchestration_v2_projection_threads
    SET payload_json = json_remove(payload_json, '$.limitRecovery')
    WHERE json_type(payload_json, '$.limitRecovery') IS NOT NULL;
  UPDATE orchestration_v2_projection_threads
    SET payload_json = json_remove(payload_json, '$.handoff')
    WHERE json_extract(payload_json, '$.handoff.state') IN ('pending', 'departing');
  UPDATE orchestration_v2_projection_threads
    SET payload_json = json_set(payload_json, '$.pullRequests', json((
      SELECT json_group_array(json(json_remove(value, '$.watch')) ORDER BY key)
      FROM json_each(payload_json, '$.pullRequests'))))
    WHERE json_type(payload_json, '$.pullRequests') = 'array';
  UPDATE projection_projects
    SET scripts_json = (
      SELECT json_group_array(json(value)) FROM json_each(scripts_json)
      WHERE json_extract(value, '$.runOnSettle') IS NOT 1)
    WHERE json_valid(scripts_json);
`);
db.exec("COMMIT");
const count = (table) => db.prepare(`SELECT count(*) AS n FROM "${table}"`).get().n;
console.log("emptied:", emptied.join(", "));
console.log("migration head:", db.prepare("SELECT MAX(migration_id) AS id FROM effect_sql_migrations").get().id);
console.log("runs:", count("orchestration_v2_projection_runs"), "provider sessions:", count("orchestration_v2_projection_provider_sessions"));

const noSettle = (scripts) => scripts && scripts.filter((script) => script.runOnSettle !== true);
const off = {
  defaultAutoPull: false,
  continueThreadsAfterServerUpdate: false,
  worktreeCleanup: { mode: "off" },
  sidebarAutoSettleOnMerge: false,
  sidebarAutoSettleAfterDays: null,
};
const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
Object.assign(settings, off, {
  workflowsEnabled: false,
  autoResumeLimitedThreads: false,
  snoozeLimitedThreads: false,
  worktreesDirectory: "",
  previousWorktreesDirectories: [],
  automaticGitFetchInterval: 0,
  backgroundActivity: {
    schemaVersion: 1,
    profile: "custom",
    baseProfile: "balanced",
    overrides: { automaticGitFetchInterval: 0 },
  },
  defaultProjectScripts: noSettle(settings.defaultProjectScripts) ?? [],
});
delete settings.projectAutoPullOverrides;
for (const [id, scripts] of Object.entries(settings.projectScriptOverrides ?? {})) {
  settings.projectScriptOverrides[id] = noSettle(scripts);
}
for (const overrides of Object.values(settings.projectSettingsOverrides ?? {})) {
  Object.assign(overrides, off);
  if (overrides.defaultProjectScripts) {
    overrides.defaultProjectScripts = noSettle(overrides.defaultProjectScripts);
  }
}
fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
EOF
node "$SB/prepare.cjs" "$SB/home/userdata/statev2.sqlite" "$SB/home/userdata/settings.json" | tee "$SB/before-counts.txt"
```

It empties the scheduler, webhook, workflow, task-folder, settle-script, effect outbox (which carries `checkpoint.capture`), thread-launch, provider-runtime and peer-link tables. It strips limit recovery, pending handoffs, PR watches and settle scripts. In settings it turns off workflows, limit auto-resume and snooze, auto-settle, continue-after-update, auto-pull, background fetch and worktree cleanup, globally and per project, and keeps the worktree root inside the sandbox. The printed migration head should be that of the app currently installed on `~/.t3`. Settle scripts declared in a repo's own T3 project file are not touched; they stay inert because auto-settle is off and you settle nothing during the run.

### 5. Record the outside world

```sh
node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1], { readOnly: true });
for (const { root } of db.prepare("SELECT DISTINCT workspace_root AS root FROM projection_projects WHERE deleted_at IS NULL").all()) console.log(root);
' "$SB/home/userdata/statev2.sqlite" > "$SB/repos.txt"
outside() {
  while read -r repo; do
    git -C "$repo" rev-parse --git-dir >/dev/null 2>&1 || continue
    echo "== $repo"
    git -C "$repo" for-each-ref --format='%(refname) %(objectname)' refs/t3 refs/heads
    git -C "$repo" --no-optional-locks status --porcelain
    git -C "$repo" worktree list --porcelain
  done < "$SB/repos.txt"
  ls -l --time-style=full-iso ~/.local/share/applications ~/.local/share/icons
  sha256sum ~/.local/share/applications/*.desktop ~/.local/share/icons/*.png ~/.local/bin/t3 ~/.t3/bin/t3 \
    ~/.t3/userdata/settings.json ~/.t3/userdata/desktop-settings.json ~/.t3/userdata/environment-id
  xdg-mime query default x-scheme-handler/t3code
}
outside > "$SB/before.txt" 2>&1
```

### 6. Launch

```sh
T3CODE_HOME="$SB/home" T3CODE_DESKTOP_PROFILE_DIR="$SB/profile" T3CODE_WORKFLOWS="$SB/workflows" \
XDG_DATA_HOME="$SB/xdg-data" \
T3CODE_DISABLE_AUTO_UPDATE=1 T3CODE_TELEMETRY_ENABLED=false DO_NOT_TRACK=1 \
  "$APPIMAGE" &
PID=$!
```

The profile directory gives the run its own Electron profile and single-instance lock, and stops the URL handler from registering `t3code://`. `XDG_DATA_HOME` is needed as well: before Electron is ready, the app rewrites its desktop entry and the entry's icon under `~/.local/share` whatever the profile directory says. Provider CLIs inherit it too, so one that keeps its sign-in under `XDG_DATA_HOME` may show as signed out in the sandbox.

### 7. Check

1. **Migration.** The app starts without a migration error in `$SB/home/userdata/logs/`. After quitting, the head printed in step 8 is the last entry in [`Migrations.ts`](../../apps/server/src/persistence/Migrations.ts).
2. **Data.** Your projects and threads are listed in the sidebar. Do not open a thread.
3. **Boards.** `/boards` loads. Drag no card.
4. **No update feed.** Settings shows updates unavailable, and the AppImage has no `app-update.yml`:

   ```sh
   (cd "$SB" && "$APPIMAGE" --appimage-extract >/dev/null && test ! -e squashfs-root/resources/app-update.yml && echo "no update feed")
   ```

5. **Connect.** Settings offers T3 Connect sign-in (do not sign in), and `grep -ac pk_live_ "$SB/squashfs-root/resources/app.asar"` is not 0 (`-a`, because the archive is binary).

Open no terminal and no thread. Quit from the app. If it hangs, send `kill $PID` (the AppImage runtime passes it to the app and its server), then confirm with `ss -H -ltnp` that the sandbox server's port is gone. Never stop a process found by name.

### 8. Confirm nothing leaked

```sh
outside > "$SB/after.txt" 2>&1
diff "$SB/before.txt" "$SB/after.txt"
node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1], { readOnly: true });
const one = (query) => Object.values(db.prepare(query).get())[0];
console.log("migration head:", one("SELECT MAX(migration_id) FROM effect_sql_migrations"));
for (const table of ["scheduled_tasks", "workflow_runs", "orchestration_v2_projection_runs", "orchestration_v2_projection_provider_sessions"])
  console.log(table, one(`SELECT count(*) FROM "${table}"`));
' "$SB/home/userdata/statev2.sqlite"
```

- No new `refs/t3` refs, commits or worktree changes from the run. Your real T3 keeps working meanwhile, so trace any difference before blaming the run.
- `~/.local/share/applications`, the `t3` launchers, the `~/.t3/userdata` files listed and the `t3code://` handler are unchanged.
- In the sandbox database, `scheduled_tasks` and `workflow_runs` are still empty, and the run and provider-session counts match `$SB/before-counts.txt`.

Then delete `$SB`.

## Install

```sh
install -m 755 "$APPIMAGE" ~/.local/bin/T3-Boards-x86_64.AppImage
```

The name has no version, so the launcher and link handler keep working across rebuilds. Copying the file starts nothing. The first time, continue with the cutover.

## One-time cutover

You do these steps yourself. An agent never writes to `~/.t3/userdata`.

1. **Quit the installed T3** fully, then confirm nothing owns the T3 home:

   ```sh
   (cd apps/server && node -e '
   const { DatabaseSync } = require("node:sqlite");
   const db = new DatabaseSync(`${process.env.HOME}/.t3/userdata/server-owner.sqlite`, { readOnly: true });
   try { db.prepare("SELECT count(*) FROM sqlite_master").get(); console.log("lock free"); }
   catch (error) { console.log("lock held:", error.message); }
   ')
   ```

   Continue only on `lock free`.

2. **Back up all of `userdata`**, database, WAL and `-shm` files included, named for the release it came from:

   ```sh
   release=$(cat ~/.t3/userdata/desktop-last-started-version)   # e.g. 0.1.15
   cp -a ~/.t3/userdata ~/.t3/userdata-backup-"$release"
   cp -a ~/.config/t3code-v2 ~/.config/t3code-v2-backup-"$release"   # the Electron profile T3 Boards takes over
   ```

3. **Retire the side-by-side launcher and its desktop entry**, and point the T3 launcher at T3 Boards:

   ```sh
   rm ~/.local/bin/t3-projects ~/.local/share/applications/t3code-projects.desktop
   sed -i "s|^Exec=.*|Exec=$HOME/.local/bin/T3-Boards-x86_64.AppImage %U|; /^X-AppImage-Version=/d" \
     ~/.local/share/applications/t3code.desktop
   ```

   `~/.local/bin/T3-Code-Projects-x86_64.AppImage` and `~/.local/share/icons/t3code-projects.png` can go too.

4. **Launch T3 Boards** from the launcher. It migrates `~/.t3/userdata` and takes over the `t3code://` handler and the `t3` command. Sign in to T3 Connect if asked, and open a `t3code://` link to confirm it lands in T3 Boards.

`~/.t3-fork` (the side-by-side app's home) is not migrated or deleted. Delete it by hand when you no longer need it.

## Rollback

Going back restores the backup. Everything done in T3 Boards since the cutover is lost: threads, projects, settings and sign-ins.

1. Quit T3 Boards and confirm the lock is free (cutover step 1).
2. Restore the backup, keeping T3 Boards' data aside:

   ```sh
   mv ~/.t3/userdata ~/.t3/userdata-boards-$(date +%Y%m%d)
   cp -a ~/.t3/userdata-backup-<release> ~/.t3/userdata
   mv ~/.config/t3code-v2 ~/.config/t3code-v2-boards-$(date +%Y%m%d)
   cp -a ~/.config/t3code-v2-backup-<release> ~/.config/t3code-v2
   sed -i "s|^Exec=.*|Exec=$HOME/.local/bin/T3-Code-x86_64.AppImage %U|" ~/.local/share/applications/t3code.desktop
   ```

3. Launch the fallback from the launcher. It takes the handler and `t3` command back. Without the restore it would refuse the migrated database as newer than itself.

## Rebuild after merging upstream

1. Merge `upstream/main` (pingdotgg/t3code) into the fork's integration branch.
2. [Build](#build) and run the [sandbox check](#sandbox-check). The migration now starts from the installed T3 Boards' head.
3. Quit T3 Boards, confirm the lock is free, and keep the previous build with its data. The new build migrates forward, so these are the way back to it:

   ```sh
   old=$(cat ~/.t3/userdata/desktop-last-started-version)
   cp -a ~/.t3/userdata ~/.t3/userdata-backup-boards-"$old"
   cp -a ~/.config/t3code-v2 ~/.config/t3code-v2-backup-boards-"$old"
   cp ~/.local/bin/T3-Boards-x86_64.AppImage ~/.local/bin/T3-Boards-"$old"-x86_64.AppImage
   ```

4. [Install](#install) over the same path and launch.

To go back to the previous build, follow [Rollback](#rollback) with the `-boards-<old version>` backups, and point the launcher at `T3-Boards-<old version>-x86_64.AppImage` instead of the upstream fallback.

## Android APK

T3 Boards for Android is a sideloaded release APK (arm64-v8a) with its own package id, so it installs beside T3 Code from the Play Store. It pairs directly with a desktop or server by pairing link or QR over LAN or Tailscale; it has no T3 Connect, push, app links or over-the-air updates.

It needs the Android SDK (`ANDROID_HOME`, default `~/Android/Sdk`), a JDK 17-21 in `JAVA_HOME`, and a release keystore outside the repo. Create the keystore once:

```sh
mkdir -p ~/.t3-boards && chmod 700 ~/.t3-boards
keytool -genkeypair -keystore ~/.t3-boards/android-release.jks -alias t3boards \
  -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=T3 Boards"
# then write the password, alone, to ~/.t3-boards/keystore-password and chmod 600 it
```

Back up the keystore and its password. Android only updates an installed app with an APK signed by the same key: without them, the next build must be installed fresh, losing its pairings and preferences.

Build:

```sh
JAVA_HOME=~/.local/share/jdk-21 \
T3_BOARDS_KEYSTORE=~/.t3-boards/android-release.jks \
T3_BOARDS_KEY_ALIAS=t3boards \
T3_BOARDS_KEYSTORE_PASSWORD_FILE=~/.t3-boards/keystore-password \
  vp run mobile:boards-apk
```

`T3_BOARDS_KEYSTORE_PASSWORD` can replace the password file. The store and key passwords must be the same. The APK is written to `release/t3-boards-<versionName>.apk`, where `versionName` is the app version plus the commit's short SHA and `versionCode` is the commit count of `HEAD`. A build from a later commit of the same branch therefore installs over the previous one and keeps its data; one from a commit with fewer commits is a downgrade Android refuses. Copy the APK to the phone (USB, Tailscale share or a cloud drive) and open it, or `adb install -r` it.
