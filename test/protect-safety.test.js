// Nest Essentials fork regression tests for Protect safety state (Task 011).
// Unknown, missing, invalid or stale alarm input must never report a confirmed
// clear. Only a fresh, recognised clear from the device's source clears its alarm.
// Fabricated fixtures only.
import assert from 'node:assert/strict';
import test from 'node:test';
import hap from './helpers/homebridge-hap.js';
import { importSource } from './helpers/import-source.js';
import HomeKitDevice from '../src/HomeKitDevice/HomeKitDevice.js';
import { DATA_SOURCE, DEVICE_TYPE } from '../src/consts.js';
import { config, fixtures } from './helpers/discovery-fixtures.js';
import { getResourceKey } from '../src/utils.js';
import { protectHomeGraphFixture, protectSensorProperty } from './helpers/protect-homegraph-fixture.js';

HomeKitDevice.PLUGIN_NAME = 'protect-safety-test';
HomeKitDevice.PLATFORM_NAME = 'protect-safety-test';

let protectModule = await importSource(new URL('../src/plugins/protect.js', import.meta.url));
let Protect = protectModule.default;
let C = hap.Characteristic;
let protobufFixture = fixtures.find((fixture) => fixture.type === DEVICE_TYPE.PROTECT);

function mapProtobuf(overrides = {}) {
  let raw = {
    STRUCTURE_HOME: { source: DATA_SOURCE.PROTOBUF, value: {} },
    DEVICE_TEST: { source: DATA_SOURCE.PROTOBUF, value: { ...structuredClone(protobufFixture.value), ...overrides } },
  };
  return Object.values(protectModule.processRawData(undefined, raw, structuredClone(config), DEVICE_TYPE.PROTECT))[0];
}

function mapHomeGraph(sensor, state) {
  let raw = protectHomeGraphFixture();
  protectSensorProperty(raw, sensor, 'currentSensorState', state);
  return protectModule.processRawData(undefined, raw, {
    options: {},
    homes: [{ homegraph_home_uuid: getResourceKey('account', 'HomeGraph', 'home', 'STRUCTURE') }],
  })?.['06TESTPROTECT'];
}

let serial = 0;
async function setup(context, data = {}, accessory = undefined) {
  let serialNumber = 'SAFETY-' + serial++;
  let device = new Protect(
    undefined,
    { version: 2.7, hap },
    {
      serialNumber,
      manufacturer: 'Nest',
      model: 'Protect (2nd gen, wired)',
      description: 'Hallway',
      softwareVersion: '3.6.8',
      nest_google_device_uuid: 'DEVICE_TEST',
      online: true,
      wired_or_battery: false,
      replacement_date: Math.floor(Date.now() / 1000) + 86400,
      smoke_test_passed: true,
      co_test_passed: true,
      battery_low: false,
      ...data,
    },
  );
  device.accessory = accessory ?? new hap.Accessory('Protect', hap.uuid.generate(serialNumber));
  let warnings = [];
  device.accessory.on('characteristic-warning', (warning) => warnings.push(warning));
  device.history = () => {};
  context.after(() => device.remove());
  await device.onAdd();
  return { device, warnings };
}

let value = (service, type) => service.getCharacteristic(type).value;

// Protobuf AlarmState: only ALARM_STATE_IDLE is a confirmed clear. Heads-up states
// are pre-alarm conditions and unspecified/unknown/absent values are not evidence.
for (let [field, label] of [
  ['safety_alarm_smoke', 'smoke_status'],
  ['safety_alarm_co', 'co_status'],
]) {
  for (let [state, expected] of [
    ['ALARM_STATE_ALARM', true],
    ['ALARM_STATE_IDLE', false],
    ['ALARM_STATE_HEADS_UP1', true],
    ['ALARM_STATE_HEADS_UP2', true],
    ['ALARM_STATE_UNSPECIFIED', null],
    ['UNRECOGNISED', null],
    [7, null],
    [undefined, null],
  ]) {
    test('011 protobuf ' + label + ' recognises only explicit states: ' + String(state), () => {
      let result = mapProtobuf({ [field]: state === undefined ? {} : { alarmState: state } });
      assert.equal(result.data[label], expected);
      // An unrecognised alarm is explicitly unknown and cannot complete a new identity.
      assert.equal(result.full, expected !== null);
    });
  }
}

