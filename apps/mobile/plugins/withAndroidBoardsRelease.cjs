const { withAppBuildGradle } = require("expo/config-plugins");

const MARKER = "// T3 Boards release signing and versioning; added by withAndroidBoardsRelease.";

// scripts/build-boards-apk.ts passes the version as Gradle properties and the signing settings as
// environment variables, so the keystore password never reaches a file or a command line.
const BLOCK = `
${MARKER}
android {
    def boardsVersionCode = findProperty("t3BoardsVersionCode")
    if (boardsVersionCode) {
        defaultConfig.versionCode = boardsVersionCode as Integer
        defaultConfig.versionName = findProperty("t3BoardsVersionName")
    }
    def boardsKeystore = System.getenv("T3_BOARDS_KEYSTORE")
    if (boardsKeystore) {
        signingConfigs {
            t3Boards {
                storeFile file(boardsKeystore)
                storePassword System.getenv("T3_BOARDS_KEYSTORE_PASSWORD")
                keyAlias System.getenv("T3_BOARDS_KEY_ALIAS")
                keyPassword System.getenv("T3_BOARDS_KEYSTORE_PASSWORD")
            }
        }
        buildTypes.release.signingConfig = signingConfigs.t3Boards
    }
}
`;

module.exports = function withAndroidBoardsRelease(config) {
  return withAppBuildGradle(config, (nextConfig) => {
    if (!nextConfig.modResults.contents.includes(MARKER)) {
      nextConfig.modResults.contents += BLOCK;
    }
    return nextConfig;
  });
};
