import { test } from 'node:test';
import assert from 'node:assert/strict';
import { originFrom } from './screenOrigin.ts';

test('Windows: screenLeft/screenTop are already top-left', () => {
  assert.deepEqual(originFrom(0, 0, 1080, false), { x: 0, y: 0 });
  assert.deepEqual(originFrom(-1920, 120, 1080, false), { x: -1920, y: 120 });
});

test('macOS: WebKit counts screenTop from the bottom of the primary screen', () => {
  // The lab reading: the overlay at the top-left of a 1024×768 screen reports screenTop = 768.
  assert.deepEqual(originFrom(0, 768, 768, true), { x: 0, y: 0 });
  // A window whose top edge is 100 points below the top of a 982-point screen.
  assert.deepEqual(originFrom(40, 882, 982, true), { x: 40, y: 100 });
});
