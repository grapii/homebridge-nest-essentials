// Nest Essentials cache regression fixtures. No account or physical bridge is used.
import assert from 'node:assert/strict';
import { DATA_SOURCE } from '../src/consts.js';
import test from 'node:test';
import hap, { PlatformAccessory } from './helpers/homebridge-hap.js';
import { platformHarness } from './helpers/platform-harness.js';
import { importSource } from './helpers/import-source.js';
import HomeKitDevice from '../src/HomeKitDevice/HomeKitDevice.js';

await importSource(new URL('../src/index.js', import.meta.url));
let plugin = 'homebridge-nest-essentials';
let upstream = 'homebridge-nest-accfactory';
let uuid = (serial, name = plugin) => HomeKitDevice.generateUUID(name, { version: 2.7, hap }, serial);

for (let excluded of [false, true]) {
  test('cached removal then rediscovery with exclusion ' + excluded, async (context) => {
    let cached = new PlatformAccessory('Cached', uuid('FIXTURE'));
    let other = new PlatformAccessory('Other', uuid('OTHER'));
    let flow = await platformHarness(context, {
      cachedAccessories: [cached, other],
      map: (raw) =>
        raw.DEVICE_TEST === undefined
          ? {}
          : {
              FIXTURE: {
                full: true,
                data: {
                  serialNumber: 'FIXTURE',
                  manufacturer: 'Nest',
                  model: 'Fixture',
                  softwareVersion: '1',
                  description: 'Fixture',
                  excluded,
                  nest_google_device_uuid: 'DEVICE_TEST',
                },
              },
            },
    });
    assert.equal(flow.device?.accessory, excluded ? undefined : cached);
    assert.deepEqual(flow.registered, []);
    await flow.consume({ resourceMetas: [{ resourceId: 'DEVICE_TEST', status: 'REMOVED' }] });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(flow.removed, [cached]);
    await flow.send('DEVICE_TEST', { fixture: { online: true } });
    assert.equal(flow.removed.length, 1);
    assert.equal(flow.registered.length, excluded ? 0 : 1);
    assert.deepEqual(flow.platform.cachedAccessories, [other]);
  });
}

let { default: Thermostat } = await importSource(new URL('../src/plugins/thermostat.js', import.meta.url));
let { default: HeatLink } = await importSource(new URL('../src/plugins/heatlink.js', import.meta.url));
let { default: Protect } = await importSource(new URL('../src/plugins/protect.js', import.meta.url));
let protect = { wired_or_battery: false, replacement_date: 2100000000, smoke_status: true, co_status: true, battery_level: 100 };
let fixtures = [
  [
    Thermostat,
    'THERM',
    'A',
    ['Thermostat', 'Battery'],
    { can_heat: true, current_temperature: 20, temperature_scale: 'C', hvac_mode: 'off' },
  ],
  [
    HeatLink,
    'LINK',
    'A',
    ['Switch', 'Thermostat'],
    {
      hot_water_temperature: 50,
      temperature_scale: 'C',
      associated_thermostat: 'THERM',
      has_hot_water_control: true,
      has_hot_water_temperature: true,
      current_water_temperature: 45,
      hotwaterMinTemp: 30,
      hotwaterMaxTemp: 60,
      hotwaterBoostTime: 30,
    },
  ],
  [Protect, 'ALPHA', 'A', ['SmokeSensor', 'CarbonMonoxideSensor', 'Battery'], protect],
  [Protect, 'BETA', 'B', ['SmokeSensor', 'CarbonMonoxideSensor', 'Battery'], protect],
];
let services = (accessory) => accessory.services.map((service) => JSON.stringify([service.UUID, service.subtype])).sort();

test('distinct device, plugin and history keys across both homes', () => {
  let keys = fixtures.flatMap(([, serial]) => [uuid(serial), uuid(serial, upstream)]);
  assert.equal(new Set(keys).size, 8);
});

