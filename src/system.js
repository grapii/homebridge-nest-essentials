// System - cloud data and HomeKit device management
// Modified by the Nest Essentials fork for identity, cache retirement, credential delivery, home permissions and restored alarm faults.
//
// Coordinates configuration, accounts and device modules. Commits source batches
// to an account/source-scoped cache and coalesces changed fields for
// one accessory reconciliation worker. Cache acknowledgement does not await HomeKit.
//
// Accounts owns sessions, source registration and preference; clients own source caches and retries.
// Device modules interpret source preference and HomeKit behaviour. System preserves
// accessory identity, routes GET/SET through the selected resource's account/API,
// refreshes that account's camera credentials and collects opt-in support dumps.
//
// Code version 2026.12.12
// Mark Hulskamp
'use strict';

// Define node.js modules
import process from 'node:process';
import os from 'node:os';

// Define our modules
import HomeKitDevice from './HomeKitDevice.js';
import Accounts from './accounts.js';
import { loadDeviceModules, getDeviceHKCategory } from './devices.js';
import { processConfig, deviceFilter } from './config.js';
import { getResourceKey } from './utils.js';
import { createSupportDump } from './supportdump.js';

// Define constants
import { MIN_NODE_VERSION, DEVICE_TYPE, DATA_SOURCE } from './consts.js';

// Data flows from account callbacks through cache commits to accessory reconciliation.
// HomeKit GET/SET handlers route back to the API owning the selected resource.
export default class NestEssentials {
  cachedAccessories = []; // Track restored cached accessories

  // Internal data only for this class
  #accounts = undefined; // Accounts manager
  #rawData = {}; // Account/source-scoped records and their mapping identities.
  #homes = new Map(); // Unique explicitly enabled structure keys, shared across account views.
  #permissionsChanged = false;
  #trackedDevices = new Map(); // One instance, routing and readiness record per accessory serial number.
  #pendingData = new Map(); // Coalesced fields/removals per account, not queued payloads
  #processingData = false; // One accessory reconciliation worker across account sources
  #deviceModules = undefined; // No loaded device support modules to start
  #supportDumpWriter = undefined; // Diagnostic writer and aliases, created only when enabled

  // Platform lifecycle: prepare dependencies, restore accessories, then start accounts.
  constructor(log, config, api) {
    this.log = log;
    this.api = api;

    // Set the shared HomeKitDevice module logger so device modules don't need it passed in.
    HomeKitDevice.LOGGER = log;

    // Compare the complete version numerically, matching FFmpeg's minimum-version check.
    if (
      process.versions.node.localeCompare(MIN_NODE_VERSION, undefined, {
        numeric: true,
        sensitivity: 'case',
        caseFirst: 'upper',
      }) < 0
    ) {
      this.log.error(
        'We no longer support running on Node.js %s. Please upgrade to Node.js %s or newer. The plugin will not be started.',
        process.versions.node,
        MIN_NODE_VERSION,
      );
      return;
    }

    // Output some basic info about the plugin starting up, which can be useful for troubleshooting
    if (config?.options?.debug === true) {
      log?.warn?.('Verbose logging enabled via configuration');
    }

    // Configuration installs the plugin debug logger independently of Homebridge's
    // debug flag. Initialise it before emitting startup runtime diagnostics.
    this.config = processConfig(config, this.log);

    // Output some debug info about the system we're running on, which can be useful for troubleshooting
    this?.log?.debug?.('System: %s %s (%s)', os.platform(), os.release(), os.arch());
    this?.log?.debug?.('CPU: %s (%d cores)', os.cpus()?.[0]?.model, os.cpus()?.length);
    this?.log?.debug?.('Memory: %d MB total', Math.round(os.totalmem() / 1024 / 1024));
    this?.log?.debug?.('Node.js: v%s', process.versions.node);

    api?.on?.('didFinishLaunching', async () => {
      // We got notified that Homebridge has finished loading

      // Load device support modules from the plugins folder if not already done
      this.#deviceModules = await loadDeviceModules(this.log, 'plugins');

      // Build runtime account state now that cached accessories have been restored
      // and device modules are ready to receive cloud updates.
      this.#accounts = this.#createAccounts();

      // With no possible grant, even an empty discovery result is conclusive.
      // Retire only accessories handed to this platform by Homebridge.
      if (this.cachedAccessories.length > 0 && this.#homeGrants().size === 0) {
        try {
          this.api.unregisterPlatformAccessories(HomeKitDevice.PLUGIN_NAME, HomeKitDevice.PLATFORM_NAME, this.cachedAccessories);
          this.cachedAccessories = [];
        } catch {
          this.log?.warn?.('Unable to remove cached accessories with no enabled homes');
        }
      }

      // Stop startup when no enabled account has usable authentication details.
      if (this.#accounts.size === 0) {
        this?.log?.error?.('No active accounts have been specified in the JSON configuration. Please review');
        return;
      }

      // Start account lifecycle per configured account.
      for (let [uuid] of this.#accounts.entries()) {
        this.#accounts.start(uuid);
      }
    });

    api?.on?.('shutdown', async () => {
      // We got notified that Homebridge is shutting down
      // Perform cleanup of internal state
      this.#accounts?.shutdown?.();

      // Cleanup internal data
      this.#trackedDevices.clear();
      this.#pendingData.clear();
      this.#homes.clear();
      this.#rawData = {};
      this.#supportDumpWriter = undefined;
      this.#accounts = undefined;
      this.#deviceModules?.clear?.();
      this.cachedAccessories = [];
    });
  }

