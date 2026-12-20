#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a committed GT catalog drifts from the source: `gt generate --check` would write a
// different en.json, a locale catalog's keys differ from en.json, or a catalog repeats a key (JSON
// parsers silently keep the last one). Needs no GT credentials or network.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const APPS = ["apps/web", "apps/mobile", "apps/desktop"];
const root = NodePath.resolve(import.meta.dirname, "..");
let failed = false;

function findDuplicateKeys(json: string): string[] {
  const duplicates: string[] = [];
  const objects: Array<Set<string> | null> = [];
  let expectKey = false;
  let i = 0;
  while (i < json.length) {
    const char = json[i];
    if (char === "{") {
      objects.push(new Set());
      expectKey = true;
    } else if (char === "[") {
      objects.push(null);
    } else if (char === "}" || char === "]") {
      objects.pop();
    } else if (char === ",") {
      expectKey = objects.at(-1) instanceof Set;
    } else if (char === '"') {
      let end = i + 1;
      while (json[end] !== '"') end += json[end] === "\\" ? 2 : 1;
      if (expectKey) {
        const key = JSON.parse(json.slice(i, end + 1)) as string;
        const keys = objects.at(-1);
        if (keys?.has(key)) duplicates.push(key);
        keys?.add(key);
        expectKey = false;
      }
      i = end;
    }
    i += 1;
  }
  return duplicates;
}

for (const app of APPS) {
  const catalogs = NodePath.join(root, app, "src/i18n/translations");
  for (const file of NodeFS.readdirSync(catalogs).filter((name) => name.endsWith(".json"))) {
    const duplicates = findDuplicateKeys(
      NodeFS.readFileSync(NodePath.join(catalogs, file), "utf8"),
    );
    if (duplicates.length > 0) {
      failed = true;
      console.error(
        `${app}/src/i18n/translations/${file}: duplicate keys ${duplicates.join(", ")}`,
      );
    }
  }
  // The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
  const gt = NodeChildProcess.spawnSync(
    process.execPath,
    ["node_modules/gt/bin/main.js", "generate", "--check"],
    { cwd: NodePath.join(root, app), encoding: "utf8" },
  );
  if (gt.status !== 0) {
    failed = true;
    console.error(`${app}: catalogs are out of date\n${gt.stdout}${gt.stderr}`);
  }
}

if (failed) {
  console.error(
    "\nRun `vp run i18n:generate` in the app, then translate any new keys in every locale catalog.",
  );
  process.exitCode = 1;
} else {
  console.log(`i18n catalogs match the source in ${APPS.join(", ")}.`);
}
