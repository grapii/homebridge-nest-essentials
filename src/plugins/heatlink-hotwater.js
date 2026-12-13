// Nest HeatLink hot water state model (Task 015 / Task 017)
// Added by the Nest Essentials fork.
// Independent source-state derivation for Heat Link hot water schedule, boost,
// remaining time, and validity. Kept separate from HAP presentation.
'use strict';

export const HOT_WATER_MODE = Object.freeze({
  UNSPECIFIED: 'HOT_WATER_MODE_UNSPECIFIED',
  OFF: 'HOT_WATER_MODE_OFF',
  SCHEDULE: 'HOT_WATER_MODE_SCHEDULE',
});

export const ECO_MODE = Object.freeze({
  INACTIVE: 'ECO_MODE_INACTIVE',
  MANUAL_ECO: 'ECO_MODE_MANUAL_ECO',
  AUTO_ECO: 'ECO_MODE_AUTO_ECO',
});

export const PENDING_TIMEOUT_MS = 5 * 60 * 1000;
export const PLANNED_RENEWAL_GRACE_MS = 30 * 1000;
export const SCHEDULE_SENSOR_MODES = Object.freeze(['off', 'occupancy', 'contact']);

export function normalizeScheduleSensorMode(value) {
  return SCHEDULE_SENSOR_MODES.includes(value) === true ? value : 'off';
}

function parseEpochSeconds(timestamp) {
  if (timestamp === undefined || timestamp === null) {
    return undefined;
  }
  let seconds = Number(timestamp.seconds);
  return Number.isFinite(seconds) === true && seconds > 0 ? seconds : undefined;
}

function isKnownScheduleMode(mode) {
  return mode === HOT_WATER_MODE.SCHEDULE || mode === 2;
}

function isExplicitOffMode(mode) {
  return mode === HOT_WATER_MODE.OFF || mode === 1;
}

function isEcoActive(ecoMode) {
  return ecoMode !== undefined && ecoMode !== ECO_MODE.INACTIVE && ecoMode !== 0;
}

