import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appleStore, googleStore, storeApps } from './mobile-store.mjs';

const student = storeApps['student-app'];
const candidate = { number: '12', version: '1.6.7', source: 'a'.repeat(40) };
const edit = '/androidpublisher/v3/applications/com.altitutor.student/edits/edit-1';
const published = (number) => ({
  activeArtifacts: [{ versionCode: number }], releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_PUBLISHED',
});

test('Play distinguishes an existing internal candidate from a distributed production binary', async () => {
  const calls = [];
  const store = googleStore(async (path, options = {}) => {
    calls.push([path, options.method]);
    if (path.endsWith('/production/releases')) return { releases: [published(11), {
      activeArtifacts: [{ versionCode: 13 }], releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_IN_REVIEW',
    }] };
    if (path.endsWith('/internal/releases')) return { releases: [published(12)] };
    if (path.endsWith('/qa/releases')) return {};
    throw new Error('Unexpected store mutation');
  }, student);
  assert.deepEqual(await store.distributed(), [{ number: '11' }]);
  assert.deepEqual(await store.testing(candidate), { status: 'testing-ready' });
  assert.equal(calls.every(([, method]) => method === undefined), true);
  assert.deepEqual(await store.testing({ number: '13' }), { status: 'processing' });
});

test('Play treats no-content optional tracks as empty for Tutor Android', async () => {
  const tutor = storeApps['tutor-app'];
  const store = googleStore(async (path) => {
    if (path.endsWith('/production/releases')) return { releases: [published(7)] };
    if (path.endsWith('/internal/releases')) return null;
    if (path.endsWith('/qa/releases')) throw Object.assign(new Error('Track not found'), { status: 404 });
    throw new Error('Unexpected store request');
  }, tutor);

  assert.deepEqual(await store.distributed(), [{ number: '7' }]);
  assert.equal(await store.testing({ version: '1.0.1', number: '11' }), null);
  assert.deepEqual(await store.testing({ version: '1.0.0', number: '7' }), { status: 'testing-ready' });
});

test('Play fails closed when the required production track has no content', async () => {
  const store = googleStore(async () => null, storeApps['tutor-app']);

  await assert.rejects(store.distributed(), /Incomplete Play release lifecycle evidence/u);
});

test('Play promotion stages the approved bundle at ten percent and skips a duplicate commit', async () => {
  let promoted = false;
  let commits = 0;
  const store = googleStore(async (path, options = {}) => {
    if (path.endsWith('/internal/releases')) return { releases: [published(12)] };
    if (path.endsWith('/production/releases') || path.endsWith('/qa/releases')) return {};
    if (path.endsWith('/edits')) return { id: 'edit-1' };
    if (path.endsWith('/tracks')) return { tracks: [
      { track: 'internal', releases: [{ versionCodes: ['12'], status: 'completed' }] },
      { track: 'production', releases: [
        { versionCodes: ['11'], status: 'completed' },
        ...(promoted ? [{ versionCodes: ['12'], status: 'inProgress', userFraction: 0.1 }] : []),
      ] },
    ] };
    if (path.endsWith('/tracks/production')) {
      assert.deepEqual(options.body.releases[1].versionCodes, ['12']);
      assert.equal(options.body.releases[1].userFraction, 0.1);
      return {};
    }
    if (path.endsWith(':commit')) { commits += 1; promoted = true; return {}; }
    if (path === edit && options.method === 'DELETE') return null;
    throw new Error('Unexpected store request');
  }, student);
  assert.equal(await store.promote(candidate, async () => {}), 'production-inProgress');
  assert.equal(await store.promote(candidate, async () => {}), 'production-inProgress');
  assert.equal(commits, 1);
});

test('App Store testing readiness is tied to the configured group', async () => {
  let groupName = 'Other internal testers';
  const store = appleStore(async (path) => {
    if (path === `/v1/apps/${student.apple}`) return { data: { attributes: { bundleId: student.ios } } };
    if (path.startsWith('/v1/builds?')) return { data: [{ id: 'candidate', attributes: { processingState: 'VALID' },
      relationships: { preReleaseVersion: { data: { id: 'version' } } } }],
    included: [{ id: 'version', attributes: { version: candidate.version, platform: 'IOS' } }] };
    return { data: [{ id: 'group', attributes: { name: groupName, isInternalGroup: true } }] };
  }, student, 'Release testers');
  assert.deepEqual(await store.testing(candidate), { status: 'processed' });
  groupName = 'Release testers';
  assert.deepEqual(await store.testing(candidate), { status: 'testing-ready' });
});

test('App Store production inventory requires a public version tied to the exact build', async () => {
  const store = appleStore(async (path) => {
    if (path === `/v1/apps/${student.apple}`) return { data: { attributes: { bundleId: student.ios } } };
    return {
      data: [
        { attributes: { appStoreState: 'READY_FOR_DISTRIBUTION', versionString: '1.6.6' }, relationships: { build: { data: { id: 'earlier' } } } },
        { attributes: { appStoreState: 'PREPARE_FOR_SUBMISSION', versionString: '1.6.7' }, relationships: { build: { data: { id: 'candidate' } } } },
      ],
      included: [{ id: 'earlier', attributes: { version: '11' } }, { id: 'candidate', attributes: { version: '12' } }],
    };
  }, student);
  assert.deepEqual(await store.distributed(), [{ version: '1.6.6', number: '11' }]);
});
