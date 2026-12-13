// Nest Essentials fork regression fixtures for Task 015/016 hot water
// state model semantics (A3). Fabricated fixtures only.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { getProtoType } from '../src/protobuf.js';
import {
  ECO_MODE,
  HOT_WATER_MODE,
  PENDING_TIMEOUT_MS,
  PLANNED_RENEWAL_GRACE_MS,
  createHotWaterModel,
  makeEcoTrait,
  makeHotWaterSettings,
  makeHotWaterTrait,
  makeSnapshot,
  makeTraitState,
} from './helpers/hot-water-fixtures.js';

const ROOT_PROTO = fileURLToPath(new URL('../src/protobuf/root.proto', import.meta.url));
const BASE_SEC = 1_700_000_000;
const BASE_MS = BASE_SEC * 1000;

test('proto3 decoding: all-false HotWaterTrait decodes to {} and unknown HotWaterMode decodes numerically', () => {
  let HotWaterTrait = getProtoType(ROOT_PROTO, 'nest.trait.hvac.HotWaterTrait');
  let HotWaterSettingsTrait = getProtoType(ROOT_PROTO, 'nest.trait.hvac.HotWaterSettingsTrait');
  assert.ok(HotWaterTrait, 'HotWaterTrait should load from root.proto');
  assert.ok(HotWaterSettingsTrait, 'HotWaterSettingsTrait should load from root.proto');

  let encodedEmptyWater = HotWaterTrait.encode({ controlActive: false, boilerActive: false, awayActive: false }).finish();
  let decodedEmptyWater = HotWaterTrait.toObject(HotWaterTrait.decode(encodedEmptyWater), { enums: String });
  assert.deepEqual(decodedEmptyWater, {});

  let encodedUnknownMode = HotWaterSettingsTrait.encode({ mode: 99, boostTimerEnd: {} }).finish();
  let decodedUnknownMode = HotWaterSettingsTrait.toObject(HotWaterSettingsTrait.decode(encodedUnknownMode), {
    enums: String,
  });
  assert.equal(decodedUnknownMode.mode, 99);
  assert.deepEqual(decodedUnknownMode.boostTimerEnd, {});
});

test('scope gate: missing or false hasHotWaterControl (including combi boilerActive) keeps all outputs unavailable', () => {
  let model = createHotWaterModel();
  model.applyFrame(
    makeSnapshot({
      hasHotWaterControl: false,
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.OFF, boostTimerEnd: { seconds: String(BASE_SEC + 1800) } }),
      water: makeHotWaterTrait({ boilerActive: true, controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
    }),
    BASE_MS,
  );
  assert.deepEqual(model.getState(BASE_MS), {
    boost: 'unavailable',
    remaining: null,
    schedule: 'unavailable',
    scheduleTime: null,
  });
});

test('state summary row 1 & R1: mode OFF sets schedule off, "no next run", ignores nextTransitionTime and discards latch', () => {
  let model = createHotWaterModel();
  // Start in SCHEDULE inside a period, start boost (creates latch), then switch mode OFF.
  model.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
    }),
    BASE_MS,
  );
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({
          mode: HOT_WATER_MODE.SCHEDULE,
          boostTimerEnd: { seconds: String(BASE_SEC + 1800) },
        }),
      }),
    ],
    BASE_MS + 1000,
  );
  assert.equal(model.getInternalState().latch, 'on');

  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({
          mode: HOT_WATER_MODE.OFF,
          boostTimerEnd: { seconds: String(BASE_SEC + 1800) },
        }),
      }),
    ],
    BASE_MS + 2000,
  );
  assert.deepEqual(model.getState(BASE_MS + 2000), {
    boost: 'on',
    remaining: 1798,
    schedule: 'off',
    scheduleTime: { kind: 'no-next-run' },
  });
  assert.equal(model.getInternalState().latch, undefined);
});

test('state summary row 2 & D1: missing, UNSPECIFIED or unrecognised mode sets schedule unknown without affecting boost', () => {
  for (let mode of [undefined, HOT_WATER_MODE.UNSPECIFIED, 99]) {
    let model = createHotWaterModel();
    model.applyFrame(
      makeSnapshot({
        settings: makeHotWaterSettings({ mode, boostTimerEnd: { seconds: String(BASE_SEC + 900) } }),
        water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
      }),
      BASE_MS,
    );
    assert.deepEqual(model.getState(BASE_MS), {
      boost: 'on',
      remaining: 900,
      schedule: 'unknown',
      scheduleTime: null,
    });
  }
});

