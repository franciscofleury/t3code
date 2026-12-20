#!/usr/bin/env node
// Builds the signed T3 Boards release APK (arm64-v8a) into release/t3-boards-<versionName>.apk.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { androidSdk, prebuildAndroid } from "./mobile-native-client.ts";

export class BoardsApkError extends Schema.TaggedError<BoardsApkError>()("BoardsApkError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

const decodeExpoConfig = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
);

const SUPPORTED_JDKS = { min: 17, max: 21 };
const ABI = "arm64-v8a";

const run = Effect.fn("boardsApk.run")(function* (
  program: string,
  args: ReadonlyArray<string>,
  options: { cwd: string; env: Record<string, string | undefined>; inherit?: boolean },
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const spawn = yield* resolveSpawnCommand(program, [...args]);
  const child = yield* spawner.spawn(
    ChildProcess.make(spawn.command, spawn.args, {
      shell: spawn.shell,
      cwd: options.cwd,
      env: options.env,
      stdin: "ignore",
      stdout: options.inherit ? "inherit" : "pipe",
      stderr: options.inherit ? "inherit" : "pipe",
    }),
  );
  const text = <E>(stream: Stream.Stream<Uint8Array, E>) =>
    stream.pipe(Stream.decodeText(), Stream.mkString);
  const [stdout, stderr, code] = yield* Effect.all(
    options.inherit
      ? [Effect.succeed(""), Effect.succeed(""), child.exitCode]
      : [text(child.stdout), text(child.stderr), child.exitCode],
    { concurrency: "unbounded" },
  );
  if (code !== 0)
    return yield* new BoardsApkError({
      message: `${program} ${args[0] ?? ""} failed (${code})${stderr ? `:\n${stderr}` : "."}`,
    });
  return { stdout: stdout.trim(), stderr: stderr.trim() };
}, Effect.scoped);

/** Keystore path, alias and password; the password may come from a file so it stays out of shell history. */
export const readSigning = Effect.fn("boardsApk.readSigning")(function* (
  environment: Record<string, string | undefined>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const keystore = environment.T3_BOARDS_KEYSTORE?.trim();
  const alias = environment.T3_BOARDS_KEY_ALIAS?.trim();
  const passwordFile = environment.T3_BOARDS_KEYSTORE_PASSWORD_FILE?.trim();
  const password = passwordFile
    ? yield* fs.readFileString(passwordFile).pipe(
        Effect.map((value) => value.replace(/\r?\n$/, "")),
        Effect.mapError(
          (cause) =>
            new BoardsApkError({
              message: `T3_BOARDS_KEYSTORE_PASSWORD_FILE (${passwordFile}) cannot be read.`,
              cause,
            }),
        ),
      )
    : environment.T3_BOARDS_KEYSTORE_PASSWORD;
  const missing = [
    !keystore && "T3_BOARDS_KEYSTORE (path to the .jks keystore)",
    !alias && "T3_BOARDS_KEY_ALIAS (key alias in the keystore)",
    !password && "T3_BOARDS_KEYSTORE_PASSWORD or T3_BOARDS_KEYSTORE_PASSWORD_FILE",
  ].filter(Boolean);
  if (missing.length > 0 || !keystore || !alias || !password)
    return yield* new BoardsApkError({
      message: `Signing settings are missing:\n  ${missing.join("\n  ")}\nSee docs/operations/06_t3-boards.md#android-apk.`,
    });
  const keystorePath = path.resolve(keystore);
  if (!(yield* fs.exists(keystorePath)))
    return yield* new BoardsApkError({
      message: `T3_BOARDS_KEYSTORE points to ${keystorePath}, which does not exist.`,
    });
  return { keystore: keystorePath, alias, password };
});

