const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const cloud = fs.readFileSync(
  path.join(__dirname, "..", "WebServer", "public", "cloud.js"), "utf8");
const helperStart = cloud.indexOf("  const firmwareChannels = [");
const helperEnd = cloud.indexOf("  async function getAccess()", helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart,
  "Firmware manifest and channel helpers are present");
const firmwareHelpers = cloud.slice(helperStart, helperEnd) +
  "\nthis.checkFirmwareUpdate = checkFirmwareUpdate;" +
  "\nthis.fetchFirmwareHistory = fetchFirmwareHistory;";

function setupFirmwareCheck(manifests) {
  const requested = [];
  const context = {
    URL,
    window: {location: {origin: "https://chiko.web.app"}},
    nativeFetch: async (url, options) => {
      const requestUrl = new URL(url);
      requested.push({url: String(url), options});
      const channel = requestUrl.pathname.split("/")[2];
      const isHistory = requestUrl.pathname.endsWith("/history.json");
      const configured = manifests[channel];
      const manifest = Array.isArray(configured) ? configured[0] : configured;
      const responseBody = isHistory
        ? (configured ? (Array.isArray(configured) ? configured : [configured]) : null)
        : manifest;
      const available = responseBody !== null && responseBody !== undefined;
      return {
        ok: available,
        status: available ? 200 : 404,
        json: async () => responseBody,
      };
    },
  };
  vm.runInNewContext(firmwareHelpers, context);
  return {
    check: context.checkFirmwareUpdate,
    history: context.fetchFirmwareHistory,
    requested,
  };
}

const releaseManifest = {
  target: "chiko_main",
  channel: "release",
  version: "r202612100001",
  binary: "r202612100001.bin",
  size: 1024,
  sha256: "a".repeat(64),
};
const betaManifest = {
  ...releaseManifest,
  channel: "beta",
  version: "b202612100002",
  binary: "b202612100002.bin",
};

test("developer mode reveals advanced robot controls in Settings", () => {
  const settings = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "settings.html"), "utf8");
  const developerScript = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "developer-settings.js"), "utf8");
  const profile = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "profile.html"), "utf8");
  assert.match(settings, /id="settings-firmware"/);
  assert.match(settings, /id="developer-settings-form" hidden/);
  assert.match(settings, /data-developer-option/);
  assert.doesNotMatch(settings, /Developer Portal/);
  assert.doesNotMatch(settings, /Developer options|Advanced options|Save advanced settings|Enable Developer mode/);
  assert.equal((settings.match(/class="setting-card"/g) || []).length, 5);
  assert.equal(fs.existsSync(path.join(__dirname, "..", "WebServer", "public", "developer.html")), false);
  assert.match(profile, /id="developer-mode-toggle"[^>]*type="checkbox"/);
  assert.doesNotMatch(profile, /href="\/developer"/);
  const profileScript = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "profile.js"), "utf8");
  assert.match(profileScript, /profile\.developerMode === true/);
  assert.match(profileScript, /profile\/developerMode`\)\.set\(enabled\)/);
  for (const field of [
    "robotName", "servoIdleSeconds", "maxJointSpeedDegreesPerSecond",
    "leftFootMaxAngle", "rightFootMaxAngle", "leftLegMaxAngle", "rightLegMaxAngle",
    "batteryMinVoltage", "timeZone",
    "powerButtonOffHoldSeconds", "powerButtonOnHoldSeconds",
    "powerButtonStopEnabled", "powerButtonSleepEnabled",
  ]) {
    assert.match(settings, new RegExp(`name="${field}"`), `Missing developer parameter ${field}`);
  }
  assert.match(settings, /id="firmware-channel" type="checkbox"/);
  assert.match(settings, /Allow beta versions/);
  assert.match(settings, /id="firmware-reflash"/);
  assert.match(settings, /id="firmware-reflash-version"/);
  assert.match(settings, /<h2><span data-ui-icon="settings"><\/span>Preferences<\/h2>/);
  assert.doesNotMatch(settings, /timezoneOffsetMinutes|daylightOffsetMinutes|UTC offset/);
  assert.match(developerScript, /Push \$\{firmwareCandidate\.channel\} firmware/);
  assert.match(developerScript, /force: "1"/);
  assert.match(developerScript, /\/api\/developer\/settings/);
  assert.match(developerScript, /\/api\/firmware\/install/);
  assert.match(developerScript, /profile\/developerMode`\)\.once\("value"\)/);
  assert.match(developerScript, /form\.hidden = false/);
  const cloudApi = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "cloud.js"), "utf8");
  assert.match(cloudApi, /const requireDeveloperAdmin = async \(\) => \{[\s\S]*?access\.role !== "admin"[\s\S]*?profile\/developerMode[\s\S]*?if \(!enabled\)/);
  assert.match(cloudApi, /path === "\/api\/developer\/settings" && method === "GET"[\s\S]*?await requireDeveloperAdmin\(\)/);
  assert.match(cloudApi, /path === "\/api\/firmware\/install" && method === "POST"[\s\S]*?await requireDeveloperAdmin\(\)[\s\S]*?form\.force === "1"/);
});