test('state summary rows 3 & 4: no boost evaluates controlActive and nextTransitionTime', () => {
  let model = createHotWaterModel();
  model.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
    }),
    BASE_MS,
  );
  assert.deepEqual(model.getState(BASE_MS), {
    boost: 'off',
    remaining: null,
    schedule: 'on',
    scheduleTime: { kind: 'switches-off', epochSeconds: BASE_SEC + 3600 },
  });

  // All-false HotWaterTrait patch omits controlActive -> false -> schedule off.
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water',
        patch: makeHotWaterTrait({ controlActive: false, nextTransitionTime: BASE_SEC + 7200 }),
      }),
    ],
    BASE_MS + 3600_000,
  );
  assert.deepEqual(model.getState(BASE_MS + 3600_000), {
    boost: 'off',
    remaining: null,
    schedule: 'off',
    scheduleTime: { kind: 'next-runs', epochSeconds: BASE_SEC + 7200 },
  });
});

test('state summary row 5 & D2: nextTransitionTime <= now enters pending and becomes unknown at 5 min (discarding boost latch)', () => {
  let model = createHotWaterModel();
  let boundary = BASE_SEC + 600;
  model.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: boundary }),
    }),
    BASE_MS,
  );
  // Start boost before boundary so latch is held.
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({
          mode: HOT_WATER_MODE.SCHEDULE,
          boostTimerEnd: { seconds: String(BASE_SEC + 1800) },
        }),
      }),
    ],
    BASE_MS + 1000,
  );
  assert.equal(model.getInternalState().latch, 'on');

  // At boundary, no newer water patch has arrived -> pending, time hidden.
  let atBoundaryMs = boundary * 1000;
  assert.deepEqual(model.getState(atBoundaryMs), {
    boost: 'on',
    remaining: 1200,
    schedule: 'pending',
    scheduleTime: null,
  });

  // Just before 5 min -> still pending.
  assert.equal(model.getState(atBoundaryMs + PENDING_TIMEOUT_MS - 1000).schedule, 'pending');

  // At 5 min -> unknown and latch discarded (D2 + D3).
  assert.deepEqual(model.getState(atBoundaryMs + PENDING_TIMEOUT_MS), {
    boost: 'on',
    remaining: 900,
    schedule: 'unknown',
    scheduleTime: null,
  });
  assert.equal(model.getInternalState().latch, undefined);
});

test('state summary rows 6 & 7: latch creation fails if pre-boost schedule is pending or unknown', () => {
  let model = createHotWaterModel();
  // Snapshot with no water patch -> schedule unknown.
  model.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: undefined,
    }),
    BASE_MS,
  );
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({
          mode: HOT_WATER_MODE.SCHEDULE,
          boostTimerEnd: { seconds: String(BASE_SEC + 1800) },
        }),
      }),
    ],
    BASE_MS + 1000,
  );
  assert.equal(model.getInternalState().latch, undefined);
  assert.equal(model.getState(BASE_MS + 1000).schedule, 'unknown');
});

test('boost latch: settings precedes water by 1.5 s, boundary toggles latch, unchanged repeat preserves latch', () => {
  let model = createHotWaterModel();
  let boundary = BASE_SEC + 600;
  let nextBoundary = BASE_SEC + 3600;

  // Outside a period initially.
  model.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: false, nextTransitionTime: boundary }),
    }),
    BASE_MS,
  );

  // Boost starts: settings arrives first (latch = 'off'), water arrives 1.5 s later with controlActive: true.
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({
          mode: HOT_WATER_MODE.SCHEDULE,
          boostTimerEnd: { seconds: String(BASE_SEC + 1800) },
        }),
      }),
    ],
    BASE_MS + 10_000,
  );
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water',
        patch: makeHotWaterTrait({ controlActive: true, nextTransitionTime: boundary }),
      }),
    ],
    BASE_MS + 11_500,
  );
  assert.equal(model.getState(BASE_MS + 11_500).schedule, 'off');

  // Unchanged repeat during boost -> latch stays 'off'.
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water',
        patch: makeHotWaterTrait({ controlActive: true, nextTransitionTime: boundary }),
      }),
    ],
    BASE_MS + 300_000,
  );
  assert.equal(model.getState(BASE_MS + 300_000).schedule, 'off');

  // Boundary crossed during boost -> nextTransitionTime advances -> latch toggles to 'on'.
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water',
        patch: makeHotWaterTrait({ controlActive: true, nextTransitionTime: nextBoundary }),
      }),
    ],
    (boundary + 28) * 1000,
  );
  assert.deepEqual(model.getState((boundary + 28) * 1000), {
    boost: 'on',
    remaining: BASE_SEC + 1800 - (boundary + 28),
    schedule: 'on',
    scheduleTime: { kind: 'switches-off', epochSeconds: nextBoundary },
  });
});

