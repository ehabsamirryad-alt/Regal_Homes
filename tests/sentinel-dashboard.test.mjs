import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const worker = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('../styles.js', import.meta.url), 'utf8');

test('REGAL SENTINEL is integrated into the admin navigation and dashboard', () => {
  assert.ok(worker.includes('data-admin-tab=\\"security\\"'));
  assert.ok(worker.includes('id=\\"sentinelMetrics\\"'));
  assert.ok(worker.includes('id=\\"sentinelInternal\\"'));
  assert.ok(worker.includes('id=\\"sentinelExternal\\"'));
  assert.ok(worker.includes('function renderSentinel(d)'));
  assert.ok(worker.includes('renderSentinel(d)'));
});

test('Sentinel status is sourced from read-only production schema queries', () => {
  assert.ok(worker.includes('system:{checkedAt:now,worker:{status:"ok"'));
  assert.ok(worker.includes('publishedListings:Number(listingState?.published||0)'));
  assert.ok(worker.includes('mfaEnabled:Number(mfaState?.enabled||0)===1'));
  assert.ok(worker.includes('wafEvents:"not_connected"'));
  assert.ok(worker.includes('observability:"enabled"'));
});

test('Sentinel dashboard has responsive desktop and mobile layouts', () => {
  assert.ok(styles.includes('.sentinel-metrics{display:grid'));
  assert.ok(styles.includes('.sentinel-layer-grid{display:grid'));
  assert.ok(styles.includes('@media(max-width:760px){.sentinel-layer-grid'));
  assert.ok(styles.includes('@media(max-width:390px){.sentinel-check-grid'));
});

test('Public site remains separate from private Sentinel admin data', () => {
  const publicPage = worker.slice(0, worker.indexOf('const ADMIN'));
  assert.doesNotMatch(publicPage, /sentinelMetrics|sentinelInternal|sentinelExternal/);
});
