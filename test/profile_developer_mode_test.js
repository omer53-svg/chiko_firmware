const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function element() {
  return {
    checked: false,
    disabled: false,
    hidden: false,
    value: "",
    textContent: "",
    dataset: {},
    handlers: {},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    querySelector() { return this.saveButton; },
  };
}

test("profile developer mode preference persists", async () => {
  const profileForm = element();
  const saveButton = element();
  profileForm.saveButton = saveButton;
  const elements = {
    "#profile-form": profileForm,
    "#password-form": element(),
    "#profile-status": element(),
    "#password-status": element(),
    "#password-provider-note": element(),
    "#profile-screen-name": element(),
    "#developer-mode-toggle": element(),
    "#developer-mode-status": element(),
    "#profile-avatar-preview": element(),
  };
  let savedProfile = null;
  let savedDeveloperMode = null;
  const profileRef = (referencePath) => ({
    once: async () => ({val: () => ({screenName: "Ada", developerMode: false})}),
    set: async (value) => {
      if (referencePath.endsWith("/developerMode")) savedDeveloperMode = value;
      else savedProfile = value;
    },
  });
  const auth = {
    onAuthStateChanged(handler) { this.handler = handler; },
    EmailAuthProvider: {},
  };
  const firebase = {
    apps: [{}],
    auth: () => auth,
    database: () => ({ref: (referencePath) => profileRef(referencePath)}),
  };
  const window = {
    firebase,
    ChikoAvatar: {
      defaults: {},
      normalize: (value) => value || {},
      render() {},
    },
    dispatchEvent() {},
  };
  class CustomEvent {
    constructor(type, options) { this.type = type; this.detail = options.detail; }
  }
  const context = {
    document: {querySelector: (selector) => elements[selector]},
    window, firebase, CustomEvent,
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "profile.js"), "utf8"),
    context,
  );
  await auth.handler({uid: "user", providerData: []});

  const toggle = elements["#developer-mode-toggle"];
  assert.equal(toggle.checked, false);
  assert.equal(toggle.disabled, false);

  toggle.checked = true;
  await toggle.handlers.change();
  assert.equal(savedDeveloperMode, true);

  await profileForm.handlers.submit({preventDefault() {}});
  assert.equal(savedProfile.developerMode, true);

  toggle.checked = false;
  await toggle.handlers.change();
  assert.equal(savedDeveloperMode, false);
});
