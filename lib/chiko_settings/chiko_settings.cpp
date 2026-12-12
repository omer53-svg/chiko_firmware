#include "chiko_settings.h"

#include <Arduino.h>
#include <Preferences.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "chiko_definations.h"
#include "chiko_joint.h"
#include "chiko_logs.h"

namespace {

const char LOG_TAG[] = "SETTINGS";
const uint8_t SETTINGS_VERSION = 7;
const uint8_t SETTINGS_V6_VERSION = 6;
const uint8_t SETTINGS_V5_VERSION = 5;
const uint8_t SETTINGS_V4_VERSION = 4;
const uint8_t SETTINGS_V3_VERSION = 3;
const uint8_t SETTINGS_V2_VERSION = 2;
const uint8_t LEGACY_SETTINGS_VERSION = 1;
const char SETTINGS_NAMESPACE[] = "chiko_cfg";
const char SETTINGS_KEY[] = "config";
const size_t ROBOT_NAME_CAPACITY = 33;
portMUX_TYPE settingsMux = portMUX_INITIALIZER_UNLOCKED;
ChikoSettings currentSettings = {};
bool settingsInitialized = false;

struct StoredSettings {
  uint8_t version;
  ChikoSettings settings;
};

struct LegacyChikoSettingsV4 {
  char robotName[33];
  char apPassword[64];
  char stationSsid[33];
  char stationPassword[64];
  int16_t timezoneOffsetMinutes;
  int16_t daylightOffsetMinutes;
  float batteryMinVoltage;
  uint16_t maxJointSpeedDegreesPerSecond;
  uint8_t jointMaxAngles[4];
  uint8_t wifiBootMode;
  uint8_t captivePortalEnabled;
  uint8_t powerButtonStopEnabled;
  uint8_t powerButtonSleepEnabled;
  uint8_t powerButtonHoldSeconds;
};

struct LegacyStoredSettingsV4 {
  uint8_t version;
  LegacyChikoSettingsV4 settings;
};

struct LegacyChikoSettingsV5 {
  char robotName[33];
  char apPassword[64];
  char stationSsid[33];
  char stationPassword[64];
  int16_t timezoneOffsetMinutes;
  int16_t daylightOffsetMinutes;
  float batteryMinVoltage;
  uint16_t maxJointSpeedDegreesPerSecond;
  uint8_t jointMaxAngles[4];
  uint8_t wifiBootMode;
  uint8_t captivePortalEnabled;
  uint8_t powerButtonStopEnabled;
  uint8_t powerButtonSleepEnabled;
  uint8_t powerButtonHoldSeconds;
  uint16_t servoIdleSeconds;
};

struct LegacyStoredSettingsV5 {
  uint8_t version;
  LegacyChikoSettingsV5 settings;
};

struct LegacyChikoSettingsV6 {
  char robotName[33];
  char apPassword[64];
  char stationSsid[33];
  char stationPassword[64];
  int16_t timezoneOffsetMinutes;
  int16_t daylightOffsetMinutes;
  float batteryMinVoltage;
  uint16_t maxJointSpeedDegreesPerSecond;
  uint8_t jointMaxAngles[4];
  uint8_t wifiBootMode;
  uint8_t captivePortalEnabled;
  uint8_t powerButtonStopEnabled;
  uint8_t powerButtonSleepEnabled;
  uint8_t powerButtonOffHoldSeconds;
  uint8_t powerButtonOnHoldSeconds;
  uint16_t servoIdleSeconds;
};

struct LegacyStoredSettingsV6 {
  uint8_t version;
  LegacyChikoSettingsV6 settings;
};

struct LegacyChikoSettings {
  char robotName[33];
  char apPassword[64];
  char stationSsid[33];
  char stationPassword[64];
  int16_t timezoneOffsetMinutes;
  int16_t daylightOffsetMinutes;
  float batteryMinVoltage;
};

struct LegacyStoredSettings {
  uint8_t version;
  LegacyChikoSettings settings;
};

struct LegacyChikoSettingsV2 {
  char robotName[33];
  char apPassword[64];
  char stationSsid[33];
  char stationPassword[64];
  int16_t timezoneOffsetMinutes;
  int16_t daylightOffsetMinutes;
  float batteryMinVoltage;
  uint8_t maxServoSpeedPercent;
  uint8_t jointMaxAngles[4];
  uint8_t wifiBootMode;
  uint8_t captivePortalEnabled;
};

struct LegacyStoredSettingsV2 {
  uint8_t version;
  LegacyChikoSettingsV2 settings;
};

size_t boundedLength(const char* value, size_t capacity) {
  size_t length = 0;
  while (length < capacity && value[length] != '\0') {
    ++length;
  }
  return length;
}

void makeDefaultSettings(ChikoSettings* settings) {
  memset(settings, 0, sizeof(*settings));
  snprintf(settings->robotName, sizeof(settings->robotName), "%s", "CHIKO_AP");
  snprintf(settings->apPassword, sizeof(settings->apPassword), "%s",
           "chiko_password");
  snprintf(settings->stationSsid, sizeof(settings->stationSsid), "%s",
           wifi_SSID);
  snprintf(settings->stationPassword, sizeof(settings->stationPassword), "%s",
           wifi_PASS);
  snprintf(settings->timeZone, sizeof(settings->timeZone), "%s",
           "Europe/Amsterdam");
  settings->batteryMinVoltage = BATTERY_MIN_VOLTAGE;
  settings->maxJointSpeedDegreesPerSecond =
      DEFAULT_JOINT_SPEED_LIMIT_DEGREES_PER_SECOND;
  memset(settings->jointMaxAngles, 90, sizeof(settings->jointMaxAngles));
  settings->wifiBootMode = CHIKO_WIFI_BOOT_STATION;
  settings->captivePortalEnabled = 1;
  settings->powerButtonStopEnabled = 1;
  settings->powerButtonSleepEnabled = 1;
  settings->powerButtonOffHoldSeconds = 3;
  settings->powerButtonOnHoldSeconds = 1;
  settings->servoIdleSeconds = 30;
}

template <typename LegacySettings>
void copyLegacySettings(const LegacySettings& legacy,
                        ChikoSettings* settings) {
  memcpy(settings->robotName, legacy.robotName, sizeof(settings->robotName));
  memcpy(settings->apPassword, legacy.apPassword, sizeof(settings->apPassword));
  memcpy(settings->stationSsid, legacy.stationSsid,
         sizeof(settings->stationSsid));
  memcpy(settings->stationPassword, legacy.stationPassword,
         sizeof(settings->stationPassword));
  settings->batteryMinVoltage = legacy.batteryMinVoltage;
  settings->maxJointSpeedDegreesPerSecond =
      legacy.maxJointSpeedDegreesPerSecond;
  memcpy(settings->jointMaxAngles, legacy.jointMaxAngles,
         sizeof(settings->jointMaxAngles));
  settings->wifiBootMode = legacy.wifiBootMode;
  settings->captivePortalEnabled = legacy.captivePortalEnabled;
  settings->powerButtonStopEnabled = legacy.powerButtonStopEnabled;
  settings->powerButtonSleepEnabled = legacy.powerButtonSleepEnabled;
  settings->powerButtonOffHoldSeconds = legacy.powerButtonHoldSeconds;
  settings->powerButtonOnHoldSeconds = 1;
}

void migrateLegacyTimeZone(int16_t offsetMinutes, int16_t daylightMinutes,
                           char* timeZone, size_t capacity) {
  struct LegacyZone {
    int16_t offsetMinutes;
    int16_t daylightMinutes;
    const char* name;
  };
  static const LegacyZone commonZones[] = {
      {60, 60, "Europe/Amsterdam"},
      {120, 60, "Asia/Jerusalem"},
      {0, 60, "Europe/London"},
      {-300, 60, "America/New_York"},
      {-360, 60, "America/Chicago"},
      {-420, 60, "America/Denver"},
      {-480, 60, "America/Los_Angeles"},
      {600, 60, "Australia/Sydney"},
      {570, 60, "Australia/Adelaide"},
      {330, 0, "Asia/Kolkata"},
      {345, 0, "Asia/Kathmandu"},
      {480, 0, "Asia/Shanghai"},
  };
  for (const LegacyZone& zone : commonZones) {
    if (zone.offsetMinutes == offsetMinutes &&
        zone.daylightMinutes == daylightMinutes) {
      snprintf(timeZone, capacity, "%s", zone.name);
      return;
    }
  }

  const int16_t totalOffset = offsetMinutes + daylightMinutes;
  if (totalOffset == 0) {
    snprintf(timeZone, capacity, "%s", "UTC");
    return;
  }
  if (totalOffset < -720 || totalOffset > 840) {
    snprintf(timeZone, capacity, "%s", "UTC");
    return;
  }
  const int16_t absoluteOffset = totalOffset < 0 ? -totalOffset : totalOffset;
  snprintf(timeZone, capacity, "UTC%c%02d:%02d",
           totalOffset < 0 ? '-' : '+', absoluteOffset / 60,
           absoluteOffset % 60);
}

bool isValidTimeZoneName(const char* value) {
  const size_t length = boundedLength(value, 64);
  if (length == 0 || length >= 64) {
    return false;
  }
  for (size_t index = 0; index < length; ++index) {
    const char character = value[index];
    if (!((character >= 'A' && character <= 'Z') ||
          (character >= 'a' && character <= 'z') ||
          (character >= '0' && character <= '9') || character == '_' ||
          character == '/' || character == '+' || character == '-' ||
          character == ':')) {
      return false;
    }
  }
  return value[0] != '/' && value[length - 1] != '/' &&
         strstr(value, "..") == nullptr;
}

bool isValidRobotName(const char* value) {
  const size_t length = boundedLength(value, ROBOT_NAME_CAPACITY);
  if (length == 0 || length >= ROBOT_NAME_CAPACITY) {
    return false;
  }
  bool hasNonSpaceCharacter = false;
  for (size_t index = 0; index < length; ++index) {
    const char character = value[index];
    if (!((character >= 'A' && character <= 'Z') ||
          (character >= 'a' && character <= 'z') ||
          (character >= '0' && character <= '9') ||
          character == '-' || character == '_' || character == ' ')) {
      return false;
    }
    hasNonSpaceCharacter = hasNonSpaceCharacter || character != ' ';
  }
  return hasNonSpaceCharacter;
}

bool isValidPassword(const char* value, size_t capacity, bool mayBeEmpty) {
  const size_t length = boundedLength(value, capacity);
  if (length >= capacity) {
    return false;
  }
  if (length == 0) {
    return mayBeEmpty;
  }
  return length >= 8 && length <= 63;
}

bool isValidSettings(const ChikoSettings& settings) {
  const size_t ssidLength =
      boundedLength(settings.stationSsid, sizeof(settings.stationSsid));
  if (!isValidRobotName(settings.robotName) ||
      !isValidPassword(settings.apPassword, sizeof(settings.apPassword), true) ||
      ssidLength == 0 || ssidLength >= sizeof(settings.stationSsid) ||
      !isValidPassword(settings.stationPassword,
                       sizeof(settings.stationPassword), true) ||
      !isValidTimeZoneName(settings.timeZone) ||
      !isfinite(settings.batteryMinVoltage) ||
      settings.batteryMinVoltage < 2.5f ||
      settings.batteryMinVoltage > 4.2f ||
      settings.maxJointSpeedDegreesPerSecond <
          MIN_JOINT_SPEED_DEGREES_PER_SECOND ||
      settings.maxJointSpeedDegreesPerSecond >
          MAX_JOINT_SPEED_DEGREES_PER_SECOND ||
      settings.wifiBootMode > CHIKO_WIFI_BOOT_ACCESS_POINT ||
      settings.captivePortalEnabled > 1 ||
      settings.powerButtonStopEnabled > 1 ||
      settings.powerButtonSleepEnabled > 1 ||
      settings.powerButtonOffHoldSeconds < 1 ||
      settings.powerButtonOffHoldSeconds > 30 ||
      settings.powerButtonOnHoldSeconds < 1 ||
      settings.powerButtonOnHoldSeconds > 30 ||
      settings.servoIdleSeconds < 1 || settings.servoIdleSeconds > 3600) {
    return false;
  }
  for (uint8_t index = 0; index < sizeof(settings.jointMaxAngles); ++index) {
    if (settings.jointMaxAngles[index] > 90) {
      return false;
    }
  }
  for (size_t index = 0; index < ssidLength; ++index) {
    const unsigned char character =
        static_cast<unsigned char>(settings.stationSsid[index]);
    if (character < 0x20 || character > 0x7e) {
      return false;
    }
  }
  return true;
}

}  // namespace

