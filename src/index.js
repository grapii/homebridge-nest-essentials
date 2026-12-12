// Plugin Entry Point
// Derived from homebridge-nest-accfactory. Modified for the Nest Essentials identity.
//
// Validates the Homebridge API, registers the platform and initialises shared
// HomeKitDevice metadata and Eve support through HomeKitHistory. Platform
// behaviour belongs to system.js; device lifecycle belongs to HomeKitDevice.
//
// Code version 2026.12.11
// Mark Hulskamp
'use strict';

// Define our modules
import NestEssentials from './system.js';
import HomeKitDevice from './HomeKitDevice.js';
HomeKitDevice.PLUGIN_NAME = 'homebridge-nest-essentials';
HomeKitDevice.PLATFORM_NAME = 'NestEssentials';
// HomeKitDevice.LOGGER will be set by the system class constructor

import HomeKitHistory from './HomeKitHistory.js';
HomeKitDevice.EVEHOME = HomeKitHistory;

export default (api) => {
  // Validate Homebridge API object
  if (typeof api?.registerPlatform !== 'function') {
    throw new Error(HomeKitDevice.PLATFORM_NAME + ': Invalid Homebridge API object - registerPlatform method not found');
  }

  // Register our platform with Homebridge
  api.registerPlatform(HomeKitDevice.PLATFORM_NAME, NestEssentials);
};
