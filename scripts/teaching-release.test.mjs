import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkAutomaticDispatch, plan } from './teaching-release.mjs';
import { isClosedTeachingVersion, teachingTestFlightGroup } from './teaching-release-build.mjs';

const command = fileURLToPath(new URL('./teaching-release.mjs', import.meta.url));
function invoke(action, input, extra = {}) {
  return spawnSync(process.execPath, [command, action], {
    input: JSON.stringify(input), encoding: 'utf8',
    env: { PATH: process.env.PATH, ...extra },
  });
}

test('signing command rejects missing credentials without exposing values', () => {
  const result = invoke('credentials', {});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Missing protected secret: TEACHING_DISTRIBUTION_P12_BASE64/);
  assert.equal(result.stdout, '');
});

const sourceSHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
function fixture(overrides = {}) {
  return {
    sourceSHA, workflowRef: 'refs/heads/main', backend: 'production',
    branchSHA: sourceSHA, runNumber: 41, runAttempt: 1, upload: false,
    ciJobs: ['Lint', 'Type Check', 'Test', 'UCAT Contracts', 'Build', 'Web Browser and Database'].map((name) => ({ name: `Verify release commit / ${name}`, conclusion: 'success' })), deployment: { sha: sourceSHA, status: 'success' },
    api: { sha: sourceSHA, contract: 1, authStatus: 401, ready: true },
    environment: { reviewers: [{ type: 'User', id: 155211953 }], branches: ['main', 'develop'], canAdminsBypass: false },
    ...overrides,
  };
}

test('release planning accepts only a pinned source and trusted dispatch branch', () => {
  for (const overrides of [
    { sourceSHA: 'main' },
    { sourceSHA: 'a'.repeat(39) },
    { workflowRef: 'refs/heads/unreviewed' },
    { branchSHA: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
  ]) {
    const result = invoke('plan', fixture(overrides));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Pinned source|Trusted dispatch|Current release branch/);
  }
  const result = invoke('plan', fixture());
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).sourceSHA, sourceSHA);
});

test('production planning requires matching successful CI, deployment and live API', () => {
  for (const overrides of [
    { backend: 'local' }, { backend: 'production', workflowRef: 'refs/heads/develop' },
    { ciJobs: [] }, { deployment: { sha: sourceSHA, status: 'in_progress' } },
    { deployment: { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', status: 'success' } },
    { api: { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', contract: 1, authStatus: 401, ready: true } },
    { api: { sha: sourceSHA, contract: 1, authStatus: 200, ready: true } },
  ]) {
    const result = invoke('plan', fixture(overrides));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Backend|CI|Deployment|Tutor API/);
  }
  const production = JSON.parse(invoke('plan', fixture()).stdout);
  assert.equal(production.apiURL, 'https://tutor.altitutor.com');
  const qa = invoke('plan', fixture({ backend: 'qa', workflowRef: 'refs/heads/develop' }));
  assert.equal(qa.status, 0, qa.stderr);
  assert.equal(JSON.parse(qa.stdout).apiURL, 'https://tutor.development.altitutor.com');
});

test('every retry gets a monotonic bounded build identity and upload remains opt-in', () => {
  for (const overrides of [
    { runNumber: 0 }, { runNumber: 9000 }, { runNumber: '41' },
    { runAttempt: 0 }, { runAttempt: 100 }, { upload: 'true' },
  ]) {
    const result = invoke('plan', fixture(overrides));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Build identity|Upload must/);
  }
  const first = JSON.parse(invoke('plan', fixture()).stdout);
  const retry = JSON.parse(invoke('plan', fixture({ runAttempt: 2, upload: true })).stdout);
  const next = JSON.parse(invoke('plan', fixture({ runNumber: 42 })).stdout);
  assert.equal(first.buildNumber, '1041.1.0');
  assert.equal(retry.buildNumber, '1041.2.0');
  assert.equal(next.buildNumber, '1042.1.0');
  assert.equal(first.upload, false);
  assert.equal(retry.upload, true);
});

test('signing plan refuses an unprotected or broadly deployable environment', () => {
  for (const environment of [null, {},
    { reviewers: [], branches: ['main', 'develop'], canAdminsBypass: false },
    { reviewers: [{ type: 'User', id: 155211953 }], branches: ['*'], canAdminsBypass: false },
    { reviewers: [{ type: 'User', id: 155211953 }], branches: ['main', 'develop'], canAdminsBypass: true },
  ]) {
    const result = invoke('plan', fixture({ environment }));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Protected Teaching environment/);
  }
});

test('an upload cannot reuse or go behind an Apple build, including ambiguous retries', () => {
  for (const existing of ['1041.1.0', '1041.2.0', '1042.1.0']) {
    const result = invoke('check-build', { buildNumber: '1041.1.0', existing: [existing] });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Build must be newer/);
  }
  const retry = invoke('check-build', { buildNumber: '1041.2.0', existing: ['1', '2', '1041.1.0'] });
  assert.equal(retry.status, 0, retry.stderr);
});