bool initializeChikoSettings(void) {
  ChikoSettings loaded;
  makeDefaultSettings(&loaded);
  bool migratedSettings = false;

  Preferences preferences;
  if (!preferences.begin(SETTINGS_NAMESPACE, true)) {
    chikoLog(LOG_TAG, "Could not open settings; using built-in defaults.");
    portENTER_CRITICAL(&settingsMux);
    currentSettings = loaded;
    settingsInitialized = true;
    portEXIT_CRITICAL(&settingsMux);
    return false;
  }

  const size_t storedSize = preferences.getBytesLength(SETTINGS_KEY);
  if (storedSize == sizeof(StoredSettings)) {
    StoredSettings stored = {};
    const bool readStored =
        preferences.getBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
        sizeof(stored);
    if (readStored && stored.version == SETTINGS_VERSION &&
        isValidSettings(stored.settings)) {
      loaded = stored.settings;
    } else {
      chikoLog(LOG_TAG, "Stored settings are invalid; using built-in defaults.");
    }
  } else if (storedSize == sizeof(LegacyStoredSettingsV6)) {
    LegacyStoredSettingsV6 stored = {};
    const bool readStored =
        preferences.getBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
        sizeof(stored);
    if (readStored && stored.version == SETTINGS_V6_VERSION) {
      ChikoSettings migrated = {};
      makeDefaultSettings(&migrated);
      memcpy(migrated.robotName, stored.settings.robotName,
             sizeof(migrated.robotName));
      memcpy(migrated.apPassword, stored.settings.apPassword,
             sizeof(migrated.apPassword));
      memcpy(migrated.stationSsid, stored.settings.stationSsid,
             sizeof(migrated.stationSsid));
      memcpy(migrated.stationPassword, stored.settings.stationPassword,
             sizeof(migrated.stationPassword));
      migrated.batteryMinVoltage = stored.settings.batteryMinVoltage;
      migrated.maxJointSpeedDegreesPerSecond =
          stored.settings.maxJointSpeedDegreesPerSecond;
      memcpy(migrated.jointMaxAngles, stored.settings.jointMaxAngles,
             sizeof(migrated.jointMaxAngles));
      migrated.wifiBootMode = stored.settings.wifiBootMode;
      migrated.captivePortalEnabled = stored.settings.captivePortalEnabled;
      migrated.powerButtonStopEnabled =
          stored.settings.powerButtonStopEnabled;
      migrated.powerButtonSleepEnabled =
          stored.settings.powerButtonSleepEnabled;
      migrated.powerButtonOffHoldSeconds =
          stored.settings.powerButtonOffHoldSeconds;
      migrated.powerButtonOnHoldSeconds =
          stored.settings.powerButtonOnHoldSeconds;
      migrated.servoIdleSeconds = stored.settings.servoIdleSeconds;
      migrateLegacyTimeZone(stored.settings.timezoneOffsetMinutes,
                            stored.settings.daylightOffsetMinutes,
                            migrated.timeZone, sizeof(migrated.timeZone));
      if (isValidSettings(migrated)) {
        loaded = migrated;
        migratedSettings = true;
      } else {
        chikoLog(LOG_TAG, "Version 6 settings are invalid; using defaults.");
      }
    } else if (readStored && stored.version == SETTINGS_V5_VERSION) {
      LegacyStoredSettingsV5 legacy = {};
      memcpy(&legacy, &stored, sizeof(legacy));
      ChikoSettings migrated = {};
      makeDefaultSettings(&migrated);
      copyLegacySettings(legacy.settings, &migrated);
      migrateLegacyTimeZone(legacy.settings.timezoneOffsetMinutes,
                            legacy.settings.daylightOffsetMinutes,
                            migrated.timeZone, sizeof(migrated.timeZone));
      migrated.servoIdleSeconds = legacy.settings.servoIdleSeconds;
      if (isValidSettings(migrated)) {
        loaded = migrated;
        migratedSettings = true;
      } else {
        chikoLog(LOG_TAG, "Version 5 settings are invalid; using defaults.");
      }
    } else {
      chikoLog(LOG_TAG, "Version 6 settings are invalid; using defaults.");
    }
  } else if (storedSize == sizeof(LegacyStoredSettingsV4)) {
    LegacyStoredSettingsV4 stored = {};
    const bool readStored =
        preferences.getBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
        sizeof(stored);
    if (readStored && stored.version == SETTINGS_VERSION &&
        sizeof(StoredSettings) == sizeof(LegacyStoredSettingsV4)) {
      StoredSettings current = {};
      memcpy(&current, &stored, sizeof(current));
      if (isValidSettings(current.settings)) {
        loaded = current.settings;
      } else {
        chikoLog(LOG_TAG, "Stored settings are invalid; using built-in defaults.");
      }
    } else if (readStored && (stored.version == SETTINGS_V3_VERSION ||
                              stored.version == SETTINGS_V4_VERSION)) {
      ChikoSettings migrated = {};
      makeDefaultSettings(&migrated);
      copyLegacySettings(stored.settings, &migrated);
      migrateLegacyTimeZone(stored.settings.timezoneOffsetMinutes,
                            stored.settings.daylightOffsetMinutes,
                            migrated.timeZone, sizeof(migrated.timeZone));
      if (stored.version == SETTINGS_V3_VERSION &&
          migrated.maxJointSpeedDegreesPerSecond <
              MIN_JOINT_SPEED_DEGREES_PER_SECOND) {
        migrated.maxJointSpeedDegreesPerSecond =
            MIN_JOINT_SPEED_DEGREES_PER_SECOND;
      } else if (stored.version == SETTINGS_V3_VERSION &&
                 migrated.maxJointSpeedDegreesPerSecond >
                     MAX_JOINT_SPEED_DEGREES_PER_SECOND) {
        migrated.maxJointSpeedDegreesPerSecond =
            MAX_JOINT_SPEED_DEGREES_PER_SECOND;
      }
      if (isValidSettings(migrated)) {
        loaded = migrated;
        migratedSettings = true;
      } else {
        makeDefaultSettings(&loaded);
        chikoLog(LOG_TAG, "Legacy settings are invalid; using defaults.");
      }
    } else {
      chikoLog(LOG_TAG, "Stored settings are invalid; using built-in defaults.");
    }
  } else if (storedSize == sizeof(LegacyStoredSettingsV2)) {
    LegacyStoredSettingsV2 stored = {};
    if (preferences.getBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
            sizeof(stored) &&
        stored.version == SETTINGS_V2_VERSION) {
      memcpy(loaded.robotName, stored.settings.robotName,
             sizeof(loaded.robotName));
      memcpy(loaded.apPassword, stored.settings.apPassword,
             sizeof(loaded.apPassword));
      memcpy(loaded.stationSsid, stored.settings.stationSsid,
             sizeof(loaded.stationSsid));
      memcpy(loaded.stationPassword, stored.settings.stationPassword,
             sizeof(loaded.stationPassword));
      migrateLegacyTimeZone(stored.settings.timezoneOffsetMinutes,
                            stored.settings.daylightOffsetMinutes,
                            loaded.timeZone, sizeof(loaded.timeZone));
      loaded.batteryMinVoltage = stored.settings.batteryMinVoltage;
      loaded.maxJointSpeedDegreesPerSecond =
          static_cast<uint16_t>(
              static_cast<uint32_t>(
                  DEFAULT_JOINT_SPEED_LIMIT_DEGREES_PER_SECOND) *
              stored.settings.maxServoSpeedPercent / 100);
      if (loaded.maxJointSpeedDegreesPerSecond <
          MIN_JOINT_SPEED_DEGREES_PER_SECOND) {
        loaded.maxJointSpeedDegreesPerSecond =
            MIN_JOINT_SPEED_DEGREES_PER_SECOND;
      }
      memcpy(loaded.jointMaxAngles, stored.settings.jointMaxAngles,
             sizeof(loaded.jointMaxAngles));
      loaded.wifiBootMode = stored.settings.wifiBootMode;
      loaded.captivePortalEnabled = stored.settings.captivePortalEnabled;
      if (isValidSettings(loaded)) {
        migratedSettings = true;
      } else {
        makeDefaultSettings(&loaded);
        chikoLog(LOG_TAG,
                 "Version 2 settings are invalid; using built-in defaults.");
      }
    } else {
      chikoLog(LOG_TAG, "Version 2 settings are invalid; using built-in defaults.");
    }
  } else if (storedSize == sizeof(LegacyStoredSettings)) {
    LegacyStoredSettings stored = {};
    if (preferences.getBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
            sizeof(stored) &&
        stored.version == LEGACY_SETTINGS_VERSION) {
      memcpy(loaded.robotName, stored.settings.robotName,
             sizeof(loaded.robotName));
      memcpy(loaded.apPassword, stored.settings.apPassword,
             sizeof(loaded.apPassword));
      memcpy(loaded.stationSsid, stored.settings.stationSsid,
             sizeof(loaded.stationSsid));
      memcpy(loaded.stationPassword, stored.settings.stationPassword,
             sizeof(loaded.stationPassword));
      migrateLegacyTimeZone(stored.settings.timezoneOffsetMinutes,
                            stored.settings.daylightOffsetMinutes,
                            loaded.timeZone, sizeof(loaded.timeZone));
      loaded.batteryMinVoltage = stored.settings.batteryMinVoltage;
      if (isValidSettings(loaded)) {
        migratedSettings = true;
      } else {
        makeDefaultSettings(&loaded);
        chikoLog(LOG_TAG, "Legacy settings are invalid; using built-in defaults.");
      }
    } else {
      chikoLog(LOG_TAG, "Legacy settings are invalid; using built-in defaults.");
    }
  } else if (storedSize != 0) {
    chikoLog(LOG_TAG, "Stored settings have an unsupported size; using defaults.");
  }
  preferences.end();

  portENTER_CRITICAL(&settingsMux);
  currentSettings = loaded;
  settingsInitialized = true;
  portEXIT_CRITICAL(&settingsMux);
  if (migratedSettings && !saveChikoSettings(&loaded)) {
    chikoLog(LOG_TAG, "Could not persist migrated settings; will retry next boot.");
  }
  return true;
}