  configureAccessory(accessory) {
    // This gets called from Homebridge each time it restores an accessory from its cache
    this?.log?.info?.('Loading accessory from cache:', accessory.displayName);

    if (accessory?.getService?.(this.api.hap.Service.AccessoryInformation) === undefined) {
      // Accessory is missing the required AccessoryInformation service
      // means it's not going to work and is likely a stale entry in the cache. Remove it and log an error.
      this?.log?.warn?.('Cached accessory "%s" is missing AccessoryInformation service. Removing from cache', accessory.displayName);

      try {
        this.api.unregisterPlatformAccessories(HomeKitDevice.PLUGIN_NAME, HomeKitDevice.PLATFORM_NAME, [accessory]);
        // eslint-disable-next-line no-unused-vars
      } catch (error) {
        // Empty
      }

      return;
    }

    // Accessory has the required AccessoryInformation service, so we can add the restored accessory to the accessories cache
    // This allows us to track if it has already been registered
    this.cachedAccessories.push(accessory);

    // Cached alarm values are not fresh evidence. Until the device plugin receives
    // current state, restored smoke and CO sensors report inactive and faulted.
    // Detected alarms are retained rather than cleared.
    let { Service, Characteristic } = this.api.hap;
    for (let service of accessory.services ?? []) {
      if ([Service.SmokeSensor.UUID, Service.CarbonMonoxideSensor.UUID].includes(service.UUID) === true) {
        if (service.testCharacteristic(Characteristic.StatusActive) === true) {
          service.updateCharacteristic(Characteristic.StatusActive, false);
        }
        if (service.testCharacteristic(Characteristic.StatusFault) === true) {
          service.updateCharacteristic(Characteristic.StatusFault, Characteristic.StatusFault.GENERAL_FAULT);
        }
      }
    }
  }

