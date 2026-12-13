// Nest Essentials fork regression fixtures and reference state model for
// Task 015/016 hot water semantics. Fabricated fixtures only.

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

export function makeCapabilities({ hasHotWaterControl = true, hasHotWaterTemperature = false } = {}) {
  return {
    ...(hasHotWaterControl === true ? { hasHotWaterControl: true } : {}),
    ...(hasHotWaterTemperature === true ? { hasHotWaterTemperature: true } : {}),
  };
}

export function makeHotWaterSettings({ mode = HOT_WATER_MODE.SCHEDULE, boostTimerEnd = {} } = {}) {
  let settings = {};
  if (mode !== undefined) {
    settings.mode = mode;
  }
  if (boostTimerEnd !== undefined) {
    settings.boostTimerEnd = boostTimerEnd;
  }
  return settings;
}

export function makeHotWaterTrait({ controlActive, nextTransitionTime, awayActive, boilerActive } = {}) {
  let trait = {};
  if (controlActive === true) {
    trait.controlActive = true;
  }
  if (nextTransitionTime !== undefined) {
    trait.nextTransitionTime =
      typeof nextTransitionTime === 'number' ? { seconds: String(nextTransitionTime) } : nextTransitionTime;
  }
  if (awayActive === true) {
    trait.awayActive = true;
  }
  if (boilerActive === true) {
    trait.boilerActive = true;
  }
  return trait;
}

export function makeEcoTrait({ ecoMode } = {}) {
  return ecoMode !== undefined ? { ecoMode } : {};
}

export function makeTraitState({
  resourceId = 'DEVICE_TH_FIXTURE',
  traitLabel,
  patch,
  stateTypes = ['CONFIRMED'],
} = {}) {
  return {
    traitId: { resourceId, traitLabel },
    stateTypes,
    patch: { values: patch },
  };
}

export function makeSnapshot({
  hasHotWaterControl = true,
  hasHotWaterTemperature = false,
  settings = makeHotWaterSettings(),
  water = makeHotWaterTrait(),
  eco = makeEcoTrait(),
} = {}) {
  let states = [
    makeTraitState({
      traitLabel: 'hvac_equipment_capabilities',
      patch: makeCapabilities({ hasHotWaterControl, hasHotWaterTemperature }),
    }),
  ];
  if (settings !== undefined) {
    states.push(makeTraitState({ traitLabel: 'hot_water_settings', patch: settings }));
  }
  if (water !== undefined) {
    states.push(makeTraitState({ traitLabel: 'hot_water', patch: water }));
  }
  if (eco !== undefined) {
    states.push(makeTraitState({ traitLabel: 'eco_mode_state', patch: eco }));
  }
  return states;
}

