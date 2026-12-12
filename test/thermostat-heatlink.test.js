// Nest Essentials fork regression tests for thermostat and Heat Link baseline
// behaviour (Task 010, regression case A2: TH-01, TH-02, TH-03, HL-01).
// Fabricated fixtures only.
import assert from 'node:assert/strict';
import test from 'node:test';
import hap from './helpers/homebridge-hap.js';
import { importSource } from './helpers/import-source.js';
import HomeKitDevice from '../src/HomeKitDevice/HomeKitDevice.js';
import { DATA_SOURCE } from '../src/consts.js';

HomeKitDevice.PLUGIN_NAME = 'thermostat-heatlink-test';
HomeKitDevice.PLATFORM_NAME = 'thermostat-heatlink-test';

let thermostatModule = await importSource(new URL('../src/plugins/thermostat.js', import.meta.url));
let heatlinkModule = await importSource(new URL('../src/plugins/heatlink.js', import.meta.url));
let Thermostat = thermostatModule.default;
let C = hap.Characteristic;
let Mode = C.TargetHeatingCoolingState;

// Protobuf thermostat resource with optional trait overrides; undefined removes a trait.
function protobufThermostat(overrides = {}, serial = 'TH-FIXTURE', home = 'STRUCTURE_HOME') {
  let value = {
    device_identity: { serialNumber: serial, softwareVersion: '6.0.0' },
    device_info: { typeName: 'nest.resource.NestLearningThermostat3Resource', pairerId: { resourceId: home } },
    configuration_done: { deviceReady: true },
    label: { label: 'Hall' },
    display_settings: { temperatureScale: 'TEMPERATURE_SCALE_C' },
    liveness: { status: 'LIVENESS_DEVICE_STATUS_ONLINE' },
    hvac_equipment_capabilities: { hasStage1Heat: true },
    current_temperature: { temperatureValue: { temperature: { value: 20 } } },
    target_temperature_settings: {
      enabled: { value: true },
      targetTemperature: { setpointType: 'SET_POINT_TYPE_HEAT', heatingTarget: { value: 21 } },
    },
    hvac_control: { hvacState: {} },
  };
  for (let [key, trait] of Object.entries(overrides)) {
    if (trait === undefined) {
      delete value[key];
    } else {
      value[key] = trait;
    }
  }
  return { source: DATA_SOURCE.PROTOBUF, value };
}

function mapThermostat(overrides = {}, config = { options: {} }) {
  let raw = { STRUCTURE_HOME: { source: DATA_SOURCE.PROTOBUF, value: {} }, DEVICE_THERMOSTAT: protobufThermostat(overrides) };
  return thermostatModule.processRawData(undefined, raw, config)['TH-FIXTURE'];
}

let serial = 0;
async function setupThermostat(context, data = {}) {
  let serialNumber = 'TH-' + serial++;
  let device = new Thermostat(
    undefined,
    { version: 2.7, hap },
    {
      serialNumber,
      manufacturer: 'Nest',
      model: 'Learning Thermostat (3rd gen)',
      description: 'Hall',
      softwareVersion: '6.0.0',
      nest_google_device_uuid: 'DEVICE_THERMOSTAT',
      online: true,
      removed_from_base: false,
      temperature_scale: 'C',
      can_heat: true,
      can_cool: false,
      hvac_mode: 'heat',
      hvac_state: 'off',
      current_temperature: 19,
      target_temperature: 20,
      target_temperature_low: 20,
      ...data,
    },
  );
  device.accessory = new hap.Accessory('Thermostat', hap.uuid.generate(serialNumber));
  let warnings = [];
  device.accessory.on('characteristic-warning', (warning) => warnings.push(warning));
  device.history = () => {};
  let commands = [];
  let reject = { value: false };
  HomeKitDevice.message(device.uuid, HomeKitDevice.SET, async (values) => {
    commands.push(values);
    if (reject.value === true) {
      throw new Error('fixture rejection');
    }
  });
  context.after(() => device.remove());
  assert.equal(await device.add({ hapAccessoryName: 'Thermostat', hapCategory: 9, enableHistory: false }), true);
  return { device, warnings, commands, reject };
}

let value = (service, type) => service.getCharacteristic(type).value;

