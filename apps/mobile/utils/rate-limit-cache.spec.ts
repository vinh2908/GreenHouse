// utils/rate-limit-cache.spec.ts — tests for R32 429 retry/backoff & non-empty cache guard.
declare const require: (id: string) => any;
declare const __dirname: string;

const Module = require('node:module');
const path = require('node:path');

const storage = new Map<string, string>();
let fromCacheState = false;

const origLoad = Module._load;
Module._load = function patchedLoad(request: string, parent: unknown, isMain: boolean) {
  if (request === '@react-native-async-storage/async-storage') {
    return {
      __esModule: true,
      default: {
        getItem: async (k: string) => storage.get(k) ?? null,
        setItem: async (k: string, v: string) => {
          storage.set(k, v);
        },
      },
    };
  }
  if (request === 'react-native-toast-message') {
    return { __esModule: true, default: { show: () => undefined } };
  }
  if (request === '@/services/api-client') {
    return { __esModule: true, default: { defaults: { baseURL: 'https://example.test/api/v1' } } };
  }
  if (request === '@/services/query-client') {
    return {
      __esModule: true,
      queryClient: {
        invalidateQueries: () => undefined,
        getQueryData: () => undefined,
        setQueryData: () => undefined,
        setQueriesData: () => undefined,
      },
    };
  }
  if (request === '@/stores/offline.store') {
    return {
      useOfflineStore: {
        getState: () => ({
          isOnline: true,
          pendingCount: 0,
          pendingOnTheWayJobIds: [],
          fromCache: fromCacheState,
          setOnline: () => undefined,
          setPendingCount: () => undefined,
          setPendingOnTheWayJobIds: () => undefined,
          setFromCache: (v: boolean) => {
            fromCacheState = v;
          },
          setRateLimited: () => undefined,
        }),
      },
    };
  }
  if (request === '@/stores/settings.store') {
    return { useSettingsStore: { getState: () => ({ language: 'vi' }) } };
  }
  if (request.startsWith('@/')) {
    return origLoad.call(this, path.join(__dirname, '..', request.slice(2)), parent, isMain);
  }
  return origLoad.call(this, request, parent, isMain);
};

async function run() {
  const offline = require('../services/offline.service');

  // 1. Persisting empty [] must NOT wipe non-empty active jobs cache
  const sampleJobs = [{ _id: 'job-1', status: 'confirmed', title: 'Dọn dẹp nhà' }];
  await offline.cacheActiveJobs(sampleJobs);
  await offline.cacheActiveJobs([]);
  const cachedAfterEmptyWrite = await offline.getCachedActiveJobs();
  if (
    !Array.isArray(cachedAfterEmptyWrite) ||
    cachedAfterEmptyWrite.length !== 1 ||
    cachedAfterEmptyWrite[0]._id !== 'job-1'
  ) {
    throw new Error(
      `cacheActiveJobs([]) wiped valid cached job! got=${JSON.stringify(cachedAfterEmptyWrite)}`,
    );
  }

  // 2. Fallback resolver on 429 must keep previously displayed data & never fall back to empty []
  const err429 = { response: { status: 429, headers: { 'retry-after': '3' } } };
  if (typeof offline.resolveListFallbackOnError !== 'function') {
    throw new Error('offline.resolveListFallbackOnError is missing');
  }
  const keptPrev = offline.resolveListFallbackOnError(
    err429,
    { items: sampleJobs, page: 1, total_pages: 1 },
    [],
  );
  if (!keptPrev || keptPrev.items?.length !== 1) {
    throw new Error(
      `Expected previous non-empty list to be preserved on 429, got ${JSON.stringify(keptPrev)}`,
    );
  }
  const neverEmptyCache = offline.resolveListFallbackOnError(err429, { items: [] }, []);
  if (neverEmptyCache !== null) {
    throw new Error(
      `Expected null (do not fallback to empty cache) on 429 when both prev & cache empty, got ${JSON.stringify(neverEmptyCache)}`,
    );
  }

  // 3. 429 retry/backoff checks
  if (
    typeof offline.shouldRetryRateLimit !== 'function' ||
    typeof offline.getRateLimitRetryDelayMs !== 'function'
  ) {
    throw new Error('offline rate limit retry helpers missing');
  }
  if (!offline.shouldRetryRateLimit({ method: 'get', _rateLimitRetryCount: 0 }, err429)) {
    throw new Error('Expected GET with retryCount=0 to retry on 429');
  }
  if (offline.shouldRetryRateLimit({ method: 'post', _rateLimitRetryCount: 0 }, err429)) {
    throw new Error('Expected POST not to auto-retry blindly on 429');
  }
  if (offline.shouldRetryRateLimit({ method: 'get', _rateLimitRetryCount: 2 }, err429)) {
    throw new Error('Expected retryCount=2 to stop retrying 429');
  }
  const delayMs = offline.getRateLimitRetryDelayMs(err429, 0, () => 0.5);
  if (delayMs < 3000) {
    throw new Error(`Expected Retry-After: 3 to delay >= 3000ms, got ${delayMs}`);
  }

  console.log('rate-limit-cache: all cases passed');
}

run().catch(err => {
  console.error(err);
  (Function('return process')() as any).exit(1);
});

export {};