for (let [Device, serial, home, required, state] of fixtures) {
  test(serial + ' preserves service identities and history on rename and cache reload', async (context) => {
    let reads = [];
    let history = new Map();
    context.mock.method(hap.HAPStorage, 'storage', () => ({
      getItem(key) {
        reads.push(key);
        return structuredClone(history.get(key));
      },
      setItemSync: (key, value) => history.set(key, structuredClone(value)),
    }));
    let registrations = [];
    let removals = [];
    let api = {
      version: 2.7,
      hap,
      platformAccessory: PlatformAccessory,
      on() {},
      registerPlatformAccessories(name, platform, accessories) {
        for (let accessory of accessories) {
          accessory._associatedPlugin = name;
          accessory._associatedPlatform = platform;
          registrations.push(accessory);
        }
      },
      unregisterPlatformAccessories: (name, platform, accessories) => removals.push(...accessories),
      updatePlatformAccessories() {},
    };
    let data = {
      serialNumber: serial,
      manufacturer: 'Nest',
      model: 'Fixture',
      softwareVersion: '5.1',
      description: 'Initial',
      online: true,
      eveHistory: true,
      nest_google_home_uuid: home,
      nest_google_device_uuid: serial,
      ...state,
    };
    let foreign = new PlatformAccessory('Foreign', uuid(serial, upstream));
    foreign._associatedPlugin = upstream;
    foreign._associatedPlatform = 'NestAccfactory';
    let before = structuredClone(PlatformAccessory.serialize(foreign));
    let cached = undefined;
    let expected = undefined;
    for (let round of [0, 1]) {
      let device = new Device(cached ? [foreign, cached] : [foreign], api, data);
      assert.equal(await device.add({ hapAccessoryName: 'Fixture', hapCategory: 1, enableHistory: true }), true);
      let accessory = device.accessory;
      assert.equal(accessory.UUID, hap.uuid.generate(plugin + '_' + serial));
      assert.equal(accessory, cached ?? registrations[0]);
      assert.equal(registrations.length, 1);
      assert.equal(accessory._associatedPlugin, plugin);
      assert.equal(accessory._associatedPlatform, 'NestEssentials');
      expected ??= services(accessory);
      assert.equal(new Set(expected).size, expected.length);
      for (let type of required) {
        assert.equal(
          accessory.services.filter((service) => service.UUID === hap.Service[type].UUID && String(service.subtype) === '1').length,
          1,
        );
      }
      data.description = 'Renamed';
      await device.update({ ...data });
      await device.update({ ...data });
      assert.deepEqual(services(accessory), expected);
      assert.equal(accessory.UUID, uuid(serial.toLowerCase()));
      if (Device === Protect) {
        await device.update({ online: false });
        assert.equal(
          device.smokeService.getCharacteristic(hap.Characteristic.StatusFault).value,
          hap.Characteristic.StatusFault.GENERAL_FAULT,
        );
        assert.equal(
          device.carbonMonoxideService.getCharacteristic(hap.Characteristic.StatusFault).value,
          hap.Characteristic.StatusFault.GENERAL_FAULT,
        );
      }
      await device.shutdown();
      cached = PlatformAccessory.deserialize(structuredClone(PlatformAccessory.serialize(accessory)));
      if (Device === Protect) {
        assert.equal(cached.getService(hap.Service.SmokeSensor).getCharacteristic(hap.Characteristic.SmokeDetected).value, 1);
        assert.equal(
          cached.getService(hap.Service.CarbonMonoxideSensor).getCharacteristic(hap.Characteristic.CarbonMonoxideDetected).value,
          1,
        );
      }
      assert.equal(removals.length, round);
      // Release the in-process UUID registry only after capturing the restart image.
      await device.remove();
      assert.equal(removals.at(-1), accessory);
    }
    assert.deepEqual(reads, Array(2).fill('History.' + uuid(serial) + '.json'));
    assert.deepEqual([...history.keys()], [reads[0]]);
    assert.deepEqual(PlatformAccessory.serialize(foreign), before);
  });
}

test('partial batches, expired removal and another account cannot displace a restored owner', async (context) => {
  let cached = new PlatformAccessory('Owned', uuid('FIXTURE'));
  let flow = await platformHarness(context, {
    cachedAccessories: [cached],
    map(raw) {
      let resource = raw.DEVICE_TEST;
      if (!resource) {
        return {};
      }
      let other = resource.connection === 'other';
      return {
        FIXTURE: {
          full: resource.value.fixture?.complete === true,
          data: {
            serialNumber: 'FIXTURE',
            manufacturer: 'Nest',
            model: 'Fixture',
            softwareVersion: '1',
            description: 'Fixture',
            excluded: other,
            nest_google_home_uuid: other ? 'B' : 'A',
            nest_google_device_uuid: 'DEVICE_TEST',
          },
        },
      };
    },
  });
  assert.equal(flow.device, undefined);
  assert.deepEqual(flow.platform.cachedAccessories, [cached]);
  await flow.send('DEVICE_TEST', { fixture: { complete: true } });
  assert.equal(flow.device.accessory, cached);
  flow.accounts.set('other', { name: 'Other', authorised: true, googleProtobufAPI: { disconnect() {} } });
  let removed = { resourceId: 'DEVICE_TEST', remove: true, notify: true };
  let value = { fixture: { complete: true } };
  await flow.sendBatch(
    { source: DATA_SOURCE.PROTOBUF, isCurrent: () => true, changes: [{ resourceId: 'DEVICE_TEST', value, fields: new Set(['fixture']) }] },
    'other',
  );
  await flow.sendBatch({ source: DATA_SOURCE.PROTOBUF, isCurrent: () => false, changes: [removed] });
  await flow.send('DEVICE_TEST', { fixture: { complete: true } });
  assert.equal(flow.device.deviceData.nest_google_home_uuid, 'A');
  assert.equal(flow.device.accessory, cached);
  assert.deepEqual(flow.registered, []);
  assert.deepEqual(flow.removed, []);
  await flow.sendBatch({ source: DATA_SOURCE.PROTOBUF, isCurrent: () => true, changes: [removed] });
  assert.equal(flow.removed.length, 1, 'an excluded fallback cannot take over the retired owner');
});