test('boost-end ordering A (cases E/F/H/I): water patch 0.2 s BEFORE boostTimerEnd clear carries latched state', () => {
  let model = createHotWaterModel();
  let boundary = BASE_SEC + 600;
  let nextBoundary = BASE_SEC + 3600;
  let boostEnd = BASE_SEC + 1800;

  model.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: false, nextTransitionTime: boundary }),
    }),
    BASE_MS,
  );
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(boostEnd) } }),
      }),
    ],
    BASE_MS + 1000,
  );
  // Boundary advances during boost -> latch becomes 'on'.
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water',
        patch: makeHotWaterTrait({ controlActive: true, nextTransitionTime: nextBoundary }),
      }),
    ],
    (boundary + 30) * 1000,
  );

  // At boost expiry: water patch arrives 0.2 s BEFORE boostTimerEnd clear (nextTransitionTime unchanged).
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water',
        patch: makeHotWaterTrait({ controlActive: true, nextTransitionTime: nextBoundary }),
      }),
    ],
    boostEnd * 1000 - 200,
  );
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      }),
    ],
    boostEnd * 1000,
  );

  assert.deepEqual(model.getState(boostEnd * 1000), {
    boost: 'off',
    remaining: null,
    schedule: 'on',
    scheduleTime: { kind: 'switches-off', epochSeconds: nextBoundary },
  });
});

test('boost-end ordering B (case G): boostTimerEnd clear precedes water patch by 1.3 s and carries latched state', () => {
  let model = createHotWaterModel();
  let nextBoundary = BASE_SEC + 3600;
  let boostEnd = BASE_SEC + 1800;

  model.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: false, nextTransitionTime: nextBoundary }),
    }),
    BASE_MS,
  );
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(boostEnd) } }),
      }),
    ],
    BASE_MS + 1000,
  );
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water',
        patch: makeHotWaterTrait({ controlActive: true, nextTransitionTime: nextBoundary }),
      }),
    ],
    BASE_MS + 2500,
  );

  // Cancel boost: clear arrives first while controlActive is still true from boost.
  let cancelMs = BASE_MS + 300_000;
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      }),
    ],
    cancelMs,
  );
  // Carried state keeps schedule 'off' during the 1.3 s gap before water patch arrives.
  assert.equal(model.getState(cancelMs + 500).boost, 'off');
  assert.equal(model.getState(cancelMs + 500).schedule, 'off');

  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water',
        patch: makeHotWaterTrait({ controlActive: false, nextTransitionTime: nextBoundary }),
      }),
    ],
    cancelMs + 1300,
  );
  assert.deepEqual(model.getState(cancelMs + 1300), {
    boost: 'off',
    remaining: null,
    schedule: 'off',
    scheduleTime: { kind: 'next-runs', epochSeconds: nextBoundary },
  });
});

test('P1 planned renewal grace: holds outputs for 30 s while remaining counts down, then goes unknown if no snapshot', () => {
  let model = createHotWaterModel();
  let boostEnd = BASE_SEC + 1800;
  model.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(boostEnd) } }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
    }),
    BASE_MS,
  );
  // Establish latch via fresh boost start.
  let model2 = createHotWaterModel();
  model2.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
    }),
    BASE_MS,
  );
  model2.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(boostEnd) } }),
      }),
    ],
    BASE_MS + 1000,
  );

  let renewalAtMs = BASE_MS + 55 * 60 * 1000 - 1_600_000;
  model2.onStreamLoss({ planned: true }, renewalAtMs);

  // Within 30 s grace: outputs held, remaining keeps counting down.
  let duringGrace = model2.getState(renewalAtMs + 15_000);
  assert.equal(duringGrace.boost, 'on');
  assert.equal(duringGrace.schedule, 'on');
  assert.equal(duringGrace.remaining, boostEnd - Math.floor((renewalAtMs + 15_000) / 1000));

  // After 30 s with no snapshot: everything goes unknown.
  let afterGrace = model2.getState(renewalAtMs + PLANNED_RENEWAL_GRACE_MS);
  assert.deepEqual(afterGrace, {
    boost: 'unknown',
    remaining: null,
    schedule: 'unknown',
    scheduleTime: null,
  });
});