test('011 protobuf partial updates map each alarm only from its own trait', () => {
  let raw = {
    STRUCTURE_HOME: { source: DATA_SOURCE.PROTOBUF, value: {} },
    DEVICE_TEST: {
      source: DATA_SOURCE.PROTOBUF,
      value: {
        ...structuredClone(protobufFixture.value),
        safety_alarm_smoke: { alarmState: 'ALARM_STATE_ALARM' },
        safety_alarm_co: { alarmState: 'ALARM_STATE_IDLE' },
      },
    },
  };
  let changed = new Map([['DEVICE_TEST', { fields: new Set(['safety_alarm_co']) }]]);
  // Partial delivery: only the CO trait changed.
  let result = Object.values(protectModule.processRawData(undefined, raw, structuredClone(config), DEVICE_TYPE.PROTECT, changed))[0];
  assert.equal(result.data.co_status, false);
  assert.equal(Object.hasOwn(result.data, 'smoke_status') === false || result.data.smoke_status === true, true);
});

for (let [sensor, label, clear] of [
  [0, 'smoke_status', 'no smoke detected'],
  [1, 'co_status', 'no carbon monoxide detected'],
]) {
  for (let [state, expected] of [
    [clear, false],
    ['high', true],
    ['unknown', null],
    ['', null],
  ]) {
    test('011 HomeGraph ' + label + ' maps only verified states: ' + JSON.stringify(state), () => {
      assert.equal(mapHomeGraph(sensor, state).data[label], expected);
    });
  }
}

// HAP presentation: unknown alarm state must keep the previous alarm and fault.
for (let [alarmField, serviceName, characteristic, detected] of [
  ['smoke_status', 'smokeService', 'SmokeDetected', 1],
  ['co_status', 'carbonMonoxideService', 'CarbonMonoxideDetected', 1],
]) {
  let other = alarmField === 'smoke_status' ? 'co_status' : 'smoke_status';
  let otherService = serviceName === 'smokeService' ? 'carbonMonoxideService' : 'smokeService';
  for (let unknown of [undefined, null, 'invalid', 1]) {
    test('011 HAP ' + alarmField + ' unknown input does not clear an active alarm: ' + String(unknown), async (context) => {
      let flow = await setup(context, { [alarmField]: true, [other]: false });
      await flow.device.onUpdate({ ...flow.device.deviceData, [alarmField]: true });
      assert.equal(value(flow.device[serviceName], C[characteristic]), detected);
      await flow.device.onUpdate({ ...flow.device.deviceData, [alarmField]: unknown });
      assert.equal(value(flow.device[serviceName], C[characteristic]), detected, 'alarm must remain until a confirmed clear');
      assert.equal(value(flow.device[serviceName], C.StatusFault), C.StatusFault.GENERAL_FAULT);
      // The other alarm stays independent.
      assert.equal(value(flow.device[otherService], C.StatusFault), C.StatusFault.NO_FAULT);
      await flow.device.onUpdate({ ...flow.device.deviceData, [alarmField]: false });
      assert.equal(value(flow.device[serviceName], C[characteristic]), 0);
      assert.equal(value(flow.device[serviceName], C.StatusFault), C.StatusFault.NO_FAULT);
      assert.deepEqual(flow.warnings, []);
    });
  }

  test('011 HAP ' + alarmField + ' never starts as confirmed normal without a known state', async (context) => {
    let flow = await setup(context, { [alarmField]: undefined, [other]: false });
    await flow.device.onUpdate({ ...flow.device.deviceData });
    assert.equal(value(flow.device[serviceName], C.StatusFault), C.StatusFault.GENERAL_FAULT);
    assert.equal(value(flow.device[otherService], C.StatusFault), C.StatusFault.NO_FAULT);
  });
}