// Both bridge modes call this Homebridge implementation. Only plugin lookup and bridge publication are simulated.
for (let installed of [true, false]) {
  test('Homebridge dispatch isolates upstream cache, upstream installed=' + installed, async (context) => {
    let { BridgeService } = await import(new URL('./bridgeService.js', import.meta.resolve('homebridge')));
    let flow = await platformHarness(context, { map: () => ({}) });
    let owned = new PlatformAccessory('Owned', uuid('FIXTURE'));
    owned._associatedPlugin = plugin;
    owned._associatedPlatform = 'NestEssentials';
    let foreign = new PlatformAccessory('Foreign', uuid('FIXTURE', upstream));
    foreign._associatedPlugin = upstream;
    foreign._associatedPlatform = 'NestAccfactory';
    let delegated = [];
    let plugins = new Map([[plugin, { getActiveDynamicPlatform: (alias) => alias === 'NestEssentials' && flow.platform }]]);
    if (installed) {
      plugins.set(upstream, { getActiveDynamicPlatform: () => ({ configureAccessory: (entry) => delegated.push(entry) }) });
    }
    let core = {
      bridgeOptions: { keepOrphanedCachedAccessories: true },
      cachedPlatformAccessories: [foreign, owned],
      bridge: {
        bridgedAccessories: [],
        addBridgedAccessory(entry) {
          this.bridgedAccessories.push(entry);
        },
      },
      pluginManager: {
        getPlugin: (name) => plugins.get(name),
        getPluginByActiveDynamicPlatform: (alias) => (alias === 'NestEssentials' ? plugins.get(plugin) : undefined),
      },
      watchCharacteristicWarnings() {},
    };
    BridgeService.prototype.restoreCachedPlatformAccessories.call(core);
    assert.deepEqual(flow.platform.cachedAccessories, [owned]);
    assert.deepEqual(delegated, installed ? [foreign] : []);
    assert.equal(foreign._associatedPlugin, upstream);
    assert.equal(foreign._associatedPlatform, 'NestAccfactory');
    assert.deepEqual(core.cachedPlatformAccessories, [foreign, owned]);
    assert.deepEqual(flow.registered, []);
    assert.deepEqual(flow.removed, []);
  });
}

const included = { name: 'Garden', exclude: false };
const membership = (resourceId) => ({ device_info: { pairerId: { resourceId } } });
const structure = (name) => ({ structure_info: { name } });

for (const [label, homes] of [
  ['unlisted', []],
  ['implicit', [{ name: 'Garden' }]],
  ['excluded', [{ name: 'Garden', exclude: true }]],
  ['conflict', [included, { name: ' garden ', exclude: true }]],
  ['invalid', [{ name: 'Garden', exclude: 'false' }]],
]) {
  test('009 manual inclusion cannot bypass ' + label + ' home', async (t) => {
    const flow = await platformHarness(t, {
      homes,
      devices: [{ serialNumber: 'FIXTURE', exclude: false }],
      value: membership('STRUCTURE_A'),
    });
    await flow.send('STRUCTURE_A', structure('Garden'));
    assert.equal(flow.registered.length, 0);
  });
}

test('009 home permission revocation, duplicate discovery and recovery preserve identity', async (t) => {
  const flow = await platformHarness(t, { homes: [included], value: membership('STRUCTURE_A') });
  assert.equal(flow.registered.length, 0);
  await flow.send('STRUCTURE_A', structure(' garden '));
  assert.equal(flow.registered.length, 1);
  await flow.send('STRUCTURE_B', structure('Garden'));
  await flow.send('DEVICE_TEST', { fixture: {} });
  assert.equal(flow.removed.length, 1);
  await flow.send('STRUCTURE_B', structure('Other'));
  assert.equal(flow.registered.length, 2);
  assert.equal(flow.registered[0].UUID, flow.registered[1].UUID);
  await flow.send('DEVICE_TEST', membership('STRUCTURE_B'));
  assert.equal(flow.removed.length, 2);
  await flow.send('DEVICE_TEST', membership('STRUCTURE_A'));
  assert.equal(flow.registered.length, 3);
  await flow.send('STRUCTURE_A', structure(''));
  assert.equal(flow.removed.length, 3);
});