// TH-01: an accepted target is acknowledged and later reads agree with it until
// fresh state reconciles the value, in both single-target modes.
for (let [mode, capability, key] of [
  ['heat', { can_heat: true, can_cool: false }, 'target_temperature_low'],
  ['cool', { can_heat: false, can_cool: true }, 'target_temperature_high'],
]) {
  test('TH-01 accepted ' + mode + ' target reads back before and after fresh state', async (context) => {
    let { device, commands } = await setupThermostat(context, {
      ...capability,
      hvac_mode: mode,
      target_temperature: 20,
      [key]: 20,
    });
    let target = device.thermostatService.getCharacteristic(C.TargetTemperature);
    let current = device.thermostatService.getCharacteristic(C.CurrentTemperature);
    await target.handleSetRequest(22, {});
    assert.deepEqual(commands, [{ uuid: 'DEVICE_THERMOSTAT', [key]: 22 }]);
    assert.equal(target.value, 22);
    assert.equal(await target.handleGetRequest(), 22, 'an acknowledged target must not read back as the previous value');
    assert.equal(current.value, 19, 'current temperature stays separate from the target');

    // Fresh state that differs from the request wins.
    await device.update({ target_temperature: 21.5, [key]: 21.5 });
    assert.equal(target.value, 21.5);
    assert.equal(await target.handleGetRequest(), 21.5);
  });
}

test('TH-01 rejected target write keeps the reconciled value', async (context) => {
  let { device, reject } = await setupThermostat(context);
  let target = device.thermostatService.getCharacteristic(C.TargetTemperature);
  reject.value = true;
  await assert.rejects(target.handleSetRequest(25, {}));
  assert.equal(target.value, 20);
  assert.equal(await target.handleGetRequest(), 20);
});

// TH-02: published mode must stay within the supported modes when capabilities change.
for (let [mode, capability] of [
  ['cool', { can_cool: false }],
  ['range', { can_cool: false }],
  ['heat', { can_heat: false }],
]) {
  test('TH-02 removed capability never leaves an unsupported mode: ' + mode, async (context) => {
    let { device, warnings } = await setupThermostat(context, {
      can_heat: true,
      can_cool: true,
      hvac_mode: mode,
      target_temperature: 22,
      target_temperature_low: 20,
      target_temperature_high: 24,
    });
    let target = device.thermostatService.getCharacteristic(Mode);
    await device.update(capability);
    assert.ok(target.props.validValues.includes(target.value), 'published mode ' + target.value + ' is not supported');
    assert.ok(target.props.validValues.includes(device.getMode()), 'read mode ' + device.getMode() + ' is not supported');
    assert.deepEqual(
      warnings.filter((warning) => String(warning.message).includes('valid values')),
      [],
    );
  });
}

test('TH-02 heating activity is reported independently of the selected mode', async (context) => {
  let { device } = await setupThermostat(context);
  let target = device.thermostatService.getCharacteristic(Mode);
  let current = device.thermostatService.getCharacteristic(C.CurrentHeatingCoolingState);
  for (let [hvac_mode, hvac_state, expectedTarget, expectedCurrent] of [
    ['heat', 'heating', Mode.HEAT, C.CurrentHeatingCoolingState.HEAT],
    ['heat', 'off', Mode.HEAT, C.CurrentHeatingCoolingState.OFF],
    ['off', 'heating', Mode.OFF, C.CurrentHeatingCoolingState.HEAT],
    ['ecoheat', 'off', Mode.HEAT, C.CurrentHeatingCoolingState.OFF],
  ]) {
    await device.update({ hvac_mode, hvac_state });
    assert.equal(target.value, expectedTarget, hvac_mode + '/' + hvac_state);
    assert.equal(current.value, expectedCurrent, hvac_mode + '/' + hvac_state);
  }
});

// TH-03: invalid humidity readings are omitted at the mapper.
for (let humidity of [-5, 101, 150]) {
  test('TH-03 invalid protobuf humidity is omitted: ' + humidity, () => {
    let data = mapThermostat({ current_humidity: { humidityValue: { humidity: { value: humidity } } } }).data;
    assert.equal(data.current_humidity, undefined);
  });
}

test('TH-03 valid protobuf humidity is retained at both bounds', () => {
  for (let humidity of [0, 45, 100]) {
    let data = mapThermostat({ current_humidity: { humidityValue: { humidity: { value: humidity } } } }).data;
    assert.equal(data.current_humidity, humidity);
  }
});

// TH-03: invalid battery voltage is omitted rather than reported as an empty battery.
for (let voltage of [0, -1]) {
  test('TH-03 invalid protobuf battery voltage is omitted: ' + voltage, () => {
    let data = mapThermostat({ battery_voltage: { batteryValue: { batteryVoltage: { value: voltage } } } }).data;
    assert.equal(data.battery_level, undefined);
  });
}