bool getChikoSettings(ChikoSettings* settings) {
  if (settings == nullptr) {
    return false;
  }
  portENTER_CRITICAL(&settingsMux);
  const bool needsInitialization = !settingsInitialized;
  portEXIT_CRITICAL(&settingsMux);
  if (needsInitialization) {
    initializeChikoSettings();
  }

  portENTER_CRITICAL(&settingsMux);
  *settings = currentSettings;
  portEXIT_CRITICAL(&settingsMux);
  return true;
}

bool saveChikoSettings(const ChikoSettings* settings) {
  if (settings == nullptr || !isValidSettings(*settings)) {
    return false;
  }

  StoredSettings stored = {};
  stored.version = SETTINGS_VERSION;
  stored.settings = *settings;

  Preferences preferences;
  if (!preferences.begin(SETTINGS_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open settings for writing.");
    return false;
  }
  const bool saved =
      preferences.putBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
      sizeof(stored);
  preferences.end();
  if (!saved) {
    chikoLog(LOG_TAG, "Failed to write settings to NVS.");
    return false;
  }

  portENTER_CRITICAL(&settingsMux);
  currentSettings = stored.settings;
  settingsInitialized = true;
  portEXIT_CRITICAL(&settingsMux);
  return true;
}

bool resetChikoSettings(void) {
  ChikoSettings settings = {};
  ChikoSettings defaults = {};
  makeDefaultSettings(&defaults);
  if (!getChikoSettings(&settings)) {
    return false;
  }

  memcpy(settings.robotName, defaults.robotName, sizeof(settings.robotName));
  memcpy(settings.timeZone, defaults.timeZone, sizeof(settings.timeZone));
  settings.batteryMinVoltage = defaults.batteryMinVoltage;
  settings.maxJointSpeedDegreesPerSecond =
      defaults.maxJointSpeedDegreesPerSecond;
  memcpy(settings.jointMaxAngles, defaults.jointMaxAngles,
         sizeof(settings.jointMaxAngles));
  settings.wifiBootMode = defaults.wifiBootMode;
  settings.captivePortalEnabled = defaults.captivePortalEnabled;
  settings.powerButtonStopEnabled = defaults.powerButtonStopEnabled;
  settings.powerButtonSleepEnabled = defaults.powerButtonSleepEnabled;
  settings.powerButtonOffHoldSeconds = defaults.powerButtonOffHoldSeconds;
  settings.powerButtonOnHoldSeconds = defaults.powerButtonOnHoldSeconds;
  settings.servoIdleSeconds = defaults.servoIdleSeconds;
  return saveChikoSettings(&settings);
}
