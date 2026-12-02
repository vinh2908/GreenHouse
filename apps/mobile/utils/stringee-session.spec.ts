// utils/stringee-session.spec.ts — tests for R32 Stringee multi-call cleanup & client reuse.
// Standalone Node spec (run with tsc --module commonjs --target es2020 && node).
declare const require: (id: string) => any;
declare const __dirname: string;

const Module = require('node:module');
const path = require('node:path');

const counts = {
  connect: 0,
  disconnect: 0,
  makeCall: 0,
  sessionReset: 0,
  callSeq: 0,
};
const hangupCalls: string[] = [];

const origLoad = Module._load;
Module._load = function patchedLoad(request: string, parent: unknown, isMain: boolean) {
  if (request === 'react-native') {
    return {
      Platform: { OS: 'android' },
      NativeModules: { RNStringeeClient: {}, RNStringeeCall: {} },
    };
  }
  if (request === 'stringee-react-native') {
    return {
      StringeeClient: class MockClient {},
      StringeeCall: class MockCall {},
    };
  }
  if (request.startsWith('@/')) {
    const resolved = path.join(__dirname, '..', request.slice(2));
    return origLoad.call(this, resolved, parent, isMain);
  }
  return origLoad.call(this, request, parent, isMain);
};

function checkEq(actual: number, expected: number, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label} (expected ${expected}, got ${actual})`);
  }
}

async function run() {
  const { stringeeService } = require('../services/stringee.service');

  const clientRef = {
    getId: () => 'client-uuid-1',
    connect: (_token: string) => {
      counts.connect += 1;
    },
    disconnect: () => {
      counts.disconnect += 1;
    },
  };

  const callRef = {
    makeCall: (_params: string, cb: (s: boolean, c: number, m: string, id: string) => void) => {
      counts.makeCall += 1;
      counts.callSeq += 1;
      cb(true, 0, 'Success', `call-${counts.callSeq}`);
    },
    initAnswer: (_id: string, cb: (s: boolean, c: number, m: string) => void) => cb(true, 0, 'ok'),
    answer: (_id: string, cb: (s: boolean, c: number, m: string) => void) => cb(true, 0, 'ok'),
    hangup: (id: string, cb?: () => void) => {
      hangupCalls.push(id);
      cb?.();
    },
    reject: (_id: string, cb?: () => void) => cb?.(),
    mute: () => undefined,
    setSpeakerphoneOn: () => undefined,
  };

  if (typeof stringeeService.setCallSessionResetListener === 'function') {
    stringeeService.setCallSessionResetListener(() => {
      counts.sessionReset += 1;
      stringeeService._registerCall(null);
      stringeeService._registerCall(callRef);
    });
  }

  stringeeService._registerClient(clientRef);
  stringeeService._registerCall(callRef);

  // ── Call 1: Connect -> MakeCall -> Connected -> Remote ends call ───────────
  const connected1 = stringeeService.ensureConnected('jwt-token-call-1', 'user-h2');
  if (!connected1) throw new Error('Call 1 ensureConnected failed');
  checkEq(counts.connect, 1, 'Call 1 connectCount');
  stringeeService._handleClientConnect();

  let ended1 = false;
  const started1 = stringeeService.makeOutgoingCall({
    myUserId: 'user-h2',
    partnerId: 'user-cust',
    events: {
      onEnded: () => {
        ended1 = true;
      },
    },
  });
  if (!started1) throw new Error('Call 1 makeOutgoingCall returned false');
  checkEq(counts.makeCall, 1, 'Call 1 makeCallCount');

  // Remote hangs up first (signaling ENDED = 4) -> local MUST still invoke callRef.hangup('call-1')
  // so native Utils.stopAudioManager() stops Call 1 audio cleanly!
  stringeeService._handleSignalingState({
    callId: 'call-1',
    code: 4,
    reason: 'Ended by remote',
    sipCode: 200,
    sipReason: 'OK',
  });
  if (!ended1) {
    throw new Error('Call 1 onEnded did not fire on remote hangup');
  }
  if (!hangupCalls.includes('call-1')) {
    throw new Error(
      `Remote hangup did NOT trigger callRef.hangup('call-1') for native stopAudioManager()! hangupCalls=${JSON.stringify(hangupCalls)}`,
    );
  }
  if (counts.sessionReset < 1) {
    throw new Error(
      `StringeeHost session reset listener was NOT notified after Call 1 ended (sessionResetCount=${counts.sessionReset})`,
    );
  }

  // ── Call 2: New JWT token for SAME user must NOT tear down & reconnect client ──
  const connected2 = stringeeService.ensureConnected('jwt-token-call-2', 'user-h2');
  if (!connected2) {
    throw new Error('Call 2 ensureConnected returned false');
  }
  checkEq(counts.connect, 1, 'Call 2 reused connected StringeeClient');
  checkEq(counts.disconnect, 0, 'Call 2 did not disconnect');

  const started2 = stringeeService.makeOutgoingCall({
    myUserId: 'user-h2',
    partnerId: 'user-cust',
    events: {},
  });
  if (!started2) throw new Error('Call 2 makeOutgoingCall returned false');
  checkEq(counts.makeCall, 2, 'Call 2 makeCallCount');

  // Local hangup for Call 2 -> hangup('call-2') + session reset >= 2
  stringeeService.hangupCurrent();
  if (!hangupCalls.includes('call-2') || counts.sessionReset < 2) {
    throw new Error(
      `Call 2 hangup cleanup failed: hangupCalls=${JSON.stringify(hangupCalls)}, sessionResetCount=${counts.sessionReset}`,
    );
  }

  // ── Call 3: Ensure 3rd call also connects/places call cleanly ──────────────
  const started3 = stringeeService.makeOutgoingCall({
    myUserId: 'user-h2',
    partnerId: 'user-cust',
    events: {},
  });
  if (!started3) throw new Error('Call 3 makeOutgoingCall returned false');
  checkEq(counts.makeCall, 3, 'Call 3 makeCallCount');

  console.log('stringee-session: all cases passed');
}

run().catch(err => {
  console.error(err);
  (Function('return process')() as any).exit(1);
});

export {};