test('the protected signing approver must be Matthew alone', () => {
  for (const reviewers of [
    [{ type: 'User', id: 155211953 }, { type: 'User', id: 42 }],
    [{ type: 'User', id: 155211953 }, { type: 'Team', id: 42 }],
    [{ type: 'Team', id: 155211953 }],
    [{ type: 'User', id: 42 }],
  ]) {
    const result = invoke('plan', fixture({ environment: { reviewers, branches: ['main', 'develop'], canAdminsBypass: false } }));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Protected Teaching environment/);
  }
});

test('release CI evidence is the exact deployment run verification, not a separate PR run', () => {
  const missing = invoke('plan', fixture({ ciJobs: [] }));
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /CI/);
  const skippedBrowser = fixture().ciJobs.map((job) => ({ ...job,
    conclusion: job.name.endsWith('Web Browser and Database') ? 'skipped' : job.conclusion }));
  assert.notEqual(invoke('plan', fixture({ ciJobs: skippedBrowser })).status, 0);
  assert.equal(invoke('plan', fixture({ backend: 'qa', workflowRef: 'refs/heads/develop', ciJobs: skippedBrowser })).status, 0);
});

test('matching source does not approve a Tutor API with unavailable dependencies', () => {
  const result = invoke('plan', fixture({ api: { sha: sourceSHA, contract: 1, authStatus: 401, ready: false } }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Tutor API/);
});

test('automatic production TestFlight requires opt-in and an exact main bot dispatch', () => {
  const dispatch = {
    automaticTestFlight: true, enabled: true, actor: 'github-actions[bot]',
    workflowRef: 'refs/heads/main', workflowSHA: sourceSHA, sourceSHA,
    backend: 'production', upload: true, deploymentRunID: '123',
  };
  assert.doesNotThrow(() => checkAutomaticDispatch(dispatch));
  for (const override of [
    { enabled: false }, { actor: 'operator' }, { workflowSHA: 'b'.repeat(40) },
    { backend: 'qa' }, { workflowRef: 'refs/heads/develop' }, { upload: false }, { deploymentRunID: '' },
  ]) {
    assert.throws(() => checkAutomaticDispatch({ ...dispatch, ...override }), /exact main production deployment/);
  }
});

test('automatic signing requires exact deployment evidence and the unattended main branch policy', () => {
  const environment = { reviewers: [], branches: ['main'], canAdminsBypass: false, protectionRules: ['branch_policy'] };
  const input = fixture({ automaticTestFlight: true, upload: true, environment });
  assert.equal(plan(input, true).automaticTestFlight, true);
  assert.throws(() => plan(input), /exact deployment/);
  assert.throws(() => plan({ ...input, automaticTestFlight: false }, true), /must require the owner/);
  for (const override of [
    { branches: ['main', 'develop'] }, { protectionRules: ['branch_policy', 'wait_timer'] },
    { reviewers: [{ type: 'User', id: 155211953 }] }, { canAdminsBypass: true },
  ]) {
    assert.throws(() => plan({ ...input, environment: { ...environment, ...override } }, true), /main-only signing/);
  }
});

test('automatic TestFlight skips a published marketing version but allows a new open train', () => {
  const version = (versionString, appStoreState) => ({ attributes: { versionString, appStoreState } });
  const history = { data: [version('0.2.0', 'READY_FOR_DISTRIBUTION'), version('0.10.0', 'PREPARE_FOR_SUBMISSION')] };
  assert.equal(isClosedTeachingVersion('0.2', history), true);
  assert.equal(isClosedTeachingVersion('0.1.9', history), true);
  assert.equal(isClosedTeachingVersion('0.10.0', history), false);
  for (const state of ['PROCESSING_FOR_APP_STORE', 'PREORDER_READY_FOR_SALE', 'DEVELOPER_REMOVED_FROM_SALE', 'REMOVED_FROM_SALE']) {
    assert.equal(isClosedTeachingVersion('0.2.0', { data: [version('0.2.0', state)] }), true);
  }
  assert.throws(() => isClosedTeachingVersion('0.3.0', { ...history, links: { next: '/next' } }), /incomplete/);
});

test('automatic TestFlight accepts only a uniquely named internal group', async () => {
  const group = { id: 'internal', attributes: { name: 'Office iPads', isInternalGroup: true } };
  assert.equal(await teachingTestFlightGroup(async () => ({ data: [group] }), 'Office iPads', true), group);
  const external = { id: 'external', attributes: { ...group.attributes, isInternalGroup: false } };
  for (const data of [[external], [group, external], []]) {
    await assert.rejects(teachingTestFlightGroup(async () => ({ data }), 'Office iPads', true), /required audience/);
  }
});