// Restart: a cached accessory restores the last persisted HAP values. Before a
// fresh mapping arrives, the plugin must not present those values as healthy.
for (let [label, stale] of [
  ['clear', { smoke: 0, co: 0 }],
  ['alarm', { smoke: 1, co: 1 }],
]) {
  test('011 restored cached Protect is not healthy before fresh evidence: cached ' + label, async (context) => {
    let first = await setup(context, { smoke_status: stale.smoke === 1, co_status: stale.co === 1 });
    await first.device.onUpdate({ ...first.device.deviceData });
    let image = hap.Accessory.serialize(first.device.accessory);
    let cached = hap.Accessory.deserialize(structuredClone(image));
    let smoke = cached.getService(hap.Service.SmokeSensor);
    let co = cached.getService(hap.Service.CarbonMonoxideSensor);
    assert.equal(value(smoke, C.SmokeDetected), stale.smoke);
    assert.equal(value(co, C.CarbonMonoxideDetected), stale.co);
    // Construct against the cached accessory without fresh alarm evidence.
    let restored = await setup(context, { smoke_status: undefined, co_status: undefined }, cached);
    for (let service of [restored.device.smokeService, restored.device.carbonMonoxideService]) {
      assert.equal(value(service, C.StatusFault), C.StatusFault.GENERAL_FAULT);
      assert.equal(value(service, C.StatusActive), false);
    }
    // A retained alarm is never cleared by restore.
    assert.equal(value(restored.device.smokeService, C.SmokeDetected), stale.smoke);
    assert.equal(value(restored.device.carbonMonoxideService, C.CarbonMonoxideDetected), stale.co);
    // Fresh confirmed clears restore healthy status for each alarm independently.
    await restored.device.onUpdate({ ...restored.device.deviceData, smoke_status: false });
    assert.equal(value(restored.device.smokeService, C.StatusFault), C.StatusFault.NO_FAULT);
    assert.equal(value(restored.device.smokeService, C.SmokeDetected), 0);
    assert.equal(value(restored.device.carbonMonoxideService, C.StatusFault), C.StatusFault.GENERAL_FAULT);
    await restored.device.onUpdate({ ...restored.device.deviceData, co_status: false });
    assert.equal(value(restored.device.carbonMonoxideService, C.StatusFault), C.StatusFault.NO_FAULT);
    assert.equal(value(restored.device.carbonMonoxideService, C.CarbonMonoxideDetected), 0);
  });
}

test('011 offline retains asserted alarms and faults both sensors until fresh online state', async (context) => {
  let flow = await setup(context, { smoke_status: true, co_status: true });
  await flow.device.onUpdate({ ...flow.device.deviceData });
  await flow.device.onUpdate({ ...flow.device.deviceData, online: false, smoke_status: false, co_status: false });
  for (let [service, type] of [
    [flow.device.smokeService, C.SmokeDetected],
    [flow.device.carbonMonoxideService, C.CarbonMonoxideDetected],
  ]) {
    assert.equal(value(service, type), 1, 'offline data cannot clear an alarm');
    assert.equal(value(service, C.StatusFault), C.StatusFault.GENERAL_FAULT);
    assert.equal(value(service, C.StatusActive), false);
  }
  await flow.device.onUpdate({ ...flow.device.deviceData, online: true, smoke_status: false, co_status: false });
  assert.equal(value(flow.device.smokeService, C.SmokeDetected), 0);
  assert.equal(value(flow.device.carbonMonoxideService, C.CarbonMonoxideDetected), 0);
});