// TH-03: humidity is shown only where a reading is supported.
test('TH-03 unsupported humidity is not shown on the thermostat', async (context) => {
  let { device, warnings } = await setupThermostat(context);
  assert.equal(device.thermostatService.testCharacteristic(C.CurrentRelativeHumidity), false);
  assert.deepEqual(
    warnings.filter((warning) => String(warning.message).includes('Relative Humidity')),
    [],
  );
});

test('TH-03 enabled humidity sensor waits for a supported reading', async (context) => {
  let { device } = await setupThermostat(context, { humiditySensor: true });
  assert.equal(device.accessory.getService(hap.Service.HumiditySensor), undefined);
  await device.update({ current_humidity: 40 });
  let sensor = device.accessory.getService(hap.Service.HumiditySensor);
  assert.notEqual(sensor, undefined, 'a later supported reading adds the enabled sensor');
  assert.equal(value(sensor, C.CurrentRelativeHumidity), 40);
  assert.equal(value(device.thermostatService, C.CurrentRelativeHumidity), 40);
});

test('TH-03 humidity sensor stays hidden unless enabled', async (context) => {
  let { device } = await setupThermostat(context, { current_humidity: 40 });
  assert.equal(device.accessory.getService(hap.Service.HumiditySensor), undefined);
  assert.equal(value(device.thermostatService, C.CurrentRelativeHumidity), 40);
});

// TH-03: battery percentage is hidden by default; the low-battery warning remains.
test('TH-03 battery percentage is hidden by default and low battery is still reported', async (context) => {
  let { device } = await setupThermostat(context, { battery_level: 75 });
  let battery = device.accessory.getService(hap.Service.Battery);
  assert.notEqual(battery, undefined);
  assert.equal(battery.testCharacteristic(C.BatteryLevel), false, 'optional battery percentage must be hidden by default');
  await device.update({ battery_level: 5 });
  assert.equal(battery.testCharacteristic(C.BatteryLevel), false);
  assert.equal(value(battery, C.StatusLowBattery), C.StatusLowBattery.BATTERY_LEVEL_LOW);
  await device.update({ battery_level: 80 });
  assert.equal(value(battery, C.StatusLowBattery), C.StatusLowBattery.BATTERY_LEVEL_NORMAL);
});

// HL-01: a Heat Link serial must identify exactly one parent thermostat.
function heatlinkRaw(links, order = 'forward') {
  let entries = {};
  for (let [index, [thermostatSerial, linkSerial]] of links.entries()) {
    let home = 'STRUCTURE_' + index;
    let resource = protobufThermostat(
      {
        hvac_equipment_capabilities: { hasStage1Heat: true, hasHotWaterControl: true },
        heat_link: {
          heatLinkSerialNumber: { value: linkSerial },
          heatLinkModel: { value: 'Amber-2' },
          heatLinkSwVersion: { value: '1.0.0' },
        },
        hot_water_settings: { boostTimerEnd: { seconds: '0' } },
        hot_water_trait: { boilerActive: false },
      },
      thermostatSerial,
      home,
    );
    entries[home] = { source: DATA_SOURCE.PROTOBUF, value: {} };
    entries['DEVICE_' + index] = resource;
  }
  return order === 'reverse' ? Object.fromEntries(Object.entries(entries).reverse()) : entries;
}

for (let order of ['forward', 'reverse']) {
  test('HL-01 each Heat Link keeps its own thermostat and home in any discovery order: ' + order, () => {
    let mapped = heatlinkModule.processRawData(undefined, heatlinkRaw([['THERMA', 'LINKA'], ['THERMB', 'LINKB']], order), {
      options: {},
    });
    assert.deepEqual(Object.keys(mapped).sort(), ['LINKA', 'LINKB']);
    assert.equal(mapped.LINKA.data.associated_thermostat, 'DEVICE_0');
    assert.equal(mapped.LINKA.data.nest_google_home_uuid, 'STRUCTURE_0');
    assert.deepEqual(mapped.LINKA.relatedResources, ['DEVICE_0']);
    assert.equal(mapped.LINKB.data.associated_thermostat, 'DEVICE_1');
    assert.equal(mapped.LINKB.data.nest_google_home_uuid, 'STRUCTURE_1');
  });

  test('HL-01 a Heat Link serial reported by two thermostats is not associated with either: ' + order, () => {
    let mapped = heatlinkModule.processRawData(undefined, heatlinkRaw([['THERMA', 'LINKX'], ['THERMB', 'LINKX']], order), {
      options: {},
    });
    assert.equal(mapped.LINKX, undefined, 'ambiguous association must not depend on discovery order');
  });
}

