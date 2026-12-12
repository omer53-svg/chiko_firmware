(function () {
  const profileForm = document.querySelector("#profile-form");
  const passwordForm = document.querySelector("#password-form");
  const profileStatus = document.querySelector("#profile-status");
  const passwordStatus = document.querySelector("#password-status");
  const passwordNote = document.querySelector("#password-provider-note");
  const profileName = document.querySelector("#profile-screen-name");
  const developerModeToggle = document.querySelector("#developer-mode-toggle");
  const developerModeStatus = document.querySelector("#developer-mode-status");
  const avatarPreview = document.querySelector("#profile-avatar-preview");
  const defaultAvatar = window.ChikoAvatar.defaults;
  let user = null;
  let avatar = window.ChikoAvatar.normalize(defaultAvatar);
  let developerMode = false;

  if (!window.firebase || !firebase.apps || firebase.apps.length === 0) {
    setStatus(profileStatus, "The cloud service could not start. Please try again later.", true);
    setStatus(passwordStatus, "The cloud service could not start. Please try again later.", true);
    return;
  }

  function displayName(signedInUser) {
    return signedInUser.displayName ||
      (signedInUser.email ? signedInUser.email.split("@")[0] : "Chiko user");
  }

  function setStatus(element, message, error) {
    element.textContent = message;
    element.dataset.state = error ? "error" : "success";
  }

  function errorMessage(error) {
    return error.code === "PERMISSION_DENIED"
      ? "Firebase denied profile access. Deploy the updated database rules from WebServer, then retry."
      : error.message || "Please try again.";
  }

  function dispatchProfile(profile) {
    window.dispatchEvent(new CustomEvent("chiko:user-profile", {detail: profile}));
  }

  firebase.auth().onAuthStateChanged(async (signedInUser) => {
    if (!signedInUser) return;
    user = signedInUser;
    const hasPassword = user.providerData.some((provider) => provider.providerId === "password");
    passwordForm.hidden = !hasPassword;
    passwordNote.hidden = hasPassword;
    try {
      const snapshot = await firebase.database().ref(`users/${user.uid}/profile`).once("value");
      const profile = snapshot.val() || {};
      profileName.value = typeof profile.screenName === "string"
        ? profile.screenName : displayName(user);
      avatar = window.ChikoAvatar.normalize(profile.avatar);
      developerMode = profile.developerMode === true;
      developerModeToggle.checked = developerMode;
      developerModeToggle.disabled = false;
      setStatus(developerModeStatus,
        developerMode ? "Developer mode is enabled." : "Developer mode is disabled.", false);
      window.ChikoAvatar.render(avatarPreview, avatar);
      dispatchProfile({screenName: profileName.value, avatar, developerMode});
    } catch (error) {
      setStatus(profileStatus, `Unable to load your profile: ${errorMessage(error)}`, true);
    }
  });

  developerModeToggle.addEventListener("change", async () => {
    if (!user) {
      developerModeToggle.checked = developerMode;
      setStatus(developerModeStatus, "Sign in before changing developer mode.", true);
      return;
    }
    const enabled = developerModeToggle.checked;
    developerModeToggle.disabled = true;
    const saveButton = profileForm.querySelector("button");
    saveButton.disabled = true;
    try {
      await firebase.database().ref(`users/${user.uid}/profile/developerMode`).set(enabled);
      developerMode = enabled;
      setStatus(developerModeStatus,
        enabled ? "Developer mode enabled." : "Developer mode disabled.", false);
    } catch (error) {
      developerModeToggle.checked = developerMode;
      setStatus(developerModeStatus,
        `Unable to change developer mode: ${errorMessage(error)}`, true);
    } finally {
      developerModeToggle.disabled = false;
      saveButton.disabled = false;
    }
  });

  profileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!user) {
      setStatus(profileStatus, "Sign in before editing your profile.", true);
      return;
    }
    const screenName = profileName.value.trim();
    if (!screenName || screenName.length > 32) {
      setStatus(profileStatus, "Your screen name must be between 1 and 32 characters.", true);
      return;
    }
    const button = profileForm.querySelector("button");
    button.disabled = true;
    try {
      const profile = {
        screenName, avatar: window.ChikoAvatar.normalize(avatar), developerMode,
      };
      await firebase.database().ref(`users/${user.uid}/profile`).set(profile);
      profileName.value = screenName;
      avatar = profile.avatar;
      dispatchProfile(profile);
      setStatus(profileStatus, "Profile saved.", false);
    } catch (error) {
      setStatus(profileStatus, `Unable to save your profile: ${errorMessage(error)}`, true);
    } finally {
      button.disabled = false;
    }
  });

  passwordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!user) {
      setStatus(passwordStatus, "Sign in before changing your password.", true);
      return;
    }
    const form = new FormData(passwordForm);
    const currentPassword = String(form.get("currentPassword") || "");
    const newPassword = String(form.get("newPassword") || "");
    if (newPassword.length < 6) {
      setStatus(passwordStatus, "Your new password must be at least 6 characters.", true);
      return;
    }
    if (newPassword !== form.get("confirmPassword")) {
      setStatus(passwordStatus, "The new passwords do not match.", true);
      return;
    }
    const button = passwordForm.querySelector("button");
    button.disabled = true;
    try {
      const credential = firebase.auth.EmailAuthProvider.credential(user.email, currentPassword);
      await user.reauthenticateWithCredential(credential);
      await user.updatePassword(newPassword);
      passwordForm.reset();
      setStatus(passwordStatus, "Password updated.", false);
    } catch (error) {
      const message = error.code === "auth/wrong-password" || error.code === "auth/invalid-credential"
        ? "The current password is incorrect."
        : error.code === "auth/weak-password"
          ? "Choose a stronger password with at least 6 characters."
          : error.message || "Please try again.";
      setStatus(passwordStatus, `Unable to update your password: ${message}`, true);
    } finally {
      button.disabled = false;
    }
  });
})();