test('009 verified device filters apply to restored accessories and repeated updates', async (t) => {
  const cached = new PlatformAccessory('Owned', uuid('FIXTURE'));
  const flow = await platformHarness(t, {
    homes: [included],
    cachedAccessories: [cached],
    devices: [{ serialNumber: ' fixture ', exclude: true }],
    value: membership('STRUCTURE_A'),
  });
  await flow.send('STRUCTURE_A', structure('Garden'));
  await flow.send('DEVICE_TEST', { fixture: {} });
  assert.deepEqual(flow.removed, [cached]);
  assert.deepEqual(flow.registered, []);
});

test('009 foreign names revoke access until the ambiguous structure is removed', async (t) => {
  const flow = await platformHarness(t, { homes: [included], value: membership('STRUCTURE_A') });
  flow.accounts.set('other', { authorised: true });
  const foreign = (change) =>
    flow.sendBatch(
      {
        source: DATA_SOURCE.PROTOBUF,
        isCurrent: () => true,
        changes: [{ resourceId: 'STRUCTURE_A', ...change }],
      },
      'other',
    );
  await foreign({ value: structure('Garden'), fields: new Set(['structure_info']) });
  assert.equal(flow.registered.length, 0);
  await flow.send('STRUCTURE_A', structure('Garden'));
  assert.equal(flow.registered.length, 0);
  await foreign({ remove: true, notify: true });
  assert.equal(flow.registered.length, 1);
  await foreign({ value: structure('Garden'), fields: new Set(['structure_info']) });
  assert.equal(flow.removed.length, 1);
});

test('009 related resources cannot route reads or writes across homes even when both are enabled', async (t) => {
  const flow = await platformHarness(t, {
    homes: [included, { name: 'Annex', exclude: false }],
    value: membership('STRUCTURE_A'),
    relatedResources: ['DEVICE_OTHER'],
  });
  await flow.send('STRUCTURE_A', structure('Garden'));
  await flow.send('STRUCTURE_B', structure('Annex'));
  await flow.send('DEVICE_OTHER', membership('STRUCTURE_B'));
  const api = flow.connection.googleProtobufAPI;
  const read = t.mock.method(api, 'get', async () => 1);
  const write = t.mock.method(api, 'set', async () => {});
  await assert.rejects(flow.device.set({ uuid: 'DEVICE_OTHER', sample: true }));
  assert.equal(await flow.device.get({ uuid: 'DEVICE_OTHER', sample: true }), undefined);
  assert.equal(read.mock.callCount() + write.mock.callCount(), 0);
  await flow.send('DEVICE_OTHER', membership('STRUCTURE_A'));
  await flow.device.set({ uuid: 'DEVICE_OTHER', sample: true });
  assert.equal(write.mock.callCount(), 1);
});

test('009 revocation stops subsequent settings in a pending protobuf write', async (t) => {
  const flow = await platformHarness(t, {
    homes: [included],
    value: { ...membership('STRUCTURE_A'), display_settings: {}, temperature_lock_settings: {} },
  });
  await flow.send('STRUCTURE_A', structure('Garden'));
  const transport = flow.connection.grpcTransport;
  const original = transport.command;
  const request = t.mock.method(transport, 'command', async (...args) => {
    await flow.send('STRUCTURE_A', structure('Unknown'));
    return original(...args);
  });
  await assert.rejects(flow.device.set({ uuid: 'DEVICE_TEST', temperature_scale: 'F', temperature_lock: true }));
  assert.equal(request.mock.callCount(), 1);
});

test('009 a sensor cannot select a thermostat in another home through an indirect protobuf command', async (t) => {
  const flow = await platformHarness(t, { homes: [included], value: membership('STRUCTURE_A') });
  await flow.send('STRUCTURE_A', structure('Garden'));
  await flow.send('STRUCTURE_B', structure('Other'));
  await flow.send('DEVICE_PARENT', {
    ...membership('STRUCTURE_B'),
    remote_comfort_sensing_settings: { associatedRcsSensors: [{ deviceId: { resourceId: 'DEVICE_TEST' } }] },
  });
  await assert.rejects(flow.device.set({ uuid: 'DEVICE_TEST', active_sensor: true }));
  assert.equal(flow.commands.length, 0);
});

