import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";
import { afterEach, expect, it, vi } from "vite-plus/test";

import appleAppSiteAssociation from "../web/public/.well-known/apple-app-site-association.json";
import assetLinks from "../web/public/.well-known/assetlinks.json";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  // app.config assigns this onto process.env, where an undefined value becomes "undefined".
  loadRepoEnv: () =>
    Object.fromEntries(
      [
        "APP_VARIANT",
        "T3CODE_RELAY_URL",
        "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY",
        "EXPO_PUBLIC_CLERK_JWT_TEMPLATE",
        "EXPO_PUBLIC_CLERK_GOOGLE_ANDROID_CLIENT_ID",
        "T3CODE_ANDROID_GOOGLE_SERVICES_FILE",
      ].flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]])),
    ),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, production, or boards.",
  );
});

it.each([
  [undefined, "com.t3tools.t3code"],
  ["production", "com.t3tools.t3code"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  // Copied thread links open this app only while app.t3.codes lists it.
  const host = new URL(DEFAULT_HOSTED_APP_URL).host;
  expect(config.ios?.associatedDomains).toContain(`applinks:${host}`);
  expect(appleAppSiteAssociation.applinks.details[0]?.appIDs).toContain(
    `${config.ios?.appleTeamId}.${identifier}`,
  );
  expect(config.android?.intentFilters?.[0]?.data).toEqual([
    { scheme: "https", host, pathPrefix: "/threads/" },
  ]);
  expect(assetLinks.map((link) => link.target.package_name)).toContain(identifier);
});

function pluginNames(config: Awaited<ReturnType<typeof loadConfig>>) {
  return (config.plugins ?? []).map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin));
}

it("builds T3 Boards without T3 Connect, push, app links or updates", async () => {
  // A .env with production cloud values must not leak into the boards build.
  vi.stubEnv("T3CODE_RELAY_URL", "https://relay.example.com");
  vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_live_example");
  vi.stubEnv("EXPO_PUBLIC_CLERK_JWT_TEMPLATE", "relay");
  vi.stubEnv("EXPO_PUBLIC_CLERK_GOOGLE_ANDROID_CLIENT_ID", "android-client");
  vi.stubEnv("T3CODE_ANDROID_GOOGLE_SERVICES_FILE", "./google-services.json");
  const config = await loadConfig("boards");

  expect(config.name).toBe("T3 Boards");
  expect(config.android?.package).toBe("com.franciscofleury.t3boards");
  expect(config.scheme).toBe("t3boards");
  expect(config.android?.icon).toBe("./assets/boards/icon.png");
  expect(config.android?.adaptiveIcon?.foregroundImage).toBe(
    "./assets/boards/android-icon-foreground.png",
  );

  expect(pluginNames(config)).not.toContain("@clerk/expo");
  expect(pluginNames(config)).not.toContain("expo-notifications");
  expect(config.extra?.clerk).toEqual({ publishableKey: null, jwtTemplate: null });
  expect(config.extra?.relay).toEqual({ url: null });
  expect(config.extra?.EXPO_PUBLIC_CLERK_GOOGLE_ANDROID_CLIENT_ID).toBeUndefined();
  expect(config.android?.intentFilters ?? []).toEqual([]);
  expect(config.android?.googleServicesFile).toBeUndefined();
  expect(config.updates).toEqual({ enabled: false });
});

it("keeps T3 Connect, push, app links and updates for the T3 Code variants", async () => {
  vi.stubEnv("T3CODE_RELAY_URL", "https://relay.example.com");
  vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_live_example");
  vi.stubEnv("T3CODE_ANDROID_GOOGLE_SERVICES_FILE", "./google-services.json");
  const config = await loadConfig("production");

  expect(pluginNames(config)).toEqual(
    expect.arrayContaining(["@clerk/expo", "expo-notifications"]),
  );
  expect(config.extra?.clerk?.publishableKey).toBe("pk_live_example");
  expect(config.updates?.enabled).toBe(true);
  expect(config.android?.icon).not.toContain("boards");
  expect(config.android?.googleServicesFile).toBe("./google-services.json");
});
