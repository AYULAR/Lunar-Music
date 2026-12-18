import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { classifyDirectError, createDirectFallbackTracker } = require('../src/main/direct-fallback.js');

test('classifyDirectError maps PO Token, SABR/network, MSE/media, and generic errors', () => {
  assert.equal(classifyDirectError('BotGuard mint failed for PO Token'), 'PO Token の取得に失敗しました');
  assert.equal(classifyDirectError('SabrStream HTTP 403 error'), '音声ストリームの取得に失敗しました');
  assert.equal(classifyDirectError('Unsupported MSE mime: audio/webm'), '音声のデコードに失敗しました');
  assert.equal(classifyDirectError('Something unexpected happened'), 'Direct Engine で再生エラーが発生しました');
});

test('createDirectFallbackTracker tracks failures, deduplicates, expires window, and resets', () => {
  let t = 1000;
  const tracker = createDirectFallbackTracker({ threshold: 2, windowMs: 60000, dedupeMs: 1500, now: () => t });

  const first = tracker.recordFailure({ videoId: 'aaaaaaaaaaa', streamId: 1, message: 'SabrStream 403' });
  assert.equal(first.deduplicated, false);
  assert.equal(first.count, 1);
  assert.equal(first.reachedThreshold, false);

  const dupStream = tracker.recordFailure({ videoId: 'aaaaaaaaaaa', streamId: 1, message: 'MSE error' });
  assert.equal(dupStream.deduplicated, true);
  assert.equal(dupStream.count, 1);
  assert.equal(dupStream.reachedThreshold, false);

  t += 500;
  const dupVideoSoon = tracker.recordFailure({ videoId: 'aaaaaaaaaaa', streamId: 2, message: 'SabrStream 403' });
  assert.equal(dupVideoSoon.deduplicated, true);
  assert.equal(dupVideoSoon.count, 1);

  t += 2000;
  const second = tracker.recordFailure({ videoId: 'bbbbbbbbbbb', streamId: 3, message: 'PO Token failed' });
  assert.equal(second.deduplicated, false);
  assert.equal(second.count, 2);
  assert.equal(second.reachedThreshold, true);
  assert.equal(second.reason, 'PO Token の取得に失敗しました');

  tracker.recordSuccess();
  const afterSuccess = tracker.recordFailure({ videoId: 'ccccccccccc', streamId: 4, message: 'network error' });
  assert.equal(afterSuccess.count, 1);
  assert.equal(afterSuccess.reachedThreshold, false);

  t += 70000;
  const afterWindow = tracker.recordFailure({ videoId: 'ddddddddddd', streamId: 5, message: 'network error' });
  assert.equal(afterWindow.count, 1);
  assert.equal(afterWindow.reachedThreshold, false);

  tracker.reset();
  const afterReset = tracker.recordFailure({ videoId: 'eeeeeeeeeee', streamId: 6, message: 'network error' });
  assert.equal(afterReset.count, 1);
});
