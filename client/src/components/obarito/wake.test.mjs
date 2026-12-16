import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wakeCommand, wakeWord } from './wake.mjs';

test('extracts a command after the wake word', () => {
  assert.equal(
    wakeCommand('Hey OBARITO, find my previous conversation'),
    'find my previous conversation',
  );
  assert.equal(wakeCommand('tell me about water quality'), undefined);
});

test('stopping cancels a pending on-device language availability check', async () => {
  const saved = ['window', 'document', 'isSecureContext'].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  let resolveAvailability;
  let starts = 0;
  class Recognition {
    addEventListener() {}
    start() {
      starts++;
    }
    abort() {}
  }
  Recognition.prototype.processLocally = false;
  Recognition.available = () => new Promise((resolve) => (resolveAvailability = resolve));

  globalThis.window = { SpeechRecognition: Recognition };
  globalThis.document = { hidden: false, addEventListener() {} };
  globalThis.isSecureContext = true;

  try {
    const controller = wakeWord({ onCommand() {}, onState() {} });
    const starting = controller.start('en');
    controller.stop();
    resolveAvailability('available');
    await starting;
    assert.equal(controller.enabled, false);
    assert.equal(starts, 0);
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
