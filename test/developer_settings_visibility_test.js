const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function element() {
  return {
    hidden: false,
    disabled: false,
    checked: false,
    value: "",
    textContent: "",
    handlers: {},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    replaceChildren(...children) { this.children = children; },
  };
}

async function loadSettings(developerMode) {
  const form = element();
  form.hidden = true;
  form.elements = {};
  for (const name of [
    "robotName", "servoIdleSeconds", "maxJointSpeedDegreesPerSecond",
    "batteryMinVoltage", "timeZone",
    "powerButtonOffHoldSeconds", "powerButtonOnHoldSeconds",
    "leftFootMaxAngle", "rightFootMaxAngle", "leftLegMaxAngle", "rightLegMaxAngle",
    "powerButtonStopEnabled", "powerButtonSleepEnabled",
  ]) {
    form.elements[name] = element();
  }
  const ids = [
    "developer-access-status", "developer-status", "firmware-channel",
    "firmware-action", "firmware-reflash", "firmware-action-label", "firmware-status",
    "firmware-progress", "firmware-reflash-version", "firmware-version",
    "save-settings", "settings-robot-name",
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, element()]));
  elements["developer-access-status"].hidden = true;
  elements["developer-status"].hidden = true;
  const developerOptions = [element(), element()];
  developerOptions.forEach((option) => { option.hidden = true; });
  let developerApiCalls = 0;
  const auth = {
    currentUser: {uid: "user"},
    onAuthStateChanged(callback) { this.callback = callback; },
  };
  const firebase = {
    auth: () => auth,
    database: () => ({
      ref: () => ({once: async () => ({val: () => developerMode})}),
    }),
  };
  const settings = {
    isAdmin: true,
    robotName: "Ada",
    servoIdleSeconds: 30,
    maxJointSpeedDegreesPerSecond: 300,
    batteryMinVoltage: 3.3,
    timeZone: "Europe/London",
    powerButtonOffHoldSeconds: 3,
    powerButtonOnHoldSeconds: 1,
    jointMaxAngles: [90, 90, 90, 90],
    powerButtonStopEnabled: true,
    powerButtonSleepEnabled: true,
    servoIdleSupported: true,
  };
  const firmware = {
    isAdmin: true,
    otaSupported: true,
    online: true,
    channel: "release",
    firmwareVersion: "r1",
    firmwareUpdate: {},
  };
  const context = {
    document: {
      getElementById: (id) => id === "developer-settings-form" ? form : elements[id],
      querySelectorAll: () => developerOptions,
      createElement: () => element(),
    },
    firebase,
    fetch: async (url) => {
      if (url === "/api/developer/settings") {
        developerApiCalls++;
        return {ok: true, json: async () => settings};
      }
      if (url === "/api/firmware") return {ok: true, json: async () => firmware};
      if (url === "/api/firmware/history") return {
        ok: true,
        json: async () => ({firmwares: [
          {channel: "alpha", version: "a202612120001"},
          {channel: "release", version: "r202612110001"},
        ]}),
      };
      throw new Error(`Unexpected request: ${url}`);
    },
    setInterval() {},
    confirm: () => true,
  };
  vm.runInNewContext(
    fs.readFileSync(
      path.join(__dirname, "..", "WebServer", "public", "developer-settings.js"), "utf8",
    ),
    context,
  );
  await auth.callback(auth.currentUser);
  return {form, elements, developerOptions, developerApiCalls};
}

test("Developer mode off leaves the standard Settings page unchanged", async () => {
  const state = await loadSettings(false);
  assert.equal(state.form.hidden, true);
  assert.equal(state.developerApiCalls, 0);
  assert.equal(state.elements["developer-access-status"].hidden, true);
  assert.equal(state.elements["developer-access-status"].textContent, "");
  assert.ok(state.developerOptions.every((option) => option.hidden));
});

test("Developer mode reveals advanced settings for an admin robot", async () => {
  const state = await loadSettings(true);
  assert.equal(state.form.hidden, false);
  assert.equal(state.developerApiCalls, 1);
  assert.ok(state.developerOptions.every((option) => !option.hidden));
  assert.equal(state.form.elements.robotName.value, "Ada");
  assert.equal(state.form.elements.timeZone.value, "Europe/London");
  assert.ok(state.form.elements.timeZone.children.length > 400);
  assert.equal(state.elements["settings-robot-name"].hidden, true);
  assert.deepEqual(
    state.elements["firmware-reflash-version"].children.map((option) => option.textContent),
    ["alpha — a202612120001", "release — r202612110001"],
  );
  assert.equal(state.elements["firmware-reflash"].disabled, false);
});