test('HL-01 a protobuf Heat Link cannot reuse its thermostat serial', () => {
  let mapped = heatlinkModule.processRawData(undefined, heatlinkRaw([['THERMA', 'THERMA']]), { options: {} });
  assert.deepEqual(mapped, {});
});

// TH-03: battery percentage option resolves globally with a per-device override.
for (let [global, override, expected] of [
  [undefined, undefined, false],
  [true, undefined, true],
  [true, false, false],
  [false, true, true],
]) {
  test('TH-03 battery percentage option: global=' + global + ' override=' + override, () => {
    let config = {
      options: global === undefined ? {} : { batteryLevel: global },
      devices: override === undefined ? [] : [{ serialNumber: 'TH-FIXTURE', batteryLevel: override }],
    };
    assert.equal(mapThermostat({}, config).data.batteryLevel, expected);
  });
}

test('TH-03 enabled battery percentage is shown and removed when disabled', async (context) => {
  let { device } = await setupThermostat(context, { battery_level: 75, batteryLevel: true });
  let battery = device.accessory.getService(hap.Service.Battery);
  assert.equal(value(battery, C.BatteryLevel), 75);
  await device.update({ battery_level: 60 });
  assert.equal(value(battery, C.BatteryLevel), 60);
  await device.update({ batteryLevel: false, battery_level: 5 });
  assert.equal(battery.testCharacteristic(C.BatteryLevel), false);
  assert.equal(value(battery, C.StatusLowBattery), C.StatusLowBattery.BATTERY_LEVEL_LOW);
});

test('TH-03 humidity is removed when the reading becomes invalid and returns with a valid reading', async (context) => {
  let { device, warnings } = await setupThermostat(context, { current_humidity: 40, humiditySensor: true });
  assert.equal(value(device.thermostatService, C.CurrentRelativeHumidity), 40);
  assert.notEqual(device.accessory.getService(hap.Service.HumiditySensor), undefined);
  await device.update({ current_humidity: 140 });
  assert.equal(device.thermostatService.testCharacteristic(C.CurrentRelativeHumidity), false);
  assert.equal(device.accessory.getService(hap.Service.HumiditySensor), undefined);
  await device.update({ current_humidity: 55 });
  assert.equal(value(device.thermostatService, C.CurrentRelativeHumidity), 55);
  assert.equal(value(device.accessory.getService(hap.Service.HumiditySensor), C.CurrentRelativeHumidity), 55);
  assert.equal(await device.thermostatService.getCharacteristic(C.CurrentRelativeHumidity).handleGetRequest(), 55);
  await device.update({ humiditySensor: false });
  assert.equal(device.accessory.getService(hap.Service.HumiditySensor), undefined);
  assert.equal(value(device.thermostatService, C.CurrentRelativeHumidity), 55);
  assert.deepEqual(warnings.filter((warning) => String(warning.message).includes('illegal value')), []);
});

test('TH-02 an unsupported reported mode is shown as Off, logged once and replaced by fresh state', async (context) => {
  let { device } = await setupThermostat(context);
  let logs = [];
  device.log = { debug: (...args) => logs.push(args), info() {}, warn() {}, error() {} };
  let target = device.thermostatService.getCharacteristic(Mode);
  await device.update({ hvac_mode: 'cool' });
  assert.equal(target.value, Mode.OFF);
  assert.equal(device.getMode(), Mode.OFF);
  await device.update({ hvac_mode: 'cool', current_temperature: 18 });
  assert.equal(logs.filter((entry) => String(entry[0]).includes('unsupported mode')).length, 1);
  await device.update({ hvac_mode: 'heat' });
  assert.equal(target.value, Mode.HEAT);
  assert.equal(device.getMode(), Mode.HEAT);
});

test('TH-02 a HomeKit mode request after an unsupported report uses the normal command route', async (context) => {
  let { device, commands } = await setupThermostat(context);
  await device.update({ hvac_mode: 'cool' });
  await device.thermostatService.getCharacteristic(Mode).handleSetRequest(Mode.HEAT, {});
  assert.deepEqual(commands, [{ uuid: 'DEVICE_THERMOSTAT', hvac_mode: 'heat' }]);
});
