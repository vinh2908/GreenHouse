import { shouldRetryQueryError } from './query-client';

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`query-client.spec failed: ${msg}`);
}

function run() {
  // Never retry auth sentinels or 4xx client errors (except 408 timeout / 429 rate-limit)
  assert(
    shouldRetryQueryError(0, { name: 'SessionExpiredError' }) === false,
    'must not retry SessionExpiredError',
  );
  assert(
    shouldRetryQueryError(0, { name: 'NoSessionError' }) === false,
    'must not retry NoSessionError',
  );
  assert(
    shouldRetryQueryError(0, { response: { status: 401 } }) === false,
    'must not retry HTTP 401',
  );
  assert(
    shouldRetryQueryError(0, { response: { status: 404 } }) === false,
    'must not retry HTTP 404',
  );

  // Retry transient network drops, 5xx cold starts, and 408/429 up to 2 times
  assert(
    shouldRetryQueryError(0, { code: 'ECONNABORTED' }) === true,
    'must retry timeout attempt 0',
  );
  assert(
    shouldRetryQueryError(1, { response: { status: 503 } }) === true,
    'must retry 503 attempt 1',
  );
  assert(
    shouldRetryQueryError(1, { response: { status: 429 } }) === true,
    'must retry 429 attempt 1',
  );
  assert(shouldRetryQueryError(2, { code: 'ECONNABORTED' }) === false, 'stop retrying after 2');

  console.log('query-client.spec: ALL PASS');
}

run();