const requireJdk = Effect.fn("boardsApk.requireJdk")(function* (
  environment: Record<string, string | undefined>,
  cwd: string,
) {
  const path = yield* Path.Path;
  const javaHome = environment.JAVA_HOME?.trim();
  const java = javaHome ? path.join(javaHome, "bin", "java") : "java";
  const where = javaHome ? `JAVA_HOME (${javaHome})` : "java on PATH";
  const advice = `Set JAVA_HOME to a JDK ${SUPPORTED_JDKS.min}-${SUPPORTED_JDKS.max}.`;
  const { stderr } = yield* run(java, ["-version"], { cwd, env: environment }).pipe(
    Effect.mapError(
      (cause) => new BoardsApkError({ message: `No JDK found at ${where}. ${advice}`, cause }),
    ),
  );
  const major = Number(/version "(\d+)/.exec(stderr)?.[1]);
  if (!(major >= SUPPORTED_JDKS.min && major <= SUPPORTED_JDKS.max))
    return yield* new BoardsApkError({
      message: `${where} is JDK ${major || "of an unknown version"}. ${advice}`,
    });
});

export const buildBoardsApk = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repo = path.resolve(import.meta.dirname, "..");
  const mobile = path.join(repo, "apps/mobile");
  const android = path.join(mobile, "android");
  const environment = yield* HostProcess.Environment;

  const signing = yield* readSigning(environment);
  const sdk = yield* androidSdk;
  if (!sdk)
    return yield* new BoardsApkError({
      message:
        "Android SDK not found. Set ANDROID_HOME to an SDK with platform-tools (default: ~/Android/Sdk).",
    });
  yield* requireJdk(environment, repo);

  const git = (args: ReadonlyArray<string>) =>
    run("git", args, { cwd: repo, env: environment }).pipe(Effect.map((result) => result.stdout));
  const versionCode = yield* git(["rev-list", "--count", "HEAD"]);
  const sha = yield* git(["rev-parse", "--short", "HEAD"]);
  const buildEnv = {
    ...environment,
    ANDROID_HOME: sdk,
    APP_VARIANT: "boards",
    CI: "1",
    EXPO_NO_GIT_STATUS: "1",
  };
  const config = yield* run("vp", ["exec", "expo", "config", "--type", "public", "--json"], {
    cwd: mobile,
    env: buildEnv,
  });
  const { version: appVersion } = yield* decodeExpoConfig(config.stdout).pipe(
    Effect.mapError(
      (cause) => new BoardsApkError({ message: "expo config did not return a version.", cause }),
    ),
  );
  const versionName = `${appVersion}-${sha}`;
  yield* Console.error(`Building T3 Boards ${versionName} (versionCode ${versionCode}).`);

  yield* prebuildAndroid(
    mobile,
    run("vp", ["exec", "expo", "prebuild", "--clean", "--platform", "android", "--no-install"], {
      cwd: mobile,
      env: buildEnv,
      inherit: true,
    }),
  );
  yield* run(
    path.join(android, "gradlew"),
    [
      "app:assembleRelease",
      "--no-daemon",
      // Release lint dominates a local build; the production EAS profile skips it too.
      "-x",
      "lintVitalAnalyzeRelease",
      "-x",
      "lintVitalRelease",
      // Keeps the build inside a 16 GB machine: no separate Kotlin daemon, bounded workers and heap.
      "--max-workers=4",
      "-Dorg.gradle.jvmargs=-Xmx3g -XX:MaxMetaspaceSize=1g",
      "-Pkotlin.compiler.execution.strategy=in-process",
      `-PreactNativeArchitectures=${ABI}`,
      `-Pt3BoardsVersionCode=${versionCode}`,
      `-Pt3BoardsVersionName=${versionName}`,
    ],
    {
      cwd: android,
      inherit: true,
      env: {
        ...buildEnv,
        T3_BOARDS_KEYSTORE: signing.keystore,
        T3_BOARDS_KEY_ALIAS: signing.alias,
        T3_BOARDS_KEYSTORE_PASSWORD: signing.password,
      },
    },
  );

  const output = path.join(repo, "release", `t3-boards-${versionName}.apk`);
  yield* fs.makeDirectory(path.dirname(output), { recursive: true });
  yield* fs.copyFile(path.join(android, "app/build/outputs/apk/release/app-release.apk"), output);
  const { size } = yield* fs.stat(output);
  yield* Console.log(`${output} (${(Number(size) / 1024 / 1024).toFixed(1)} MiB)`);
});

const command = Command.make("build-boards-apk", {}, () => buildBoardsApk).pipe(
  Command.withDescription(
    "Build the signed T3 Boards release APK into release/. Reads T3_BOARDS_KEYSTORE, T3_BOARDS_KEY_ALIAS and T3_BOARDS_KEYSTORE_PASSWORD[_FILE].",
  ),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
