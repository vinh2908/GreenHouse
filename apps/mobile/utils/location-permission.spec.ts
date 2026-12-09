// utils/location-permission.spec.ts — tests for R32 GPS denied permission cache (no retry/timeout loop).
declare const require: (id: string) => any;
declare const __dirname: string;

const Module = require('node:module');
const path = require('node:path');

let getPermCalls = 0;
let requestPermCalls = 0;
let lastKnownCalls = 0;
let currentPosCalls = 0;
let currentPermStatus: 'granted' | 'denied' = 'denied';
let currentCanAskAgain = false;

const origLoad = Module._load;
Module._load = function patchedLoad(request: string, parent: unknown, isMain: boolean) {
  if (request === 'react-native') {
    return {
      Platform: { OS: 'android' },
      Linking: { openSettings: async () => undefined },
    };
  }
  if (request === '@react-native-async-storage/async-storage') {
    return {
      default: { getItem: async () => null, setItem: async () => undefined },
      getItem: async () => null,
      setItem: async () => undefined,
    };
  }
  if (request === 'expo-location') {
    return {
      Accuracy: { Balanced: 3, High: 5 },
      getForegroundPermissionsAsync: async () => {
        getPermCalls += 1;
        return {
          status: currentPermStatus,
          granted: currentPermStatus === 'granted',
          canAskAgain: currentCanAskAgain,
        };
      },
      requestForegroundPermissionsAsync: async () => {
        requestPermCalls += 1;
        return {
          status: currentPermStatus,
          granted: currentPermStatus === 'granted',
          canAskAgain: currentCanAskAgain,
        };
      },
      getLastKnownPositionAsync: async () => {
        lastKnownCalls += 1;
        return null;
      },
      getCurrentPositionAsync: async () => {
        currentPosCalls += 1;
        // Simulate GPS hang that would wait 2500ms if wrongly called while denied
        return new Promise(resolve =>
          setTimeout(
            () =>
              resolve({ coords: { latitude: 16.05, longitude: 108.18 }, timestamp: Date.now() }),
            1500,
          ),
        );
      },
    };
  }
  if (request === './goong-geocoding') {
    return {
      getGoongApiKey: () => '',
      goongReverseGeocode: async () => null,
      mapGoongGeocodeResult: () => null,
      searchPlacesWithGoong: async () => [],
    };
  }
  if (request.startsWith('@/')) {
    return origLoad.call(this, path.join(__dirname, '..', request.slice(2)), parent, isMain);
  }
  return origLoad.call(this, request, parent, isMain);
};

async function run() {
  const { locationService } = require('../services/location.service');

  const origWarn = console.warn;
  let warnCount = 0;
  console.warn = () => {
    warnCount += 1;
  };

  try {
    // Call 3 times in a row while permission is DENIED
    const t0 = Date.now();
    const c1 = await locationService.getCurrentCoordinates();
    const c2 = await locationService.getCurrentCoordinates();
    const c3 = await locationService.getCurrentCoordinates();
    const elapsedMs = Date.now() - t0;

    if (c1 !== null || c2 !== null || c3 !== null) {
      throw new Error(`Expected null coords when denied, got ${JSON.stringify([c1, c2, c3])}`);
    }
    if (requestPermCalls > 1) {
      throw new Error(
        `Denied GPS loop! requestForegroundPermissionsAsync called ${requestPermCalls} times across 3 syncs (expected <= 1)`,
      );
    }
    if (warnCount !== 1) {
      throw new Error(
        `Expected exactly 1 warning log when denied, got ${warnCount} across 3 syncs`,
      );
    }
    if (lastKnownCalls > 0 || currentPosCalls > 0) {
      throw new Error(
        `Called GPS hardware despite denied permission: lastKnownCalls=${lastKnownCalls}, currentPosCalls=${currentPosCalls}`,
      );
    }
    if (elapsedMs > 500) {
      throw new Error(
        `Denied syncs took too long (${elapsedMs}ms > 500ms) — timeout loop not bypassed`,
      );
    }
    if (
      typeof locationService.getPermissionState !== 'function' ||
      locationService.getPermissionState() !== 'denied'
    ) {
      throw new Error(
        `Expected permissionState === 'denied', got ${locationService.getPermissionState?.()}`,
      );
    }

    // Now user enables permission in Settings and returns to app ("active")
    currentPermStatus = 'granted';
    currentCanAskAgain = true;
    const stateAfterGrant = await locationService.refreshPermissionStatus();
    if (stateAfterGrant !== 'granted') {
      throw new Error(`Expected refreshed permission state === 'granted', got ${stateAfterGrant}`);
    }
  } finally {
    console.warn = origWarn;
  }

  console.log(
    `location-permission: all cases passed (getPerm=${getPermCalls}, req=${requestPermCalls})`,
  );
}

run().catch(err => {
  console.error(err);
  (Function('return process')() as any).exit(1);
});

export {};