function parseEpochSeconds(timestamp) {
  if (timestamp === undefined || timestamp === null) {
    return undefined;
  }
  let seconds = Number(timestamp.seconds);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

function isKnownScheduleMode(mode) {
  return mode === HOT_WATER_MODE.SCHEDULE || mode === 2;
}

function isExplicitOffMode(mode) {
  return mode === HOT_WATER_MODE.OFF || mode === 1;
}

function isEcoActive(ecoTrait) {
  let mode = ecoTrait?.ecoMode;
  return mode !== undefined && mode !== ECO_MODE.INACTIVE && mode !== 0;
}

// Reference implementation of the Task 015 hot water state model.
// Used by Task 016 regression fixtures to verify every rule, ordering,
// reconnection, and assumption failure mode independently of HAP selection.
export function createHotWaterModel({ resourceId = 'DEVICE_TH_FIXTURE', initialStreamId = 1 } = {}) {
  let currentStreamId = initialStreamId;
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

  // Latch state during boost: 'on' | 'off' | undefined
  let latch = undefined;
  // Carried schedule state after boost end until next water patch: 'on' | 'off' | undefined
  let carriedSchedule = undefined;
  // Timestamp (ms) when nextTransitionTime <= now was first observed without a newer water patch
  let pendingSinceMs = undefined;
  // Planned renewal grace state (P1)
  let graceUntilMs = undefined;
  let graceSnapshot = undefined;

  function resetStreamFreshness() {
    settingsFresh = false;
    waterFresh = false;
    pendingSinceMs = undefined;
  }

  function applySettingsPatch(patch, nowMs) {
    let prevBoostEnd = boostTimerEnd;
    let nextBoostEnd = parseEpochSeconds(patch?.boostTimerEnd);

    let wasBoostOn = settingsFresh && prevBoostEnd !== undefined;
    let isBoostOn = nextBoostEnd !== undefined;

    if (wasBoostOn === false && isBoostOn === true) {
      // Rule 4: latch pre-boost schedule state before boost's water update arrives.
      let preBoost = evaluateSchedule(nowMs, { ignoreLatch: true });
      if (preBoost.schedule === 'on' || preBoost.schedule === 'off') {
        if (isExplicitOffMode(mode) === false && awayActive === false && ecoActive === false) {
          latch = preBoost.schedule;
        } else {
          latch = undefined;
        }
      } else {
        latch = undefined;
      }
      carriedSchedule = undefined;
    } else if (wasBoostOn === true && isBoostOn === false) {
      // Rule 6: drop latch and carry its state forward until the next water patch.
      carriedSchedule = latch;
      latch = undefined;
    } else if (wasBoostOn === true && isBoostOn === true) {
      // Assumption A9: extending a running boost keeps the latch.
    }

    mode = patch?.mode;
    boostTimerEnd = nextBoostEnd;
    settingsFresh = true;

    if (isExplicitOffMode(mode) === true || (mode !== undefined && isKnownScheduleMode(mode) === false)) {
      if (isExplicitOffMode(mode) === true) {
        latch = undefined;
        carriedSchedule = undefined;
      }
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

  function applyWaterPatch(patch, nowMs) {
    let prevNext = nextTransitionTime;
    let newNext = parseEpochSeconds(patch?.nextTransitionTime);
    let nowSec = Math.floor(nowMs / 1000);

    // Partial-patch guard (Assumption A6): missing nextTransitionTime when schedule is active
    // means we cannot trust this patch as a full water trait.
    let hasNext = newNext !== undefined;
    let nextControl = patch?.controlActive === true;
    let nextAway = patch?.awayActive === true;

    awayActive = nextAway;
    if (awayActive === true) {
      latch = undefined;
      carriedSchedule = undefined;
    }

    let wasBoostOn = settingsFresh && boostTimerEnd !== undefined;
    if (wasBoostOn === true && latch !== undefined) {
      if (hasNext === true && prevNext !== undefined) {
        if (newNext > prevNext && prevNext <= nowSec) {
          // Rule 5: boundary crossed during boost -> toggle latch.
          latch = latch === 'on' ? 'off' : 'on';
        } else if (newNext !== prevNext) {
          // Rule 5 / D3: schedule edit (decrease, or increase while prev > now) -> discard latch.
          latch = undefined;
        }
      } else if (hasNext === false) {
        // Assumption A6 failure mode: partial water patch lacks nextTransitionTime.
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

  function applyEcoPatch(patch) {
    ecoActive = isEcoActive(patch);
    if (ecoActive === true) {
      latch = undefined;
      carriedSchedule = undefined;
    }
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

    // Rule 9 (P2): Away or Eco active -> unknown, boost unaffected.
    if (awayActive === true || ecoActive === true) {
      return { schedule: 'unknown', scheduleTime: null };
    }

    // Rule 1 (R1 & D1): mode gate.
    if (isExplicitOffMode(mode) === true) {
      return { schedule: 'off', scheduleTime: { kind: 'no-next-run' } };
    }
    if (isKnownScheduleMode(mode) === false) {
      return { schedule: 'unknown', scheduleTime: null };
    }

    let boostOn = boostTimerEnd !== undefined;
    let nowSec = Math.floor(nowMs / 1000);

    // Rule 7 (D2): pending check when nextTransitionTime <= now.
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

  function snapshotOutputs(nowMs) {
    // During P1 planned-renewal grace, hold pre-loss outputs while remaining counts down.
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

  // Deduplicate traits within a single frame: ACCEPTED overrides CONFIRMED
  // for the same resourceId/traitLabel (matches src/api/protobuf.js:236-248).
  function normalizeFrame(traitStates) {
    let acceptedKeys = new Set(
      traitStates
        .filter((trait) => Array.isArray(trait.stateTypes) && trait.stateTypes.includes('ACCEPTED'))
        .map((trait) => trait.traitId.resourceId + '/' + trait.traitId.traitLabel),
    );
    return [
      ...traitStates.filter(
        (trait) => acceptedKeys.has(trait.traitId.resourceId + '/' + trait.traitId.traitLabel) === false,
      ),
      ...traitStates.filter((trait) => Array.isArray(trait.stateTypes) && trait.stateTypes.includes('ACCEPTED')),
    ];
  }

  return {
    applyFrame(traitStates, nowMs, { streamId = currentStreamId } = {}) {
      if (streamId !== currentStreamId) {
        return false;
      }
      graceUntilMs = undefined;
      graceSnapshot = undefined;

      for (let trait of normalizeFrame(traitStates)) {
        if (trait?.traitId?.resourceId !== resourceId) {
          continue;
        }
        let label = trait.traitId.traitLabel;
        let patch = trait.patch?.values ?? {};
        if (label === 'hvac_equipment_capabilities') {
          capabilitiesKnown = true;
          hasHotWaterControl = patch.hasHotWaterControl === true;
        } else if (label === 'hot_water_settings') {
          applySettingsPatch(patch, nowMs);
        } else if (label === 'hot_water') {
          applyWaterPatch(patch, nowMs);
        } else if (label === 'eco_mode_state') {
          applyEcoPatch(patch);
        }
      }
      return true;
    },

    onStreamLoss({ planned = false } = {}, nowMs) {
      if (planned === true) {
        let current = snapshotOutputs(nowMs);
        graceSnapshot = { ...current, boostTimerEnd };
        graceUntilMs = nowMs + PLANNED_RENEWAL_GRACE_MS;
      } else {
        graceUntilMs = undefined;
        graceSnapshot = undefined;
        resetStreamFreshness();
      }
      currentStreamId += 1;
    },

    onReconnectSnapshot(traitStates, nowMs, { streamId = currentStreamId } = {}) {
      if (streamId !== currentStreamId) {
        return false;
      }
      let preLossNext = nextTransitionTime;
      let hadLatch = latch !== undefined;

      graceUntilMs = undefined;
      graceSnapshot = undefined;
      resetStreamFreshness();

      // Apply snapshot traits, but check D3 latch survival across stream gap.
      for (let trait of normalizeFrame(traitStates)) {
        if (trait?.traitId?.resourceId !== resourceId) {
          continue;
        }
        let label = trait.traitId.traitLabel;
        let patch = trait.patch?.values ?? {};
        if (label === 'hvac_equipment_capabilities') {
          capabilitiesKnown = true;
          hasHotWaterControl = patch.hasHotWaterControl === true;
        } else if (label === 'eco_mode_state') {
          applyEcoPatch(patch);
        } else if (label === 'hot_water_settings') {
          mode = patch?.mode;
          boostTimerEnd = parseEpochSeconds(patch?.boostTimerEnd);
          settingsFresh = true;
        } else if (label === 'hot_water') {
          let newNext = parseEpochSeconds(patch?.nextTransitionTime);
          if (hadLatch === true && boostTimerEnd !== undefined) {
            if (newNext === undefined || newNext !== preLossNext) {
              latch = undefined;
            }
          } else {
            latch = undefined;
          }
          controlActive = patch?.controlActive === true;
          awayActive = patch?.awayActive === true;
          if (awayActive === true) {
            latch = undefined;
          }
          nextTransitionTime = newNext;
          waterFresh = newNext !== undefined;
        }
      }
      return true;
    },

    onRestart(traitStates, nowMs) {
      currentStreamId += 1;
      graceUntilMs = undefined;
      graceSnapshot = undefined;
      latch = undefined;
      carriedSchedule = undefined;
      resetStreamFreshness();
      return this.applyFrame(traitStates, nowMs, { streamId: currentStreamId });
    },

    getState(nowMs) {
      return snapshotOutputs(nowMs);
    },

    getInternalState() {
      return {
        currentStreamId,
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