test('P2 Away and Eco: forces schedule and time unknown and discards latch, leaving boost unaffected', () => {
  for (let patch of [
    { label: 'hot_water', value: makeHotWaterTrait({ awayActive: true, controlActive: false, nextTransitionTime: BASE_SEC + 3600 }) },
    { label: 'eco_mode_state', value: makeEcoTrait({ ecoMode: ECO_MODE.MANUAL_ECO }) },
  ]) {
    let model = createHotWaterModel();
    model.applyFrame(
      makeSnapshot({
        settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
        water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
      }),
      BASE_MS,
    );
    model.applyFrame(
      [
        makeTraitState({
          traitLabel: 'hot_water_settings',
          patch: makeHotWaterSettings({
            mode: HOT_WATER_MODE.SCHEDULE,
            boostTimerEnd: { seconds: String(BASE_SEC + 1800) },
          }),
        }),
      ],
      BASE_MS + 1000,
    );
    assert.equal(model.getInternalState().latch, 'on');

    model.applyFrame([makeTraitState({ traitLabel: patch.label, patch: patch.value })], BASE_MS + 2000);
    assert.deepEqual(model.getState(BASE_MS + 2000), {
      boost: 'on',
      remaining: 1798,
      schedule: 'unknown',
      scheduleTime: null,
    });
    assert.equal(model.getInternalState().latch, undefined);
  }
});

test('ordering, silence, reconnect, restart and retired streams', () => {
  let model = createHotWaterModel({ initialStreamId: 1 });
  let nextBoundary = BASE_SEC + 7200;

  // Within one frame, ACCEPTED overrides CONFIRMED.
  model.applyFrame(
    [
      makeTraitState({ traitLabel: 'hvac_equipment_capabilities', patch: { hasHotWaterControl: true } }),
      makeTraitState({
        traitLabel: 'hot_water_settings',
        stateTypes: ['CONFIRMED'],
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.OFF, boostTimerEnd: {} }),
      }),
      makeTraitState({
        traitLabel: 'hot_water_settings',
        stateTypes: ['ACCEPTED'],
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      }),
      makeTraitState({
        traitLabel: 'hot_water',
        patch: makeHotWaterTrait({ controlActive: true, nextTransitionTime: nextBoundary }),
      }),
    ],
    BASE_MS,
  );
  assert.equal(model.getState(BASE_MS).schedule, 'on');

  // 29.9 min silence never marks outputs stale.
  assert.equal(model.getState(BASE_MS + 1_794_000).schedule, 'on');

  // Retired stream frame is rejected.
  model.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(BASE_SEC + 1800) } }),
      }),
    ],
    BASE_MS + 1000,
  );
  let appliedRetired = model.applyFrame(
    [makeTraitState({ traitLabel: 'hot_water_settings', patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.OFF }) })],
    BASE_MS + 2000,
    { streamId: 0 },
  );
  assert.equal(appliedRetired, false);
  assert.equal(model.getState(BASE_MS + 2000).schedule, 'on');

  // Reconnect with unchanged nextTransitionTime preserves latch; changed nextTransitionTime discards latch (D3).
  model.onStreamLoss({ planned: true }, BASE_MS + 3000);
  model.onReconnectSnapshot(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(BASE_SEC + 1800) } }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: nextBoundary }),
    }),
    BASE_MS + 5000,
  );
  assert.equal(model.getState(BASE_MS + 5000).schedule, 'on');

  model.onStreamLoss({ planned: false }, BASE_MS + 6000);
  assert.equal(model.getState(BASE_MS + 6000).boost, 'unknown');
  model.onReconnectSnapshot(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(BASE_SEC + 1800) } }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: nextBoundary + 600 }),
    }),
    BASE_MS + 8000,
  );
  assert.equal(model.getState(BASE_MS + 8000).schedule, 'unknown');

  // Plugin restart mid-boost: no latch survives, schedule stays unknown until boost ends and water patch arrives.
  model.onRestart(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(BASE_SEC + 1800) } }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: nextBoundary }),
    }),
    BASE_MS + 10_000,
  );
  assert.equal(model.getState(BASE_MS + 10_000).boost, 'on');
  assert.equal(model.getState(BASE_MS + 10_000).schedule, 'unknown');
});

