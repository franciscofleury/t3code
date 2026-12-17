# T3 Boards replaces the installed T3 Code on the shared T3 home

This decision covers the desktop build. T3 Boards on desktop (this fork's build, with project boards) is the only T3 Code desktop app in daily use and runs on the default T3 home, `~/.t3`, so threads, projects, settings and the T3 Connect account are the same data as before. It does not run beside the installed release with a home of its own. The installed upstream release stays only as a fallback, and opening it needs a backup taken before T3 Boards first starts.

The Android app is a separate install with its own package ID, beside the upstream app. It keeps no T3 home of its own; it pairs with a T3 Boards server, so its data is that server's.

## Considered Options

- **Take turns on one home.** The ownership lock already lets only one server own a T3 home at a time. But the fork follows upstream `main`, whose schema is ahead of the installed release, and the database only migrates forward. This would mean building every fork release from the matching release tag.
- **Boards as a client of the installed server.** T3 Boards keeps its own home for boards and pairs with the installed T3's server for threads. This splits settings and accounts across two environments, and the installed server lacks the boards RPCs.

## Consequences

- The first launch of T3 Boards migrates `~/.t3/userdata` to the fork's schema. The fallback release cannot open that database, so rollback means restoring the backup and losing what was done since.
- T3 Boards takes over the stock desktop entry, `t3code://` links and Electron profile. Local builds have no update feed, so it never auto-updates to upstream; you update it by merging upstream and rebuilding.
- `T3CODE_DESKTOP_PROFILE_DIR` stays, but only for sandboxed checks of a new build before it replaces the app. It gives the test run its own Electron profile and single-instance lock, and stops `t3code://` registration; the sandbox also redirects `XDG_DATA_HOME`, since the app rewrites its desktop entry and icon before it reads the profile setting. The everyday T3 Boards launch never sets it.
