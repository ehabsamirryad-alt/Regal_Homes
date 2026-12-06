import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const worker = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('../styles.js', import.meta.url), 'utf8');
const bridgeApi = await readFile(new URL('../api/sentinel/health.js', import.meta.url), 'utf8');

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

test('Sentinel bridge is admin-session protected, rate-limited and read-only', () => {
  assert.ok(worker.includes('/api/admin/security/bridge'));
  assert.ok(worker.includes('x-sentinel-bridge-secret'));
  assert.ok(worker.includes('rateLimit("sentinel-bridge:"'));
  assert.ok(worker.includes('Read-only checks only; no CI jobs or deployments are triggered.'));
  assert.ok(worker.includes('api/sentinel/health'));
});

test('Sentinel dashboard renders live bridge results without exposing credentials', () => {
  assert.ok(worker.includes('api(\'/api/admin/security/bridge\')'));
  assert.ok(worker.includes('bridgeSummary'));
  assert.ok(worker.includes('bridge.ok?\'good\''));
  assert.ok(!worker.includes('SENTINEL_BRIDGE_SECRET</b>'));
});

test('Bridge API requires a constant-time secret check and only performs GET read checks', () => {
  assert.ok(bridgeApi.includes('timingSafeEqual'));
  assert.ok(bridgeApi.includes('req.method !== \"GET\"'));
  assert.ok(bridgeApi.includes('x-sentinel-bridge-secret'));
  assert.ok(bridgeApi.includes('Promise.all'));
  assert.ok(!bridgeApi.includes('process.env.SENTINEL_BRIDGE_SECRET +'));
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
