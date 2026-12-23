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

for (const appName of ['tutor-app', 'ucat-app']) {
  test(`${appName} Play promotion publishes the exact approved bundle at 100 percent`, async () => {
    const expected = { name: `cd-${candidate.source}`, versionCodes: ['12'], status: 'completed' };
    let productionReleases = [{ versionCodes: ['7'], status: 'completed' }];
    let verified = false;
    let commits = 0;
    const store = googleStore(async (path, options = {}) => {
      if (path.endsWith('/internal/releases')) return { releases: [published(12)] };
      if (path.endsWith('/production/releases') || path.endsWith('/qa/releases')) return {};
      if (path.endsWith('/edits')) return { id: 'edit-1' };
      if (path.endsWith('/tracks')) return { tracks: [
        { track: 'internal', releases: [{ versionCodes: ['12'], status: 'completed' }] },
        { track: 'production', releases: productionReleases },
      ] };
      if (path.endsWith('/tracks/production')) {
        assert.deepEqual(options.body, { track: 'production', releases: [expected] });
        return {};
      }
      if (path.endsWith(':commit')) {
        assert.equal(verified, true);
        productionReleases = [expected];
        commits += 1;
        return {};
      }
      if (path.endsWith('/edits/edit-1') && options.method === 'DELETE') return null;
      throw new Error('Unexpected store request');
    }, storeApps[appName]);
    assert.equal(await store.promote(candidate, async () => { verified = true; }), 'production-completed');
    assert.equal(await store.promote(candidate, async () => assert.fail('Already promoted')), 'production-completed');
    assert.equal(commits, 1);
  });
}

test('App Store verifies internal testing from the exact build and its included beta groups', async () => {
  let linkedGroup = 'other';
  let internal = false;
  let total = 1;
  const store = appleStore(async (path) => {
    if (path === `/v1/apps/${student.apple}`) return { data: { attributes: { bundleId: student.ios } } };
    if (path.startsWith('/v1/builds?')) return { data: [{ id: 'candidate', attributes: { processingState: 'VALID' },
      relationships: { preReleaseVersion: { data: { id: 'version' } } } }],
    included: [{ id: 'version', attributes: { version: candidate.version, platform: 'IOS' } }] };
    if (path.startsWith('/v1/builds/candidate?') && new URLSearchParams(path.split('?')[1]).get('include') === 'betaGroups') {
      return {
        data: { id: 'candidate', relationships: { betaGroups: {
          data: [{ type: 'betaGroups', id: linkedGroup }], meta: { paging: { total } },
        } } },
        included: [
          { type: 'betaGroups', id: 'other', attributes: { name: 'Other testers', isInternalGroup: true } },
          { type: 'betaGroups', id: 'group', attributes: { name: 'Release testers', isInternalGroup: internal } },
        ],
      };
    }
    throw Object.assign(new Error('Developer credentials cannot read the standalone beta groups endpoint'), { status: 403 });
  }, student, 'Release testers');
  assert.deepEqual(await store.testing(candidate), { status: 'processed' });
  linkedGroup = 'group';
  assert.deepEqual(await store.testing(candidate), { status: 'processed' });
  internal = true;
  assert.deepEqual(await store.testing(candidate), { status: 'testing-ready' });
  total = 51;
  await assert.rejects(store.testing(candidate), /Incomplete App Store Connect beta group evidence/u);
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
