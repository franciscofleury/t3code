import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { readSigning } from "./build-boards-apk.ts";

it.effect("names every missing signing setting", () =>
  Effect.gen(function* () {
    const error = yield* readSigning({}).pipe(Effect.flip);
    assert.strictEqual(error._tag, "BoardsApkError");
    for (const name of [
      "T3_BOARDS_KEYSTORE ",
      "T3_BOARDS_KEY_ALIAS",
      "T3_BOARDS_KEYSTORE_PASSWORD or T3_BOARDS_KEYSTORE_PASSWORD_FILE",
    ]) {
      assert.include(error.message, name);
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);