// Low battery stays independent of percentage availability (PR-03).
for (let level of [null, undefined]) {
  test('011 low battery warning survives a hidden percentage: ' + String(level), async (context) => {
    let flow = await setup(context, { battery_low: true, battery_level: level, smoke_status: false, co_status: false });
    await flow.device.onUpdate({ ...flow.device.deviceData });
    assert.equal(value(flow.device.batteryService, C.StatusLowBattery), C.StatusLowBattery.BATTERY_LEVEL_LOW);
    assert.equal(flow.device.batteryService.testCharacteristic(C.BatteryLevel), false);
  });
}

// Homebridge restores cached accessories before any plugin instance exists.
// The platform must fault restored alarm sensors at that point, without
// clearing a retained alarm or touching unrelated services.
let { default: Platform } = await importSource(new URL('../src/system.js', import.meta.url));
for (let alarm of [0, 1]) {
  test('011 platform faults restored smoke and CO sensors before fresh state: detected=' + alarm, async (context) => {
    let callbacks = new Map();
    let api = { hap, on: (event, handler) => callbacks.set(event, handler), unregisterPlatformAccessories() {} };
    let quiet = { debug() {}, info() {}, warn() {}, error() {}, success() {} };
    let platform = new Platform(quiet, {}, api);
    context.after(() => callbacks.get('shutdown')?.());
    let accessory = new hap.Accessory('Cached Protect', hap.uuid.generate('protect-safety-restore-' + alarm));
    let smoke = accessory.addService(hap.Service.SmokeSensor, 'Smoke', '1');
    let co = accessory.addService(hap.Service.CarbonMonoxideSensor, 'CO', '1');
    let thermostat = accessory.addService(hap.Service.TemperatureSensor, 'Other', '1');
    for (let service of [smoke, co]) {
      service.addOptionalCharacteristic(C.StatusActive);
      service.addOptionalCharacteristic(C.StatusFault);
      service.updateCharacteristic(C.StatusActive, true);
      service.updateCharacteristic(C.StatusFault, C.StatusFault.NO_FAULT);
    }
    thermostat.updateCharacteristic(C.StatusFault, C.StatusFault.NO_FAULT);
    smoke.updateCharacteristic(C.SmokeDetected, alarm);
    co.updateCharacteristic(C.CarbonMonoxideDetected, alarm);
    let cached = hap.Accessory.deserialize(structuredClone(hap.Accessory.serialize(accessory)));
    platform.configureAccessory(cached);
    assert.equal(platform.cachedAccessories.includes(cached), true);
    for (let type of [hap.Service.SmokeSensor, hap.Service.CarbonMonoxideSensor]) {
      let service = cached.getService(type);
      assert.equal(value(service, C.StatusActive), false);
      assert.equal(value(service, C.StatusFault), C.StatusFault.GENERAL_FAULT);
    }
    assert.equal(value(cached.getService(hap.Service.SmokeSensor), C.SmokeDetected), alarm);
    assert.equal(value(cached.getService(hap.Service.CarbonMonoxideSensor), C.CarbonMonoxideDetected), alarm);
    assert.equal(value(cached.getService(hap.Service.TemperatureSensor), C.StatusFault), C.StatusFault.NO_FAULT);
  });
}

test('011 platform restore tolerates alarm sensors without optional status characteristics', async (context) => {
  let callbacks = new Map();
  let api = { hap, on: (event, handler) => callbacks.set(event, handler), unregisterPlatformAccessories() {} };
  let platform = new Platform({ debug() {}, info() {}, warn() {}, error() {}, success() {} }, {}, api);
  context.after(() => callbacks.get('shutdown')?.());
  let accessory = new hap.Accessory('Minimal Protect', hap.uuid.generate('protect-safety-minimal'));
  accessory.addService(hap.Service.SmokeSensor, 'Smoke', '1');
  let cached = hap.Accessory.deserialize(structuredClone(hap.Accessory.serialize(accessory)));
  platform.configureAccessory(cached);
  let smoke = cached.getService(hap.Service.SmokeSensor);
  assert.equal(smoke.testCharacteristic(C.StatusActive), false);
  assert.equal(smoke.testCharacteristic(C.StatusFault), false);
});