export function createHotWaterStateModel() {
  let capabilitiesKnown = false;
  let hasHotWaterControl = false;

  let settingsFresh = false;
  let waterFresh = false;

  let mode = undefined;
  let boostTimerEnd = undefined;
  let controlActive = false;
  let nextTransitionTime = undefined;
  let awayActive = false;
  let ecoActive = false;

  let latch = undefined;
  let carriedSchedule = undefined;
  let pendingSinceMs = undefined;
  let graceUntilMs = undefined;
  let graceSnapshot = undefined;

  function resetStreamFreshness() {
    settingsFresh = false;
    waterFresh = false;
    pendingSinceMs = undefined;
  }

  function evaluateBoost(nowMs) {
    if (capabilitiesKnown === false || hasHotWaterControl === false) {
      return { boost: 'unavailable', remaining: null };
    }
    if (settingsFresh === false) {
      return { boost: 'unknown', remaining: null };
    }
    if (boostTimerEnd === undefined) {
      return { boost: 'off', remaining: null };
    }
    let nowSec = Math.floor(nowMs / 1000);
    let remaining = boostTimerEnd > nowSec ? boostTimerEnd - nowSec : null;
    return { boost: 'on', remaining };
  }

  function evaluateSchedule(nowMs, { ignoreLatch = false } = {}) {
    if (capabilitiesKnown === false || hasHotWaterControl === false) {
      return { schedule: 'unavailable', scheduleTime: null };
    }
    if (settingsFresh === false) {
      return { schedule: 'unknown', scheduleTime: null };
    }
    if (awayActive === true || ecoActive === true) {
      return { schedule: 'unknown', scheduleTime: null };
    }
    if (isExplicitOffMode(mode) === true) {
      return { schedule: 'off', scheduleTime: { kind: 'no-next-run' } };
    }
    if (isKnownScheduleMode(mode) === false) {
      return { schedule: 'unknown', scheduleTime: null };
    }

    let boostOn = boostTimerEnd !== undefined;
    let nowSec = Math.floor(nowMs / 1000);

    if (waterFresh === true && nextTransitionTime !== undefined && nextTransitionTime <= nowSec) {
      if (pendingSinceMs === undefined) {
        pendingSinceMs = nowMs;
      }
      if (nowMs - pendingSinceMs >= PENDING_TIMEOUT_MS) {
        if (boostOn === true) {
          latch = undefined;
        }
        return { schedule: 'unknown', scheduleTime: null };
      }
      return { schedule: 'pending', scheduleTime: null };
    }

    if (boostOn === true && ignoreLatch === false) {
      if (latch === 'on' || latch === 'off') {
        let scheduleTime =
          nextTransitionTime !== undefined && nextTransitionTime > nowSec
            ? { kind: latch === 'on' ? 'switches-off' : 'next-runs', epochSeconds: nextTransitionTime }
            : null;
        return { schedule: latch, scheduleTime };
      }
      return { schedule: 'unknown', scheduleTime: null };
    }

    if (carriedSchedule === 'on' || carriedSchedule === 'off') {
      let scheduleTime =
        nextTransitionTime !== undefined && nextTransitionTime > nowSec
          ? { kind: carriedSchedule === 'on' ? 'switches-off' : 'next-runs', epochSeconds: nextTransitionTime }
          : null;
      return { schedule: carriedSchedule, scheduleTime };
    }

    if (waterFresh === false) {
      return { schedule: 'unknown', scheduleTime: null };
    }

    let state = controlActive === true ? 'on' : 'off';
    let scheduleTime =
      nextTransitionTime !== undefined && nextTransitionTime > nowSec
        ? { kind: state === 'on' ? 'switches-off' : 'next-runs', epochSeconds: nextTransitionTime }
        : null;
    return { schedule: state, scheduleTime };
  }

  function applySettingsUpdate(nextMode, nextBoostEndTimestamp, nowMs) {
    let prevBoostEnd = boostTimerEnd;
    let nextBoostEnd = parseEpochSeconds(nextBoostEndTimestamp);

    let wasBoostOn = settingsFresh === true && prevBoostEnd !== undefined;
    let isBoostOn = nextBoostEnd !== undefined;

    if (wasBoostOn === false && isBoostOn === true) {
      let preBoost = evaluateSchedule(nowMs, { ignoreLatch: true });
      if (
        (preBoost.schedule === 'on' || preBoost.schedule === 'off') &&
        isExplicitOffMode(nextMode) === false &&
        awayActive === false &&
        ecoActive === false
      ) {
        latch = preBoost.schedule;
      } else {
        latch = undefined;
      }
      carriedSchedule = undefined;
    } else if (wasBoostOn === true && isBoostOn === false) {
      carriedSchedule = latch;
      latch = undefined;
    }

    mode = nextMode;
    boostTimerEnd = nextBoostEnd;
    settingsFresh = true;

    if (isExplicitOffMode(mode) === true) {
      latch = undefined;
      carriedSchedule = undefined;
    }

    if (isKnownScheduleMode(mode) === true && waterFresh === true) {
      let nowSec = Math.floor(nowMs / 1000);
      if (nextTransitionTime !== undefined && nextTransitionTime <= nowSec) {
        if (pendingSinceMs === undefined) {
          pendingSinceMs = nowMs;
        }
      } else {
        pendingSinceMs = undefined;
      }
    }
  }

  function applyWaterUpdate(nextControlActive, nextTransitionTimestamp, nextAwayActive, nowMs) {
    let prevNext = nextTransitionTime;
    let newNext = parseEpochSeconds(nextTransitionTimestamp);
    let nowSec = Math.floor(nowMs / 1000);

    let hasNext = newNext !== undefined;
    let nextControl = nextControlActive === true;
    let nextAway = nextAwayActive === true;

    awayActive = nextAway;
    if (awayActive === true) {
      latch = undefined;
      carriedSchedule = undefined;
    }

    let wasBoostOn = settingsFresh === true && boostTimerEnd !== undefined;
    if (wasBoostOn === true && latch !== undefined) {
      if (hasNext === true && prevNext !== undefined) {
        if (newNext > prevNext && prevNext <= nowSec) {
          latch = latch === 'on' ? 'off' : 'on';
        } else if (newNext !== prevNext) {
          latch = undefined;
        }
      } else if (hasNext === false) {
        latch = undefined;
      }
    }

    if (wasBoostOn === false) {
      carriedSchedule = undefined;
    }

    controlActive = nextControl;
    nextTransitionTime = newNext;
    waterFresh = hasNext;
    pendingSinceMs = undefined;

    if (waterFresh === true && nextTransitionTime <= nowSec) {
      pendingSinceMs = nowMs;
    }
  }

  function applyEcoUpdate(nextEcoMode) {
    ecoActive = isEcoActive(nextEcoMode);
    if (ecoActive === true) {
      latch = undefined;
      carriedSchedule = undefined;
    }
  }

  function snapshotOutputs(nowMs) {
    if (graceUntilMs !== undefined && nowMs < graceUntilMs && graceSnapshot !== undefined) {
      let boostState = graceSnapshot.boost;
      let remaining =
        boostState === 'on' && graceSnapshot.boostTimerEnd !== undefined
          ? Math.floor(nowMs / 1000) < graceSnapshot.boostTimerEnd
            ? graceSnapshot.boostTimerEnd - Math.floor(nowMs / 1000)
            : null
          : null;
      return {
        boost: boostState,
        remaining,
        schedule: graceSnapshot.schedule,
        scheduleTime: graceSnapshot.scheduleTime,
      };
    }

    if (graceUntilMs !== undefined && nowMs >= graceUntilMs) {
      graceUntilMs = undefined;
      graceSnapshot = undefined;
      resetStreamFreshness();
    }

    let { boost, remaining } = evaluateBoost(nowMs);
    let { schedule, scheduleTime } = evaluateSchedule(nowMs);
    return { boost, remaining, schedule, scheduleTime };
  }

  return {
    applyDeviceData(deviceData, nowMs = Date.now()) {
      if (typeof deviceData !== 'object' || deviceData === null) {
        return;
      }
      graceUntilMs = undefined;
      graceSnapshot = undefined;

      capabilitiesKnown = true;
      hasHotWaterControl = deviceData.has_hot_water_control === true;

      let changedFields = Array.isArray(deviceData.hot_water_changed_fields)
        ? new Set(deviceData.hot_water_changed_fields)
        : undefined;

      let settingsUpdated =
        deviceData.hot_water_settings_present === true &&
        (changedFields === undefined || changedFields.has('hot_water_settings') === true);
      let waterUpdated =
        deviceData.hot_water_trait_present === true &&
        (changedFields === undefined || changedFields.has('hot_water_trait') === true);
      let ecoUpdated =
        deviceData.hot_water_eco_present === true &&
        (changedFields === undefined || changedFields.has('eco_mode_state') === true);

      if (ecoUpdated === true) {
        applyEcoUpdate(deviceData.hot_water_eco_mode);
      }
      if (settingsUpdated === true) {
        applySettingsUpdate(deviceData.hot_water_mode, deviceData.hot_water_boost_end, nowMs);
      }
      if (waterUpdated === true) {
        applyWaterUpdate(
          deviceData.hot_water_control_active,
          deviceData.hot_water_next_transition,
          deviceData.hot_water_away_active,
          nowMs,
        );
      }
    },

    onStreamLoss({ planned = false } = {}, nowMs = Date.now()) {
      if (planned === true) {
        let current = snapshotOutputs(nowMs);
        graceSnapshot = { ...current, boostTimerEnd };
        graceUntilMs = nowMs + PLANNED_RENEWAL_GRACE_MS;
      } else {
        graceUntilMs = undefined;
        graceSnapshot = undefined;
        resetStreamFreshness();
      }
    },

    onRestart() {
      graceUntilMs = undefined;
      graceSnapshot = undefined;
      latch = undefined;
      carriedSchedule = undefined;
      resetStreamFreshness();
    },

    getState(nowMs = Date.now()) {
      return snapshotOutputs(nowMs);
    },

    nextCheckDelayMs(nowMs = Date.now()) {
      if (graceUntilMs !== undefined && nowMs < graceUntilMs) {
        return Math.max(1, graceUntilMs - nowMs);
      }
      if (pendingSinceMs !== undefined) {
        let elapsed = nowMs - pendingSinceMs;
        if (elapsed < PENDING_TIMEOUT_MS) {
          return Math.max(1, PENDING_TIMEOUT_MS - elapsed);
        }
      }
      if (waterFresh === true && nextTransitionTime !== undefined && isKnownScheduleMode(mode) === true) {
        let transitionMs = nextTransitionTime * 1000;
        if (transitionMs > nowMs) {
          return transitionMs - nowMs;
        }
      }
      return undefined;
    },

    getInternalState() {
      return {
        hasHotWaterControl,
        settingsFresh,
        waterFresh,
        latch,
        carriedSchedule,
        pendingSinceMs,
        graceUntilMs,
      };
    },
  };
}