test("beta preference selects the newest beta or release manifest", async () => {
  const state = setupFirmwareCheck({release: releaseManifest, beta: betaManifest});
  const update = await state.check({firmwareVersion: "r202612090001"}, "beta");
  assert.equal(update.available, true);
  assert.equal(update.manifest.channel, "beta");
  assert.equal(state.requested.length, 2);
});

test("developer beta check targets the published beta channel only", async () => {
  const newerRelease = {...releaseManifest, version: "r202612120003"};
  const state = setupFirmwareCheck({release: newerRelease, beta: betaManifest});
  const update = await state.check({firmwareVersion: "b202612090001"}, "beta", "beta");
  assert.equal(update.available, true);
  assert.equal(update.manifest.channel, "beta");
  assert.equal(state.requested.length, 1);
  assert.match(state.requested[0].url, /\/firmware\/beta\/manifest\.json/);
});

test("developer beta check reports when no beta manifest is published", async () => {
  const state = setupFirmwareCheck({release: releaseManifest});
  const update = await state.check({firmwareVersion: "r202612090001"}, "beta", "beta");
  assert.equal(update.available, false);
  assert.equal(update.manifest, null);
});

test("release-only preference never requests beta firmware", async () => {
  const state = setupFirmwareCheck({release: releaseManifest, beta: betaManifest});
  const update = await state.check({firmwareVersion: "r202612090001"}, "release");
  assert.equal(update.available, true);
  assert.equal(update.manifest.channel, "release");
  assert.equal(state.requested.length, 1);
});

test("firmware check does not offer an older release", async () => {
  const state = setupFirmwareCheck({release: releaseManifest});
  const update = await state.check({firmwareVersion: "b202612110001"}, "release");
  assert.equal(update.available, false);
  assert.equal(update.manifest, null);
});

test("forced reflash allows only the latest firmware at the current version or newer", async () => {
  const state = setupFirmwareCheck({release: releaseManifest});
  const current = {firmwareVersion: releaseManifest.version};
  const ordinary = await state.check(current, "release", "release");
  assert.equal(ordinary.available, false);
  const reflash = await state.check(current, "release", "release", true);
  assert.equal(reflash.available, true);
  assert.equal(reflash.manifest.version, releaseManifest.version);

  const newer = await state.check(
    {firmwareVersion: "r202612090001"}, "release", "release", true);
  assert.equal(newer.available, true);
  const older = await state.check(
    {firmwareVersion: "r202612110001"}, "release", "release", true);
  assert.equal(older.available, false);
  await assert.rejects(
    state.check({firmwareVersion: "unavailable"}, "release", "release", true),
    /version is unavailable/);
});

test("firmware check rejects a manifest whose channel or hash is invalid", async () => {
  const invalid = {...releaseManifest, sha256: "not-a-hash"};
  const state = setupFirmwareCheck({release: invalid});
  await assert.rejects(
    state.check({firmwareVersion: "r202612090001"}, "release"),
    /manifest is invalid/);
});

test("firmware history validates and sorts retained alpha versions", async () => {
    const newest = {
      ...releaseManifest,
      channel: "alpha",
      version: "a202612120002",
      binary: "a202612120002.bin",
    };
    const older = {
      ...newest,
      version: "a202612100001",
      binary: "a202612100001.bin",
    };
    const state = setupFirmwareCheck({alpha: [older, newest]});
    const history = await state.history("alpha");
    assert.deepEqual(history.map((item) => item.version),
      ["a202612120002", "a202612100001"]);
    assert.match(state.requested[0].url, /\/firmware\/alpha\/history\.json/);
});

test("firmware history rejects more than five retained builds", async () => {
    const builds = Array.from({length: 6}, (_, index) => ({
      ...releaseManifest,
      channel: "alpha",
      version: `a20261212${String(index).padStart(4, "0")}`,
      binary: `a20261212${String(index).padStart(4, "0")}.bin`,
    }));
    const state = setupFirmwareCheck({alpha: builds});
    await assert.rejects(state.history("alpha"), /history is invalid/);
});
