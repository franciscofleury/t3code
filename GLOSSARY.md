# T3 Code — Issues and Project Boards

Vocabulary for browsing and managing tracker issues, change requests, and planning boards alongside coding threads. Core workspace and orchestration terms live in `docs/internals/00_glossary.md`.

## Language

**T3 Boards**:
This fork's own build of T3 Code with project boards added: on desktop it is used in place of the upstream release over the same T3 home and data; on Android it installs beside the upstream app and pairs directly with a T3 Boards server.
_Avoid_: T3 Code (Projects), fork app, boards app

**Project board**:
A planning board hosted on a git forge (such as a GitHub Project) that organizes issues, pull requests, and draft items across status columns and iterations.
_Avoid_: Kanban workspace, sprint board

**Board item**:
One entry placed on a project board — an issue, a pull request, a draft note, or a redacted entry the viewer cannot read — carrying field values such as status and iteration.
_Avoid_: Ticket card, board row

**Status column**:
The group of board items that share one value of a project board's status field; items without a value form a "No status" column ahead of the rest.
_Avoid_: Lane, swimlane, bucket

**Right panel**:
The side tab strip beside a thread, issue list, pull request list, or project board that displays detail surfaces (such as an issue or pull request) without leaving the primary view.
_Avoid_: Right tab, drawer, inspector modal

**Project lending**:
Reading an issue or pull request outside a workspace's registered projects through another registered project on the same host, granting read-only tracker access while preserving board field edits.
_Avoid_: Guest project, anonymous read
