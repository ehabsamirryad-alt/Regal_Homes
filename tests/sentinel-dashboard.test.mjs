import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const worker = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('../styles.js', import.meta.url), 'utf8');

test('REGAL SENTINEL is integrated into the admin navigation and dashboard', () => {
  assert.match(worker, /data-admin-tab=\\\"security\\\"[^>]*>[\\s\\S]*?REGAL SENTINEL/);
  assert.match(worker, /id=\\\"sentinelMetrics\\\"/);
  assert.match(worker, /id=\\\"sentinelInternal\\\"/);
  assert.match(worker, /id=\\\"sentinelExternal\\\"/);
  assert.match(worker, /function renderSentinel\\(d\\)/);
  assert.match(worker, /renderSentinel\\(d\\)/);
});

test('Sentinel status is sourced from read-only production schema queries', () => {
  assert.match(worker, /system:\\{checkedAt:now,worker:\\{status:\\\"ok\\\"/);
  assert.match(worker, /publishedListings:Number\\(listingState\\?\\.published\\|\\|0\\)/);
  assert.match(worker, /mfaEnabled:Number\\(mfaState\\?\\.enabled\\|\\|0\\)===1/);
  assert.match(worker, /wafEvents:\\\"not_connected\\\"/);
  assert.match(worker, /observability:\\\"enabled\\\"/);
});

test('Sentinel dashboard has responsive desktop and mobile layouts', () => {
  assert.match(styles, /\\.sentinel-metrics\\{display:grid/);
  assert.match(styles, /\\.sentinel-layer-grid\\{display:grid/);
  assert.match(styles, /@media\\(max-width:760px\\)\\{\\.sentinel-layer-grid/);
  assert.match(styles, /@media\\(max-width:390px\\)\\{\\.sentinel-check-grid/);
});

test('Public site remains separate from private Sentinel admin data', () => {
  const publicPage = worker.slice(0, worker.indexOf('const ADMIN'));
  assert.doesNotMatch(publicPage, /sentinelMetrics|sentinelInternal|sentinelExternal/);
});
