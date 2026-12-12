#include "chiko_clock.h"

#include "chiko_settings.h"

#include <AceTime.h>
#include <time.h>
#include <sys/time.h>
#include <string.h>

using namespace ace_time;

const char LOG_TAG[] = "SYSTEM_CLOCK";

namespace {

static const int ZONE_CACHE_SIZE = 2;
ExtendedZoneProcessorCache<ZONE_CACHE_SIZE> zoneProcessorCache;
ExtendedZoneManager zoneManager(zonedbx::kZoneAndLinkRegistrySize,
                                zonedbx::kZoneAndLinkRegistry,
                                zoneProcessorCache);
SemaphoreHandle_t zoneManagerMutex = nullptr;
TaskHandle_t clockTaskHandle = nullptr;

bool parseFixedTimeZone(const char* value, TimeZone* timeZone) {
  if (value == nullptr || timeZone == nullptr ||
      strncmp(value, "UTC", 3) != 0 ||
      (value[3] != '+' && value[3] != '-') ||
      strlen(value) != 9 || value[6] != ':') {
    return false;
  }
  for (size_t index = 4; index < 9; ++index) {
    if (index == 6) continue;
    if (value[index] < '0' || value[index] > '9') return false;
  }
  const int hours = (value[4] - '0') * 10 + value[5] - '0';
  const int minutes = (value[7] - '0') * 10 + value[8] - '0';
  if (minutes > 59 || hours > 14 || (hours == 14 && minutes != 0)) {
    return false;
  }
  int offsetMinutes = hours * 60 + minutes;
  if (value[3] == '-') offsetMinutes = -offsetMinutes;
  *timeZone = TimeZone::forTimeOffset(TimeOffset::forMinutes(offsetMinutes));
  return true;
}

bool createTimeZone(const char* name, TimeZone* timeZone) {
  if (parseFixedTimeZone(name, timeZone)) {
    return true;
  }
  if (name == nullptr || timeZone == nullptr || name[0] == '\0') {
    return false;
  }
  if (strcmp(name, "UTC") == 0) {
    *timeZone = TimeZone();
    return true;
  }
  *timeZone = zoneManager.createForZoneName(name);
  return !timeZone->isError();
}

// Keep retrying while station Wi-Fi is connected; the display reads system time directly.
void clockTask(void*) {
  while (true) {
    if (WiFi.getMode() == WIFI_STA && WiFi.status() == WL_CONNECTED) {
      struct tm timeInfo;
      if (getTimeFromNTP(&timeInfo)) {
        chikoLog(LOG_TAG, "Time synchronized from NTP server.");
        ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(3600000));
        continue;
      }
    }

    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(10000));
  }
}

}  // namespace

void notifySystemClockSettingsChanged(void) {
  if (clockTaskHandle != nullptr) {
    xTaskNotifyGive(clockTaskHandle);
  }
}

void applySystemClockSettings(void) {
  if (WiFi.getMode() != WIFI_STA || WiFi.status() != WL_CONNECTED) {
    return;
  }

  configTime(0, 0, "pool.ntp.org");
}

bool setSystemTimeFromClient(uint64_t epochMilliseconds) {
  configTime(0, 0, "pool.ntp.org");

  struct timeval clientTime;
  clientTime.tv_sec = static_cast<time_t>(epochMilliseconds / 1000);
  clientTime.tv_usec =
      static_cast<suseconds_t>((epochMilliseconds % 1000) * 1000);
  if (settimeofday(&clientTime, nullptr) != 0) {
    chikoLog(LOG_TAG, "Failed to set system time from the connected client.");
    return false;
  }
  return true;
}

bool isSystemTimeZoneSupported(const char* timeZone) {
  if (zoneManagerMutex == nullptr ||
      xSemaphoreTake(zoneManagerMutex, portMAX_DELAY) != pdTRUE) {
    return false;
  }
  TimeZone resolvedTimeZone;
  const bool supported = createTimeZone(timeZone, &resolvedTimeZone);
  xSemaphoreGive(zoneManagerMutex);
  return supported;
}

bool getSystemLocalTime(struct tm* timeInfo, uint32_t timeoutMilliseconds) {
  if (timeInfo == nullptr || zoneManagerMutex == nullptr) return false;
  const uint32_t start = millis();
  time_t epochSeconds = 0;
  do {
    time(&epochSeconds);
    if (epochSeconds >= 1577836800) break;
    vTaskDelay(pdMS_TO_TICKS(100));
  } while (millis() - start < timeoutMilliseconds);
  if (epochSeconds < 1577836800 ||
      xSemaphoreTake(zoneManagerMutex, portMAX_DELAY) != pdTRUE) {
    return false;
  }

  ChikoSettings settings = {};
  ZonedDateTime localTime = ZonedDateTime::forError();
  if (getChikoSettings(&settings)) {
    TimeZone timeZone;
    if (createTimeZone(settings.timeZone, &timeZone)) {
      localTime = ZonedDateTime::forUnixSeconds64(
          static_cast<int64_t>(epochSeconds), timeZone);
    }
  }
  xSemaphoreGive(zoneManagerMutex);
  if (localTime.isError()) return false;

  struct tm result = {};
  result.tm_year = localTime.year() - 1900;
  result.tm_mon = localTime.month() - 1;
  result.tm_mday = localTime.day();
  result.tm_hour = localTime.hour();
  result.tm_min = localTime.minute();
  result.tm_sec = localTime.second();
  result.tm_wday = localTime.dayOfWeek() % 7;
  result.tm_isdst = -1;
  *timeInfo = result;
  return true;
}

void initialize_SystemClock(void) {
  if (clockTaskHandle != nullptr) {
    return;
  }

  if (zoneManagerMutex == nullptr) {
    zoneManagerMutex = xSemaphoreCreateMutex();
    if (zoneManagerMutex == nullptr) {
      chikoLog(LOG_TAG, "Failed to create timezone manager mutex.");
      return;
    }
  }
  const BaseType_t result = xTaskCreatePinnedToCore(
      clockTask, "SystemClockTask", 10000, nullptr, 1, &clockTaskHandle, 1);
  if (result != pdPASS) {
    clockTaskHandle = nullptr;
    chikoLog(LOG_TAG, "Failed to create system clock task.");
  }
}