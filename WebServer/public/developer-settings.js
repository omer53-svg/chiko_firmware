(function () {
  const form = document.getElementById("developer-settings-form");
  const accessStatus = document.getElementById("developer-access-status");
  const settingsStatus = document.getElementById("developer-status");
  const fieldNames = [
    "robotName", "servoIdleSeconds", "maxJointSpeedDegreesPerSecond",
    "batteryMinVoltage", "timeZone",
    "powerButtonOffHoldSeconds", "powerButtonOnHoldSeconds",
  ];
  const angleFields = [
    "leftFootMaxAngle", "rightFootMaxAngle", "leftLegMaxAngle", "rightLegMaxAngle",
  ];
  const firmwareChannel = document.getElementById("firmware-channel");
  const firmwareActionButton = document.getElementById("firmware-action");
  const firmwareReflashButton = document.getElementById("firmware-reflash");
  const firmwareReflashVersion = document.getElementById("firmware-reflash-version");
  const firmwareActionLabel = document.getElementById("firmware-action-label");
  const firmwareStatusText = document.getElementById("firmware-status");
  const firmwareProgress = document.getElementById("firmware-progress");
  let settingsCanManage = false;
  let firmwareState = null;
  let firmwareCandidate = null;
  let firmwareVersions = [];
  let firmwareMessage = "";
  let firmwareBusy = false;
  let firmwareExpectedVersion = "";
  let firmwareExpectedReflash = false;
  let firmwareExpectedStarted = false;

  function populateTimeZones(selectedTimeZone) {
    if (typeof Intl.supportedValuesOf !== "function") {
      throw new Error("Use an up-to-date browser to select an IANA time zone.");
    }
    const zones = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);
    if (!zones.has(selectedTimeZone)) {
      const fixedOffset =
        /^UTC[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)$/.test(selectedTimeZone);
      let supportedAlias = false;
      try {
        new Intl.DateTimeFormat("en-US", {timeZone: selectedTimeZone});
        supportedAlias = true;
      } catch {
        supportedAlias = false;
      }
      if (!fixedOffset && !supportedAlias) {
        throw new Error("The robot has an unsupported time zone setting.");
      }
      zones.add(selectedTimeZone);
    }
    const options = [...zones].sort((left, right) => left.localeCompare(right));
    const select = form.elements.timeZone;
    select.replaceChildren(...options.map((zone) => {
      const option = document.createElement("option");
      option.value = zone;
      option.textContent = /^UTC[+-]/.test(zone)
        ? `${zone} (legacy fixed offset)` : zone;
      return option;
    }));
    select.value = selectedTimeZone;
  }

  function renderFirmwareUpdate() {
    if (!firmwareState) return;
    const update = firmwareState.firmwareUpdate || {};
    const active = update.active === true;
    firmwareChannel.disabled = !firmwareState.isAdmin || active || firmwareBusy;
    firmwareActionLabel.textContent = firmwareCandidate
      ? `Push ${firmwareCandidate.channel} firmware`
      : firmwareChannel.checked ? "Check for beta firmware" : "Check for release firmware";
    firmwareActionButton.disabled = !firmwareState.isAdmin || !firmwareState.otaSupported ||
      active || firmwareBusy || Boolean(firmwareCandidate && !firmwareState.online);
    firmwareReflashVersion.disabled = !firmwareState.isAdmin || active || firmwareBusy ||
      firmwareVersions.length === 0;
    firmwareReflashButton.disabled = !firmwareState.isAdmin ||
      !firmwareState.otaSupported || !firmwareState.online || active || firmwareBusy ||
      !firmwareReflashVersion.value;
    firmwareProgress.hidden = !active;
    firmwareProgress.value = Math.max(0, Math.min(100, Number(update.progress) || 0));
    if (active) {
      const phase = update.phase === "downloading" ? "Downloading"
        : update.phase === "verifying" ? "Verifying"
          : update.phase === "installing" ? "Installing"
            : update.phase === "rebooting" ? "Restarting"
              : update.phase === "queued" ? "Starting update" : "Preparing update";
      firmwareStatusText.textContent =
        `${phase} ${firmwareProgress.value}%. Keep the robot powered on.`;
    } else if (update.phase === "failed" && update.error) {
      firmwareStatusText.textContent = `Firmware update failed: ${update.error}`;
    } else if (firmwareMessage) {
      firmwareStatusText.textContent = firmwareMessage +
        (firmwareCandidate && !firmwareState.online
          ? " Robot is offline; connect it before pushing firmware." : "");
    } else if (!firmwareState.otaSupported) {
      firmwareStatusText.textContent =
        "This firmware does not support OTA updates. Update the robot by USB first.";
    } else {
      firmwareStatusText.textContent =
        `Running firmware ${firmwareState.firmwareVersion}.` +
        (firmwareState.online ? " Robot is connected."
          : " Robot is offline; installation is unavailable.");
    }
  }

  async function loadFirmwareStatus() {
    const response = await fetch("/api/firmware", {cache: "no-store"});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load firmware status.");
    firmwareState = data;
    const update = firmwareState.firmwareUpdate || {};
    document.getElementById("settings-firmware").textContent = data.firmwareVersion;
    if (!firmwareBusy) firmwareChannel.checked = data.channel === "beta";
    if (!firmwareState.isAdmin) firmwareCandidate = null;
    if (firmwareExpectedVersion && update.active === true) {
      firmwareExpectedStarted = true;
    }
    if (firmwareExpectedVersion && update.phase === "failed") {
      firmwareExpectedVersion = "";
      firmwareExpectedReflash = false;
      firmwareExpectedStarted = false;
    } else if (firmwareExpectedVersion &&
        firmwareState.firmwareVersion === firmwareExpectedVersion &&
        (!firmwareExpectedReflash || (firmwareExpectedStarted && !update.active))) {
      firmwareMessage = `Firmware ${firmwareExpectedVersion} installed successfully.`;
      firmwareExpectedVersion = "";
      firmwareExpectedReflash = false;
      firmwareExpectedStarted = false;
    }
    renderFirmwareUpdate();
  }

  async function loadFirmwareHistory() {
    const response = await fetch("/api/firmware/history", {cache: "no-store"});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load firmware history.");
    if (!Array.isArray(data.firmwares)) throw new Error("Firmware history is invalid.");

    const previousSelection = firmwareReflashVersion.value;
    const channelOrder = {release: 0, beta: 1, alpha: 2};
    firmwareVersions = data.firmwares.filter((firmware) =>
      ["release", "beta", "alpha"].includes(firmware.channel) &&
      typeof firmware.version === "string")
      .sort((left, right) =>
        right.version.slice(1).localeCompare(left.version.slice(1)) ||
        channelOrder[left.channel] - channelOrder[right.channel]);
    const options = firmwareVersions.map((firmware) => {
      const option = document.createElement("option");
      option.value = `${firmware.channel}:${firmware.version}`;
      option.textContent = `${firmware.channel} — ${firmware.version}`;
      return option;
    });
    if (options.length === 0) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No retained firmware is available";
      options.push(option);
    }
    firmwareReflashVersion.replaceChildren(...options);
    firmwareReflashVersion.value = firmwareVersions.some((firmware) =>
      `${firmware.channel}:${firmware.version}` === previousSelection)
      ? previousSelection : (options[0].value || "");
    renderFirmwareUpdate();
  }

  async function checkFirmwareUpdates() {
    firmwareBusy = true;
    firmwareMessage = "Checking for firmware updates…";
    renderFirmwareUpdate();
    try {
      const channel = firmwareChannel.checked ? "beta" : "release";
      const response = await fetch("/api/firmware/check", {
        method: "POST",
        headers: {"Content-Type": "application/x-www-form-urlencoded"},
        body: new URLSearchParams({channel}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to check for firmware updates.");
      firmwareCandidate = result.available ? result.manifest : null;
      firmwareMessage = result.available
        ? `Version ${result.manifest.version} (${result.manifest.channel}) is available. Current version: ${result.currentVersion}.`
        : `No newer ${channel} firmware is available.`;
    } catch (error) {
      firmwareCandidate = null;
      firmwareMessage = `Unable to check for updates: ${error.message}`;
    } finally {
      firmwareBusy = false;
      renderFirmwareUpdate();
    }
  }

  async function loadDeveloperSettings() {
    const user = firebase.auth().currentUser;
    if (!user) {
      accessStatus.hidden = false;
      accessStatus.textContent = "Sign in to load advanced settings.";
      return;
    }
    const preference = await firebase.database()
      .ref(`users/${user.uid}/profile/developerMode`).once("value");
    if (preference.val() !== true) return;
    const response = await fetch("/api/developer/settings", {cache: "no-store"});
    const settings = await response.json();
    if (!response.ok) throw new Error(settings.error || "Unable to load developer settings.");
    if (!settings.isAdmin) throw new Error("Advanced settings are available to robot admins only.");
    populateTimeZones(settings.timeZone);
    settingsCanManage = true;
    document.querySelectorAll("[data-developer-option]").forEach((option) => {
      option.hidden = false;
    });
    document.getElementById("settings-robot-name").hidden = true;
    form.hidden = false;
    fieldNames.forEach((name) => {
      if (name !== "timeZone") form.elements[name].value = settings[name];
    });
    angleFields.forEach((name, index) => {
      form.elements[name].value = settings.jointMaxAngles[index];
    });
    form.elements.powerButtonStopEnabled.checked = settings.powerButtonStopEnabled;
    form.elements.powerButtonSleepEnabled.checked = settings.powerButtonSleepEnabled;
    form.elements.powerButtonOffHoldSeconds.disabled = !settings.powerButtonSleepEnabled;
    if (!settings.servoIdleSupported) {
      form.elements.robotName.disabled = true;
      form.elements.servoIdleSeconds.disabled = true;
      settingsStatus.hidden = false;
      settingsStatus.textContent =
        "Update the robot firmware before changing its name or servo idle timeout.";
    }
    const saveButton = document.getElementById("save-settings");
    saveButton.disabled = false;
    try {
      await loadFirmwareStatus();
    } catch (error) {
      firmwareStatusText.textContent = `Unable to load firmware status: ${error.message}`;
    }
    try {
      await loadFirmwareHistory();
    } catch (error) {
      firmwareMessage = `Unable to load firmware history: ${error.message}`;
      firmwareReflashVersion.replaceChildren();
      renderFirmwareUpdate();
    }
    setInterval(() => loadFirmwareStatus().catch((error) => {
      firmwareStatusText.textContent = `Unable to refresh firmware status: ${error.message}`;
    }), 5000);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!settingsCanManage) return;
    const button = document.getElementById("save-settings");
    button.disabled = true;
    settingsStatus.hidden = false;
    settingsStatus.textContent = "Saving settings…";
    const body = new URLSearchParams();
    [...fieldNames, ...angleFields].forEach((name) => {
      body.set(name, form.elements[name].value);
    });
    body.set("powerButtonStopEnabled", form.elements.powerButtonStopEnabled.checked ? "1" : "0");
    body.set("powerButtonSleepEnabled", form.elements.powerButtonSleepEnabled.checked ? "1" : "0");
    try {
      const response = await fetch("/api/developer/settings", {
        method: "POST",
        headers: {"Content-Type": "application/x-www-form-urlencoded"},
        body,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Robot parameters were rejected.");
      settingsStatus.textContent = "Settings saved. The robot will synchronize them shortly.";
    } catch (error) {
      settingsStatus.textContent = `Parameters were not saved: ${error.message}`;
    } finally {
      button.disabled = false;
    }
  });

  form.elements.powerButtonSleepEnabled.addEventListener("change", () => {
    form.elements.powerButtonOffHoldSeconds.disabled =
      !settingsCanManage || !form.elements.powerButtonSleepEnabled.checked;
  });

  firmwareChannel.addEventListener("change", async () => {
    const channel = firmwareChannel.checked ? "beta" : "release";
    firmwareBusy = true;
    firmwareCandidate = null;
    firmwareMessage = "Saving firmware channel…";
    renderFirmwareUpdate();
    try {
      const response = await fetch("/api/firmware/channel", {
        method: "POST",
        headers: {"Content-Type": "application/x-www-form-urlencoded"},
        body: new URLSearchParams({channel}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to save firmware channel.");
      firmwareState.channel = result.channel;
      firmwareMessage = channel === "beta"
        ? "Beta firmware is allowed. Check for updates to push the latest compatible build."
        : "Only release firmware is allowed.";
    } catch (error) {
      firmwareMessage = `Unable to save firmware channel: ${error.message}`;
      firmwareChannel.checked = firmwareState.channel === "beta";
    } finally {
      firmwareBusy = false;
      renderFirmwareUpdate();
    }
  });

  firmwareReflashVersion.addEventListener("change", renderFirmwareUpdate);

  firmwareActionButton.addEventListener("click", async () => {
    if (!firmwareCandidate) {
      await checkFirmwareUpdates();
      return;
    }
    if (!confirm(
      `Push firmware ${firmwareCandidate.version} and restart the robot? Keep it powered on during the update.`,
    )) return;
    firmwareBusy = true;
    firmwareMessage = "Sending firmware update request…";
    renderFirmwareUpdate();
    try {
      const response = await fetch("/api/firmware/install", {
        method: "POST",
        headers: {"Content-Type": "application/x-www-form-urlencoded"},
        body: new URLSearchParams({
          channel: firmwareCandidate.channel,
          version: firmwareCandidate.version,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The robot rejected the firmware update.");
      firmwareExpectedVersion = firmwareCandidate.version;
      firmwareExpectedReflash = false;
      firmwareExpectedStarted = false;
      firmwareCandidate = null;
      firmwareMessage = "Update accepted. Progress is shown on the robot screen.";
    } catch (error) {
      firmwareMessage = `Unable to start firmware update: ${error.message}`;
    } finally {
      firmwareBusy = false;
      try {
        await loadFirmwareStatus();
      } catch (error) {
        firmwareMessage += ` Status refresh failed: ${error.message}`;
      }
      renderFirmwareUpdate();
    }
  });

  firmwareReflashButton.addEventListener("click", async () => {
    if (!firmwareState || !firmwareState.isAdmin || !firmwareState.online) return;
    const candidate = firmwareVersions.find((firmware) =>
      `${firmware.channel}:${firmware.version}` === firmwareReflashVersion.value);
    if (!candidate) {
      firmwareMessage = "Choose an available firmware version to reflash.";
      renderFirmwareUpdate();
      return;
    }
    firmwareBusy = true;
    firmwareMessage = `Preparing to reflash ${candidate.channel} firmware ${candidate.version}…`;
    renderFirmwareUpdate();
    try {
      if (!confirm(
        `Install ${candidate.channel} firmware ${candidate.version} and restart the robot? This can downgrade the firmware. Keep it powered on during the update.`,
      )) return;
      const installResponse = await fetch("/api/firmware/install", {
        method: "POST",
        headers: {"Content-Type": "application/x-www-form-urlencoded"},
        body: new URLSearchParams({
          channel: candidate.channel,
          version: candidate.version,
          force: "1",
        }),
      });
      const installResult = await installResponse.json();
      if (!installResponse.ok) {
        throw new Error(installResult.error || "The robot rejected the firmware reflash.");
      }
      firmwareExpectedVersion = candidate.version;
      firmwareExpectedReflash = true;
      firmwareExpectedStarted = false;
      firmwareMessage = "Reflash accepted. Progress is shown on the robot screen.";
    } catch (error) {
      firmwareMessage = `Unable to reflash firmware: ${error.message}`;
    } finally {
      firmwareBusy = false;
      try {
        await loadFirmwareStatus();
      } catch (error) {
        firmwareMessage += ` Status refresh failed: ${error.message}`;
      }
      renderFirmwareUpdate();
    }
  });

  firebase.auth().onAuthStateChanged(async (user) => {
    if (!user) {
      accessStatus.hidden = false;
      accessStatus.textContent = "Sign in to load advanced settings.";
      return;
    }
    try {
      await loadDeveloperSettings();
    } catch (error) {
      accessStatus.hidden = false;
      accessStatus.textContent = error.message;
    }
  });
})();
