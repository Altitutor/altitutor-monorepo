import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliverExpo, evaluateRollout } from './mobile-expo-release.mjs';
import { createEas, expoProviders } from './mobile-expo-provider.mjs';

const release = { app: 'tutor-app', platform: 'ios', profile: 'production', source: 'a'.repeat(40), runtime: 'b'.repeat(40) };
const build = {
  id: 'build-123', status: 'FINISHED', channel: 'production', distribution: 'STORE',
  runtimeVersion: release.runtime, gitCommitHash: release.source, appVersion: '1.1.0', appBuildVersion: '20',
};

function providers(options = {}) {
  const effects = [];
  return {
    effects,
    distributedBuild: async () => options.distributed ?? null,
    sourceBuild: async () => options.sourceBuild ?? null,
    update: async () => options.update ?? null,
    publish: async (percentage) => { effects.push(['publish', percentage]); return { group: 'group-1', id: 'update-1' }; },
    build: async () => { effects.push(['build']); return build; },
    testing: async () => options.testing ?? null,
    upload: async (id) => { effects.push(['upload', id]); return { status: 'uploaded' }; },
    verify: async () => {},
  };
}

test('a finished production EAS build is submitted to testing until there is real distribution evidence', async () => {
  const p = providers({ sourceBuild: build });
  const result = await deliverExpo(release, p);
  assert.deepEqual(p.effects, [['upload', 'build-123']]);
  assert.equal(result.state, 'uploaded');
  assert.equal(result.build.id, 'build-123');
});

test('publishes a small OTA only to a matching distributed runtime and channel', async () => {
  const p = providers({ distributed: build });
  assert.equal((await deliverExpo(release, p)).state, 'rolling-out');
  assert.deepEqual(p.effects, [['publish', 10]]);
  const wrong = providers({ distributed: { ...build, channel: 'preview' }, sourceBuild: build });
  await deliverExpo(release, wrong);
  assert.deepEqual(wrong.effects, [['upload', 'build-123']]);
});

test('recovers the exact already-uploaded build without uploading again', async () => {
  const p = providers({ sourceBuild: build, testing: { status: 'testing-ready' } });
  assert.equal((await deliverExpo(release, p)).state, 'testing-ready');
  assert.deepEqual(p.effects, []);
});

test('resumes the exact existing update and holds ambiguous uploads', async () => {
  const update = { group: 'group-1', id: 'update-1', rolloutPercentage: 10 };
  const p = providers({ update });
  assert.deepEqual((await deliverExpo(release, p)).update, update);
  assert.deepEqual(p.effects, []);
  const pending = providers({ sourceBuild: build, testing: { status: 'upload-pending' } });
  assert.equal((await deliverExpo(release, pending)).state, 'upload-pending');
  assert.deepEqual(pending.effects, []);
});

test('canary requires useful startup coverage without fatal events or a startup regression', () => {
  const healthy = { sessions: 30, fatals: 0, startupP90: 1600, baselineP90: 1300 };
  assert.equal(evaluateRollout(healthy), 'promote');
  assert.equal(evaluateRollout({ ...healthy, sessions: 0 }), 'wait');
  assert.equal(evaluateRollout({ ...healthy, baselineP90: null }), 'wait');
  assert.equal(evaluateRollout({ ...healthy, fatals: 1 }), 'hold');
  assert.equal(evaluateRollout({ ...healthy, startupP90: 4000 }), 'hold');
});

test('reads the OTA fingerprint after the EAS 24.9 environment banner', async () => {
  const fingerprint = { hash: release.runtime };
  const json = JSON.stringify(fingerprint, null, 2);
  const banner = 'Environment variables with visibility "Plain text" and "Sensitive" loaded from the "production" environment on EAS: EXPO_PUBLIC_SITE_URL.';
  const empty = 'No environment variables with visibility "Plain text" and "Sensitive" found for the "production" environment on EAS.';
  let stdout = `${banner}\n\n${json}\n`;
  const eas = createEas(process.cwd(), async () => ({ stdout }));
  const args = ['--environment', 'production', '--platform', 'ios', '--non-interactive'];

  assert.deepEqual(await eas('fingerprint:generate', args), fingerprint);
  stdout = `${empty}\n\n${json}\n`;
  assert.deepEqual(await eas('fingerprint:generate', args), fingerprint);
  stdout = json;
  assert.deepEqual(await eas('fingerprint:generate', args), fingerprint);
  stdout = `${banner}\n${json}\nUnexpected output`;
  await assert.rejects(eas('fingerprint:generate', args), /did not return confirmed evidence/u);
  stdout = `Unexpected output\n${json}`;
  await assert.rejects(eas('fingerprint:generate', args), /did not return confirmed evidence/u);
  stdout = `${banner}\n${json}`;
  await assert.rejects(eas('update', args), /did not return confirmed evidence/u);
});

test('recovers an OTA using EAS 24.9 branch and group response formats', async () => {
  const group = '00000000-0000-4000-9000-000000000001';
  const id = '00000000-0000-4000-9000-000000000002';
  const message = `mobile-cd:${release.source}:production:ios`;
  let listedMessage;
  const eas = async (command, args) => {
    if (command === 'channel:list') {
      assert.equal(args[args.indexOf('--limit') + 1], '25');
      return { currentPage: [{ name: 'production', branchMapping: JSON.stringify({
        data: [{ branchId: 'main-branch', branchMappingLogic: 'true' }],
      }) }] };
    }
    if (command === 'channel:view') return { currentPage: { updateBranches: [{ id: 'main-branch', name: 'production' }] } };
    if (command === 'update:list') {
      assert.deepEqual(args.slice(0, 2), ['--branch', 'production']);
      return { currentPage: [{ group, message: listedMessage, rolloutPercentage: 10 }] };
    }
    if (command === 'update:view') return [{ group, id, message, platform: 'ios', branch: 'production',
      runtimeVersion: release.runtime, gitCommitHash: release.source, createdAt: '2026-12-02T00:00:00Z' }];
    throw new Error('Unexpected EAS command');
  };
  const provider = expoProviders(release, { eas });
  const expected = { group, id, source: release.source, rolloutPercentage: 10, createdAt: '2026-12-02T00:00:00Z' };
  for (listedMessage of [`[Dec 2 12:30 by robot] ${message}`, `"${message}" (2 minutes ago by GitHub App · @Altitutor (robot))`]) {
    assert.deepEqual(await provider.update(), expected);
    assert.deepEqual(await provider.activeCanary(), expected);
  }
  listedMessage = `"prefix ${message}" (2 minutes ago by robot)`;
  assert.equal(await provider.update(), null);
  assert.equal(await provider.activeCanary(), null);
});