test('fabricated assumption failure modes: A1, A2, A5, A6, A7, A9, A11', () => {
  // A1 (coalesced boundaries): single advance toggles latch once (model documents single-toggle behaviour).
  let a1 = createHotWaterModel();
  a1.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: false, nextTransitionTime: BASE_SEC + 300 }),
    }),
    BASE_MS,
  );
  a1.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(BASE_SEC + 1800) } }),
      }),
    ],
    BASE_MS + 1000,
  );
  a1.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water',
        patch: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 900 }),
      }),
    ],
    (BASE_SEC + 650) * 1000,
  );
  assert.equal(a1.getState((BASE_SEC + 650) * 1000).schedule, 'on');

  // A2 (schedule edit during boost): earlier (decrease) or later (increase while prev > now) discards latch -> unknown.
  for (let editedNext of [BASE_SEC + 1200, BASE_SEC + 5400]) {
    let a2 = createHotWaterModel();
    a2.applyFrame(
      makeSnapshot({
        settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
        water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
      }),
      BASE_MS,
    );
    a2.applyFrame(
      [
        makeTraitState({
          traitLabel: 'hot_water_settings',
          patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(BASE_SEC + 1800) } }),
        }),
      ],
      BASE_MS + 1000,
    );
    a2.applyFrame(
      [makeTraitState({ traitLabel: 'hot_water', patch: makeHotWaterTrait({ controlActive: true, nextTransitionTime: editedNext }) })],
      BASE_MS + 60_000,
    );
    assert.equal(a2.getState(BASE_MS + 60_000).schedule, 'unknown');
  }

  // A5 (mode returning to SCHEDULE): future stored nextTransitionTime uses stored patch; past enters pending.
  let a5 = createHotWaterModel();
  a5.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: false, nextTransitionTime: BASE_SEC + 1000 }),
    }),
    BASE_MS,
  );
  a5.applyFrame(
    [makeTraitState({ traitLabel: 'hot_water_settings', patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.OFF }) })],
    BASE_MS + 10_000,
  );
  a5.applyFrame(
    [makeTraitState({ traitLabel: 'hot_water_settings', patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE }) })],
    BASE_MS + 20_000,
  );
  assert.equal(a5.getState(BASE_MS + 20_000).schedule, 'off');

  a5.applyFrame(
    [makeTraitState({ traitLabel: 'hot_water_settings', patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.OFF }) })],
    BASE_MS + 30_000,
  );
  a5.applyFrame(
    [makeTraitState({ traitLabel: 'hot_water_settings', patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE }) })],
    (BASE_SEC + 1005) * 1000,
  );
  assert.equal(a5.getState((BASE_SEC + 1005) * 1000).schedule, 'pending');

  // A6 (partial water patch missing nextTransitionTime): treated as untrustworthy, schedule becomes unknown.
  let a6 = createHotWaterModel();
  a6.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
    }),
    BASE_MS,
  );
  a6.applyFrame([makeTraitState({ traitLabel: 'hot_water', patch: makeHotWaterTrait({ controlActive: false }) })], BASE_MS + 5000);
  assert.equal(a6.getState(BASE_MS + 5000).schedule, 'unknown');

  // A7 (boostTimerEnd not cleared at expiry): boost stays on, remaining is hidden (never negative, never counts past expiry).
  let a7 = createHotWaterModel();
  let boostEnd = BASE_SEC + 1800;
  a7.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(boostEnd) } }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
    }),
    BASE_MS,
  );
  assert.deepEqual(a7.getState((boostEnd + 5) * 1000).remaining, null);
  assert.equal(a7.getState((boostEnd + 5) * 1000).boost, 'on');

  // A9 (boost extension): extending boostTimerEnd while active keeps the latch.
  let a9 = createHotWaterModel();
  a9.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: true, nextTransitionTime: BASE_SEC + 3600 }),
    }),
    BASE_MS,
  );
  a9.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(BASE_SEC + 1800) } }),
      }),
    ],
    BASE_MS + 1000,
  );
  a9.applyFrame(
    [
      makeTraitState({
        traitLabel: 'hot_water_settings',
        patch: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: { seconds: String(BASE_SEC + 3600) } }),
      }),
    ],
    BASE_MS + 600_000,
  );
  assert.equal(a9.getInternalState().latch, 'on');
  assert.equal(a9.getState(BASE_MS + 600_000).remaining, 3000);

  // A11 (clock offset / DST): epoch-second comparison stays exact regardless of local timezone offset.
  let a11 = createHotWaterModel();
  a11.applyFrame(
    makeSnapshot({
      settings: makeHotWaterSettings({ mode: HOT_WATER_MODE.SCHEDULE, boostTimerEnd: {} }),
      water: makeHotWaterTrait({ controlActive: false, nextTransitionTime: BASE_SEC + 2 }),
    }),
    BASE_MS,
  );
  assert.equal(a11.getState(BASE_MS + 1000).schedule, 'off');
  assert.equal(a11.getState(BASE_MS + 2000).schedule, 'pending');
});