  #createAccounts() {
    // API clients own their source caches. These callbacks commit their changes
    // to System's combined view and refresh credentials on existing camera accessories.
    return Accounts.fromConfig(this.config, {
      log: this.log,
      onData: (uuid, batch) => this.#applyData(uuid, batch),

      onAuthorised: async (uuid, account, { signal } = {}) => {
        // Notify any camera related devices (camera/doorbell/floodlight) of updated auth details.
        for (let [, trackedDevice] of this.#trackedDevices) {
          if (signal?.aborted === true || account.authorised === false) {
            return;
          }
          if (typeof trackedDevice !== 'object' || trackedDevice === null || trackedDevice.ready !== true) {
            continue;
          }

          if (
            trackedDevice.type !== DEVICE_TYPE.CAMERA &&
            trackedDevice.type !== DEVICE_TYPE.DOORBELL &&
            trackedDevice.type !== DEVICE_TYPE.FLOODLIGHT
          ) {
            // Not a camera/doorbell/floodlight device, so skip
            continue;
          }

          // Refresh credentials only for cameras whose selected resource belongs to this account.
          if (
            !this.#permitted(this.#rawData[trackedDevice.nest_google_device_uuid]) ||
            this.#rawData?.[trackedDevice.nest_google_device_uuid]?.connection !== uuid
          ) {
            continue;
          }

          try {
            // Send an update message onto the device so it can update its api access details if needed.
            await HomeKitDevice.message(trackedDevice.uuid, HomeKitDevice.UPDATE, {
              apiAccess: {
                ...account.cameraAuth,
                accountUUID: uuid,
                resourceId: this.#rawData[trackedDevice.nest_google_device_uuid].resourceId,
              },
            });
          } catch {
            this.log?.debug?.('Unable to update camera auth for a tracked device');
          }
        }
      },
    });
  }

  // Resolve only native relationships. A manual serial, mapped alias or cached
  // home never proves membership. Account, source and kind are part of the key.
  #homeKey(raw) {
    if (raw === undefined) {
      return;
    }
    let id =
      raw.kind === 'STRUCTURE'
        ? raw.resourceId
        : raw.source === DATA_SOURCE.PROTOBUF
          ? raw.value.device_info?.pairerId?.resourceId
          : raw.value.structureId;
    if (typeof id === 'string' && id.trim() !== '') {
      return getResourceKey(raw.connection, raw.source, id, 'STRUCTURE');
    }
  }

  #permitted(raw) {
    return this.#homes.has(this.#homeKey(raw));
  }

  #homeGrants() {
    let grants = new Map();
    let seen = new Set();
    for (let home of this.config.homes) {
      let name = home.name.trim().toUpperCase();
      if (home.exclude === false && !seen.has(name)) {
        grants.set(name, home);
      } else {
        grants.delete(name);
      }
      seen.add(name);
    }
    return grants;
  }

  #refreshHomes() {
    // Name selectors are global. A second matching structure in any account
    // makes the name ambiguous, even if the first one was already published.
    let names = new Map();
    for (let [key, raw] of Object.entries(this.#rawData)) {
      if (raw.kind !== 'STRUCTURE') {
        continue;
      }
      let name = raw.source === DATA_SOURCE.PROTOBUF ? raw.value.structure_info?.name : raw.value.home?.name;
      if (typeof name === 'string' && name.trim() !== '') {
        let label = name.trim().toUpperCase();
        names.set(label, names.has(label) ? undefined : key);
      }
    }
    let homes = new Map();
    for (let [name, grant] of this.#homeGrants()) {
      let key = names.get(name);
      if (key !== undefined) {
        homes.set(key, grant);
      }
    }
    if (homes.size !== this.#homes.size || [...homes].some(([key, row]) => this.#homes.get(key) !== row)) {
      this.#permissionsChanged = true;
    }
    this.#homes = homes;
  }

  // Ingestion: commit source changes before acknowledging the API batch.
  // HomeKit delivery runs separately so a slow accessory cannot block later commits.
  async #applyData(uuid, batch) {
    if (this.#accounts?.get(uuid)?.sources?.has(batch.source) !== true) {
      return false;
    }
    let changedData = new Map();
    let structuresChanged = false;

    // Apply patches in source order. Retired subscription work must stop at the next boundary.
    for (let change of batch.changes) {
      if (batch.isCurrent() !== true) {
        return false;
      }

      // Scope resources by account and data source so updates and removals
      // cannot affect another account's data.
      let resourceId = getResourceKey(uuid, batch.source, change.resourceId, change.kind);

      // The mapper-facing alias does not replace the isolated storage key or the
      // native request ID. Each identity is used only at its corresponding boundary.
      let mappingId = change.mappingId ?? resourceId;

      let previous = this.#rawData[resourceId];
      structuresChanged ||= change.kind === 'STRUCTURE';
      if (change.remove === true) {
        // Reconcile cached fallbacks before removing accessories that selected this resource.
        delete this.#rawData[resourceId];
        let changed = changedData.get(resourceId) ?? { fields: new Set(), mappingId };
        changed.remove = changed.remove === true || change.notify === true;
        changedData.set(resourceId, changed);
        continue;
      }

      // Omitted fields retain cached state; supplied undefined values remain explicit.
      // Mapping identity and home bindings also survive state-only updates.
      this.#rawData[resourceId] = {
        connection: uuid,
        source: batch.source,
        resourceId: change.resourceId,
        mappingId,
        kind: change.kind,
        home: change.home ?? previous?.home,
        value: { ...this.#rawData[resourceId]?.value, ...change.value },
      };

      if (previous !== undefined && this.#homeKey(previous) !== this.#homeKey(this.#rawData[resourceId])) {
        this.#permissionsChanged = true;
      }

      // Combine field names when the same resource appears more than once in a batch.
      let changed = changedData.get(resourceId) ?? { fields: new Set(), mappingId };

      for (let field of change.fields) {
        changed.fields.add(field);
      }

      if (changed.fields.size > 0) {
        changedData.set(resourceId, changed);
      }
    }

    // Queue accessory notifications only after this batch has finished updating the cache.
    if (batch.isCurrent() === true) {
      if (structuresChanged) {
        this.#refreshHomes();
      }
      let pending = this.#pendingData.get(uuid);

      if (pending === undefined) {
        this.#pendingData.set(uuid, changedData);
      } else {
        // Coalesce fields and removals while delivery is busy; do not queue payloads.
        // Keep a removal marker even if a later patch restores the resource: delivery
        // checks the current cache before deciding whether removal is still required.
        for (let [id, changed] of changedData) {
          let entry = pending.get(id) ?? { fields: new Set(), mappingId: changed.mappingId };
          for (let field of changed.fields) {
            entry.fields.add(field);
          }
          entry.remove = entry.remove === true || changed.remove === true;
          pending.set(id, entry);
        }
      }

      // Do not await delivery: a HomeKit GET may need a later API image commit.
      void this.#deliverPendingData();

      // Success acknowledges the cache commit, without waiting for HomeKit delivery.
      return true;
    }

    return false;
  }

  // Delivery: one worker drains coalesced field changes across every account.
  // Serialising reconciliation prevents concurrent ADDs for the same accessory.
  async #deliverPendingData() {
    if (this.#processingData === true) {
      return;
    }

    this.#processingData = true;

    try {
      while (this.#pendingData.size > 0 && this.#accounts !== undefined) {
        // Remove this notification before awaiting delivery so new updates can accumulate.
        let [accountId, changed] = this.#pendingData.entries().next().value;
        this.#pendingData.delete(accountId);

        let account = this.#accounts.get(accountId);

        if (account === undefined) {
          continue;
        }

        try {
          await this.#processData(accountId, changed);
        } catch (error) {
          this.log?.error?.('Device reconciliation failed for account "%s": %s', account.name, String(error));
        }
      }
    } finally {
      this.#processingData = false;
    }
  }

  // Retire accessories still selecting a removed resource after fallback reconciliation.
  async #removeDevice(resourceId) {
    // One thermostat resource can own both thermostat and Heat Link accessories.
    // Match selected resources rather than serials so an unused fallback source
    // disappearing cannot remove an accessory currently served by the other API.
    for (let [serialNumber, trackedDevice] of this.#trackedDevices) {
      if (trackedDevice.nest_google_device_uuid !== resourceId) {
        continue;
      }

      // REMOVE clears the instance reference. Never restore the retired object on rediscovery.
      trackedDevice.ready = false;
      trackedDevice.routes?.clear();
      let retired = trackedDevice.instance?.accessory;
      await HomeKitDevice.message(trackedDevice.uuid, HomeKitDevice.REMOVE, {});

      // An awaited removal must not delete a replacement registered under the same serial number.
      if (this.#trackedDevices.get(serialNumber) === trackedDevice) {
        if (retired !== undefined) {
          this.cachedAccessories = this.cachedAccessories.filter((entry) => entry !== retired);
        }
        this.#trackedDevices.delete(serialNumber);
      }
    }
  }

  async #processData(uuid, changedData = undefined) {
    let account = this.#accounts?.get(uuid);
    let removed = new Set(
      [...(changedData ?? [])].filter(([id, change]) => change.remove === true && this.#rawData[id] === undefined).map(([id]) => id),
    );

    if (this.config?.options?.supportDump === true && typeof account === 'object' && account !== null) {
      this.#supportDumpWriter ??= createSupportDump(this.log);
      this.#supportDumpWriter(this.#rawData, uuid, changedData);
    }

    // Map each account independently, preserving data-source identities and
    // relationships so device state cannot include data from another account.
    // Ordinary deltas revisit their owner. Removals revisit every account's full
    // cache so an unchanged surviving representation can become the fallback.
    let reconcileAll = removed.size > 0 || this.#permissionsChanged;
    this.#permissionsChanged = false;
    let views = new Map();
    for (let [accountId] of this.#accounts.entries()) {
      if (!reconcileAll && accountId !== uuid) {
        continue;
      }
      views.set(accountId, {
        raw: {},
        denied: {},
        keys: new Map(),
        changed: reconcileAll ? undefined : new Map(),
        config: { ...this.config, homes: this.config.homes?.map((home) => ({ ...home })) },
      });
    }

    // Mappers resolve relationships using their source's aliases. The reverse map
    // converts selected IDs back to isolated storage keys without rewriting traits.
    for (let [key, raw] of Object.entries(this.#rawData)) {
      let view = views.get(raw.connection);
      if (view !== undefined) {
        let id = raw.mappingId;
        // Denied candidates may identify restored accessories for retirement,
        // but must never participate in source selection or supply related traits.
        let records = this.#permitted(raw) ? view.raw : view.denied;
        records[id] = raw;
        view.keys.set(id, key);

        // Bind only the verified row. Never merge arbitrary source properties.
        let home = this.#homes.get(key);
        if (home !== undefined) {
          let field = raw.source === DATA_SOURCE.PROTOBUF ? 'protobuf_home_uuid' : 'homegraph_home_uuid';
          view.config.homes[this.config.homes.indexOf(home)][field] = id;
        }
      }
    }

    if (!reconcileAll) {
      for (let [key, change] of changedData ?? []) {
        views.get(uuid)?.changed.set(change.mappingId ?? key, change);
      }
    }

    let mappingViews = [];
    for (let view of views.values()) {
      if (Object.keys(view.denied).length > 0) {
        mappingViews.push({ ...view, raw: view.denied });
      }
      if (Object.keys(view.raw).length > 0 || Object.keys(view.denied).length === 0) {
        mappingViews.push(view);
      }
    }

    // Each result remains keyed by physical serial; account choice never changes
    // the accessory UUID or its service identities.
    for (let [deviceType, deviceModule] of this.#deviceModules) {
      if (typeof deviceModule?.processRawData !== 'function') {
        continue;
      }

      // Select account representations here before publishing their device state.
      let devices = {};
      for (let view of mappingViews) {
        try {
          // Virtual home plugins use restored context only to retain established identities.
          let mapped = deviceModule.processRawData(this.log, view.raw, view.config, deviceType, view.changed, {
            cachedAccessories: this.cachedAccessories,
            api: this.api,
          });
          if (typeof mapped !== 'object' || mapped === null) {
            continue;
          }
          for (let [serial, result] of Object.entries(mapped)) {
            if (result?.data?.constructor !== Object) {
              continue;
            }
            let key = view.keys.get(result.data.nest_google_device_uuid);
            let raw = this.#rawData[key];
            if (raw === undefined || view.raw[raw.mappingId] !== raw) {
              continue;
            }

            let homeKey = this.#homeKey(raw);
            let denied = !this.#homes.has(homeKey) || deviceFilter(this.config, serial).disabled;
            if (denied || result.data.excluded === true) {
              // A denied representation can retire a cache entry, never win
              // selection over an allowed owner or complete fallback.
              if (devices[serial] === undefined && result.full === true) {
                devices[serial] = { ...result, data: { ...result.data, excluded: true, nest_google_device_uuid: key } };
              }
              continue;
            }
            // Protect the published owner before comparing candidates in this pass.
            // Its own updates may be partial; replacing it requires a complete mapping.
            let priority = this.#accounts.get(raw.connection)?.sources?.get(raw.source)?.priority ?? 0;
            let owner = this.#trackedDevices.get(serial);
            let selectedKey = owner?.nest_google_device_uuid;
            let selected = owner?.exclude === false && this.#permitted(this.#rawData[selectedKey]) ? this.#rawData[selectedKey] : undefined;
            let selectedPriority = this.#accounts.get(selected?.connection)?.sources?.get(selected?.source)?.priority ?? 0;
            if (selected !== undefined && selectedKey !== key) {
              // Within an account, the device mapper owns API preference and fallback.
              // Across accounts, retain the existing owner unless source priority improves.
              if (result.full !== true || (selected.connection !== raw.connection && selectedPriority >= priority)) {
                continue;
              }
            }

            // Among candidates found in this pass, completeness wins first, then
            // source priority. Ties retain the earlier account's candidate.
            let previous = devices[serial];
            let previousRaw = this.#rawData[previous?.data?.nest_google_device_uuid];
            let previousPriority = this.#accounts.get(previousRaw?.connection)?.sources?.get(previousRaw?.source)?.priority ?? 0;
            if (
              previous !== undefined &&
              previous.data.excluded !== true &&
              ((previous.full === true && result.full !== true) || (previous.full === result.full && previousPriority >= priority))
            ) {
              continue;
            }

            // Only mapper-declared relationships may receive accessory requests.
            // Resolve aliases here so routing never guesses a protocol's ID format.
            let routes = new Map();
            for (let id of [result.data.nest_google_device_uuid, ...(result.relatedResources ?? [])]) {
              let target = view.keys.get(id);
              let resource = this.#rawData[target];
              if (resource?.connection === raw.connection && resource?.source === raw.source && this.#homeKey(resource) === homeKey) {
                routes.set(id, target);
                routes.set(target, target);
              }
            }

            devices[serial] = {
              ...result,
              routes,
              homeKey,
              data: {
                ...result.data,
                nest_google_device_uuid: key,
                nest_google_home_uuid: view.keys.get(result.data.nest_google_home_uuid) ?? result.data.nest_google_home_uuid,
              },
            };
          }
        } catch (error) {
          this.log?.warn?.('%s module failed to process data. Error was "%s"', deviceType, String(error));
        }
      }

      for (let [serialNumber, result] of Object.entries(devices)) {
        let deviceData = result.data;
        let trackedDevice = this.#trackedDevices.get(serialNumber);
        if (trackedDevice?.exclude === true && deviceData.excluded === false && result.full === true) {
          this.#trackedDevices.delete(serialNumber);
          trackedDevice = undefined;
        }
        let creating = trackedDevice === undefined;
        if (!creating && deviceData.excluded === true) {
          continue;
        }

        // An incomplete fallback must not inherit the removed source's state or routing.
        if (removed.has(trackedDevice?.nest_google_device_uuid) === true && result.full !== true) {
          continue;
        }

        let resourceId = deviceData.nest_google_device_uuid;
        let resourceData = this.#rawData[resourceId];
        let newSource = resourceData?.source;
        if (this.#accounts?.get(resourceData?.connection)?.sources?.has(newSource) !== true) {
          continue;
        }
        // Construction and setup retries both need current account credentials.
        if ([DEVICE_TYPE.CAMERA, DEVICE_TYPE.DOORBELL, DEVICE_TYPE.FLOODLIGHT].includes(deviceModule.class.TYPE) === true) {
          deviceData.apiAccess = {
            ...this.#accounts.get(resourceData.connection)?.cameraAuth,
            accountUUID: resourceData.connection,
            resourceId: resourceData.resourceId,
          };
        }

        if (deviceData.excluded !== true && (!this.#homes.has(result.homeKey) || this.#homeKey(resourceData) !== result.homeKey)) {
          continue;
        }
        if (creating === true) {
          // Only complete mappings with an explicit exclusion decision can establish identity.
          if (result.full !== true || typeof deviceData.excluded !== 'boolean') {
            continue;
          }

          // Keep setup and active devices in the same record. Only a successful
          // ADD makes the record ready to accept HomeKit writes.
          trackedDevice = {
            uuid: undefined,
            instance: undefined,
            ready: false,
            nest_google_device_uuid: deviceData.nest_google_device_uuid,
            routes: result.routes,
            type: deviceModule.class.TYPE,
            source: undefined,
            exclude: deviceData.excluded,
          };

          if (trackedDevice.exclude === true) {
            trackedDevice.uuid = HomeKitDevice.generateUUID(HomeKitDevice.PLUGIN_NAME, this.api, serialNumber);

            // Track exclusions before unregistering cached accessories so later updates
            // do not rediscover or repeatedly warn about the same physical device.
            this.#trackedDevices.set(serialNumber, trackedDevice);
            let homeName = this.#rawData[deviceData.nest_google_home_uuid]?.home?.name;
            if (deviceType !== DEVICE_TYPE.WEATHER) {
              this.log?.warn?.(
                'Device "%s"%s is disabled in the configuration and will be ignored',
                deviceData.description,
                (homeName?.trim?.() ?? '') !== '' ? ' in "' + homeName + '"' : '',
              );
            }
            let accessory = this.cachedAccessories.find((entry) => entry?.UUID === trackedDevice.uuid);
            if (accessory !== undefined) {
              try {
                this.api.unregisterPlatformAccessories(HomeKitDevice.PLUGIN_NAME, HomeKitDevice.PLATFORM_NAME, [accessory]);
                this.cachedAccessories = this.cachedAccessories.filter((entry) => entry !== accessory);
              } catch {
                // Retain exclusion tracking even when Homebridge cannot remove the cached accessory.
              }
            }
            continue;
          }

          trackedDevice.instance = new deviceModule.class(this.cachedAccessories, this.api, deviceData);
          trackedDevice.uuid = trackedDevice.instance.uuid;
          this.#trackedDevices.set(serialNumber, trackedDevice);
          // Setup reads use this record's provisional routes. Writes require its
          // readiness flag; both handlers resolve the current owner for every call.
          HomeKitDevice.message(trackedDevice.uuid, HomeKitDevice.SET, async (values) => {
            await this.#set(this.#trackedDevices.get(serialNumber), values);
          });
          HomeKitDevice.message(trackedDevice.uuid, HomeKitDevice.GET, async (values) => {
            return await this.#get(this.#trackedDevices.get(serialNumber), values);
          });
        }

        if (trackedDevice.exclude === true) {
          continue;
        }

        if (trackedDevice.source !== newSource || trackedDevice.nest_google_device_uuid !== resourceId) {
          this.log?.debug?.(
            'Using %s API as data source for "%s" from account "%s"',
            newSource,
            deviceData.description,
            this.#accounts.get(resourceData.connection)?.name,
          );
          // Source selection changes routing and credentials, never accessory identity.
          trackedDevice.source = newSource;
          trackedDevice.nest_google_device_uuid = resourceId;
        }

        // UPDATE hooks may issue requests, so install the selected routes before
        // delivering state and refresh camera credentials from the current session.
        trackedDevice.homeKey = result.homeKey;
        trackedDevice.routes = result.routes;
        if (trackedDevice.ready !== true) {
          // Reuse partially configured services/controllers, updating the same
          // instance when discovery supplies fresh state or selects another source.
          if (creating !== true) {
            await trackedDevice.instance.update(deviceData);
          }
          let accessoryName =
            (trackedDevice.instance.deviceData.manufacturer?.trim() || 'Nest') +
            ' ' +
            trackedDevice.type
              .replace(/([a-z])([A-Z])/g, '$1 $2')
              .replace(/[^a-zA-Z0-9 ]+/g, ' ')
              .toLowerCase()
              .replace(/\b\w/g, (character) => character.toUpperCase());
          if (
            (await trackedDevice.instance.add({
              hapAccessoryName: accessoryName,
              hapCategory: getDeviceHKCategory(trackedDevice.type),
              enableHistory: trackedDevice.instance.deviceData.eveHistory === true,
            })) !== true
          ) {
            continue;
          }
          // Ingestion and shutdown can retire the source while ADD is awaiting
          // HomeKit. Use the same removal path for unfinished and ready records.
          if (!this.#permitted(this.#rawData[resourceId]) || this.#accounts === undefined) {
            await this.#removeDevice(resourceId);
            continue;
          }
          trackedDevice.ready = true;
          // Authentication can refresh during ADD. Apply its current credentials
          // before the first active UPDATE, without queueing refreshes into setup.
          if ([DEVICE_TYPE.CAMERA, DEVICE_TYPE.DOORBELL, DEVICE_TYPE.FLOODLIGHT].includes(trackedDevice.type) === true) {
            deviceData.apiAccess = {
              ...this.#accounts.get(resourceData.connection)?.cameraAuth,
              accountUUID: resourceData.connection,
              resourceId: resourceData.resourceId,
            };
          }
        }
        await HomeKitDevice.message(trackedDevice.uuid, HomeKitDevice.UPDATE, deviceData);
      }
    }

    for (let tracked of this.#trackedDevices.values()) {
      let id = tracked.nest_google_device_uuid;
      if (!tracked.exclude && this.#rawData[id] !== undefined && !this.#permitted(this.#rawData[id])) {
        await this.#removeDevice(id);
      }
    }
    for (let resourceId of removed) {
      // Ingestion can restore this resource while accessory delivery is awaiting HomeKit.
      if (this.#rawData[resourceId] === undefined) {
        await this.#removeDevice(resourceId);
      }
    }
  }

  // HomeKit routing: adapt device requests to the selected account/API without
  // interpreting cloud settings here; protocol validation belongs to each client.
  #route(device, values) {
    let owner = device?.nest_google_device_uuid;
    let target = device?.routes?.get(values?.uuid);
    let selected = this.#rawData[owner];
    let resource = this.#rawData[target];
    let home = this.#homeKey(selected);
    if (resource === undefined || device.homeKey !== home || !this.#homes.has(home) || this.#homeKey(resource) !== home) {
      return;
    }

    // Retain the original home and resource keys across awaits. Ordinary
    // telemetry replaces records without invalidating these associations.
    let current = (relatedId = resource.resourceId) =>
      device.nest_google_device_uuid === owner &&
      (relatedId === resource.resourceId ||
        this.#homeKey(this.#rawData[getResourceKey(resource.connection, resource.source, relatedId)]) === home) &&
      device.routes.get(values.uuid) === target &&
      this.#homes.has(home) &&
      this.#homeKey(this.#rawData[owner]) === home &&
      this.#homeKey(this.#rawData[target]) === home;
    return { resource, current, account: this.#accounts?.get(selected.connection) };
  }

  async #set(device, values) {
    let { account, resource, current } = this.#route(device, values) ?? {};
    if (device?.ready !== true || typeof values !== 'object' || values === null || account?.authorised !== true) {
      throw new Error('SET requires an available authorised device account');
    }

    // Use the selected resource source; the API client validates and sends each setting.
    let api = account?.sources?.get(resource.source)?.api;
    if (typeof api?.set !== 'function') {
      throw new Error('SET is not supported for the selected device data source');
    }

    // HomeKit's routing identifier belongs to this adapter, not the cloud API.
    let settings = { ...values };
    delete settings.uuid;
    return await api.set(resource.resourceId, settings, current);
  }

  async #get(device, values) {
    // Reads obey the same selected-owner and relationship boundaries as writes.
    // An unavailable target returns no data rather than falling back to another source.
    let { account, resource, current } = this.#route(device, values) ?? {};
    if (typeof values !== 'object' || values === null || resource === undefined) {
      return;
    }

    let api = account?.sources?.get(resource.source)?.api;

    // Dispatch each query to the selected source without falling back to another API.
    for (let key of Object.keys(values)) {
      if (key === 'uuid') {
        continue;
      }

      // Object-valued queries supply API parameters; legacy true flags use defaults.
      let parameters = typeof values[key] === 'object' && values[key] !== null ? values[key] : undefined;

      // Failed queries return no value for this field and leave the other queries available.
      values[key] = undefined;

      // Background polls continue while AccountSession restores authentication.
      // Leave queries unanswered until recovery instead of logging each poll as a failure.
      if (account?.authorised !== true) {
        continue;
      }

      try {
        if (typeof api?.get !== 'function') {
          throw new Error('GET is not supported for the selected device data source');
        }
        values[key] = await api.get(resource.resourceId, key, parameters);
        if (!current()) {
          return;
        }
      } catch (error) {
        let request = { camera_snapshot: 'Camera snapshot', location_weather: 'Weather', camera_events: 'Camera events' }[key] ?? key;
        if (!current()) {
          return;
        }
        this.log?.debug?.(
          '%s request failed for device uuid "%s". Error was "%s"',
          request,
          resource.resourceId,
          typeof error?.message === 'string' ? error.message : String(error),
        );
      }
    }

    return values;
  }
}