test('009 denied representations cannot obscure an allowed fallback or supply its state', async (t) => {
  const flow = await platformHarness(t, {
    homes: [included],
    value: membership('STRUCTURE_A'),
    map(raw) {
      const id = raw.DEVICE_OTHER ? 'DEVICE_OTHER' : 'DEVICE_TEST';
      if (!raw[id]) {
        return {};
      }
      return {
        FIXTURE: {
          full: true,
          data: {
            serialNumber: 'FIXTURE',
            manufacturer: 'Nest',
            model: 'Fixture',
            softwareVersion: '1',
            description: 'Fixture',
            nest_google_device_uuid: id,
            excluded: false,
          },
        },
      };
    },
  });
  await flow.send('STRUCTURE_A', structure('Garden'));
  await flow.send('STRUCTURE_B', structure('Other'));
  await flow.send('DEVICE_OTHER', membership('STRUCTURE_B'));
  await flow.send('DEVICE_TEST', { fixture: { ok: true } });
  const write = t.mock.method(flow.connection.googleProtobufAPI, 'set', async () => {});
  await flow.device.set({ uuid: 'DEVICE_TEST', sample: true });
  assert.equal(write.mock.callCount(), 1);
  assert.equal(flow.raw.DEVICE_OTHER, undefined);
  assert.equal(flow.registered.length, 1);
});

test('009 removing a structure invalidates its owner and a pending read', async (t) => {
  const flow = await platformHarness(t, { homes: [included], value: membership('STRUCTURE_A') });
  await flow.send('STRUCTURE_A', structure('Garden'));
  const read = t.mock.method(flow.connection.googleProtobufAPI, 'get', async () => {
    await flow.sendBatch({
      source: DATA_SOURCE.PROTOBUF,
      isCurrent: () => true,
      changes: [{ resourceId: 'STRUCTURE_A', remove: true, notify: true }],
    });
    return 'retired';
  });
  const reply = await flow.device.get({ uuid: 'DEVICE_TEST', one: true, two: true });
  assert.equal(reply, undefined);
  assert.equal(read.mock.callCount(), 1);
  assert.equal(flow.removed.length, 1);
});

test('009 no home grants retire restored accessories without waiting for device discovery', async (t) => {
  const cached = new PlatformAccessory('Owned', uuid('FIXTURE'));
  const flow = await platformHarness(t, { homes: [], cachedAccessories: [cached], map: () => ({}) });
  assert.deepEqual(flow.removed, [cached]);
  assert.equal(flow.platform.cachedAccessories.length, 0);
  assert.equal(flow.registered.length, 0);
});

test('009 HomeGraph needs both a named structure and current device membership', async (t) => {
  const flow = await platformHarness(t, {
    homes: [included],
    id: 'DEVICE_UNUSED',
    map(raw) {
      const key = Object.keys(raw).find((id) => raw[id].source === DATA_SOURCE.HOMEGRAPH && raw[id].resourceId === 'unit');
      if (!key) {
        return {};
      }
      return {
        FIXTURE: {
          full: true,
          data: {
            serialNumber: 'FIXTURE',
            manufacturer: 'Nest',
            model: 'Fixture',
            softwareVersion: '1',
            description: 'Fixture',
            nest_google_device_uuid: key,
            excluded: false,
          },
        },
      };
    },
  });
  const send = (resourceId, kind, value) =>
    flow.sendBatch({
      source: DATA_SOURCE.HOMEGRAPH,
      isCurrent: () => true,
      changes: [{ resourceId, kind, value, fields: new Set(Object.keys(value)) }],
    });
  await send('unit', 'DEVICE', { structureId: 'first' });
  await send('second', 'STRUCTURE', { home: { name: 'Garden' } });
  assert.equal(flow.registered.length, 0);
  await send('unit', 'DEVICE', { structureId: 'second' });
  assert.equal(flow.registered.length, 1);
  await send('second', 'STRUCTURE', { home: {} });
  assert.equal(flow.removed.length, 1);
});

test('009 a duplicate device exclusion wins over manual inclusion within an enabled home', async (t) => {
  const flow = await platformHarness(t, {
    homes: [included],
    devices: [
      { serialNumber: 'FIXTURE', exclude: false },
      { serialNumber: ' fixture ', exclude: true },
    ],
    value: membership('STRUCTURE_A'),
  });
  await flow.send('STRUCTURE_A', structure('Garden'));
  assert.equal(flow.registered.length, 0);
});
