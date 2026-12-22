import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import YAML from 'yaml';
import { affectedMobileApps, mobileReceiptSource, teachingNeedsDelivery, verifyDeployment, verifyReleaseEnvironment } from './mobile-release-plan.mjs';
import { matchingTeachingRun, teachingOutcome } from './mobile-teaching.mjs';
import { assignTeachingPilot } from './teaching-release-build.mjs';

const sha = 'a'.repeat(40);
const repository = 'Altitutor/altitutor-monorepo';
const run = {
  id: 123, run_attempt: 1, event: 'push', status: 'completed', conclusion: 'success',
  path: '.github/workflows/supabase-deploy.yml', head_branch: 'main', head_sha: sha,
  repository: { full_name: repository }, head_repository: { full_name: repository },
};
const success = (name) => ({ name, status: 'completed', conclusion: 'success' });

test('automatic mobile delivery requires opt-in for preview and staged Play monitoring', () => {
  const workflow = YAML.parse(readFileSync(new URL('../.github/workflows/mobile-release.yml', import.meta.url), 'utf8'));
  const condition = workflow.jobs.plan.if;
  const production = { MOBILE_RELEASE_V2: 'true' };
  const previewOnly = { MOBILE_RELEASE_V2: 'preview' };
  const evaluate = ({ event, branch, vars, conclusion = 'success', operation = 'deliver' }) => runInNewContext(condition, {
    github: { ref: 'refs/heads/main', event_name: event, event: { workflow_run: { head_branch: branch, conclusion } } },
    vars,
    inputs: { operation },
  });
  const deploy = (branch, vars) => evaluate({ event: 'workflow_run', branch, vars });

  assert.equal(deploy('main', production), true);
  assert.equal(deploy('main', previewOnly), false);
  assert.equal(deploy('develop', production), false);
  assert.equal(deploy('develop', previewOnly), true);
  assert.equal(deploy('develop', { ...production, MOBILE_PREVIEW_ENABLED: 'true' }), true);
  assert.equal(evaluate({ event: 'workflow_run', branch: 'main', vars: production, conclusion: 'failure' }), false);
  assert.equal(evaluate({ event: 'schedule', vars: production }), false);
  assert.equal(evaluate({ event: 'schedule', vars: { ...production, MOBILE_PLAY_ROLLOUT_ENABLED: 'true' } }), true);
  assert.equal(evaluate({ event: 'workflow_dispatch', operation: 'promote', vars: production }), true);
  assert.equal(evaluate({ event: 'workflow_dispatch', vars: previewOnly }), true);
});

test('mobile path selection includes shared calendar consumers and independently selects Teaching', () => {
  assert.deepEqual(affectedMobileApps(['packages/native-calendar/src/calendar.ts', 'apps/admin-web/src/page.tsx']), [
    'student-app', 'tutor-app',
  ]);
  assert.deepEqual(affectedMobileApps(['apps/teaching-ipad/Sources/App.swift']), ['teaching-ipad']);
  assert.deepEqual(affectedMobileApps(['apps/tutor-web/src/app/api/teaching/release/route.ts']), ['teaching-ipad']);
  assert.deepEqual(affectedMobileApps(['docs/agents/mobile-release.md']), []);
  assert.deepEqual(affectedMobileApps(null), ['student-app', 'tutor-app', 'ucat-app', 'teaching-ipad']);
});

test('only a comparable published Teaching source can exclude unchanged production delivery', () => {
  const liveSource = 'b'.repeat(40);
  const release = { profile: 'production', source: sha };
  assert.equal(teachingNeedsDelivery(release, liveSource, '/checkout', (base, head, cwd) => {
    assert.deepEqual([base, head, cwd], [liveSource, sha, '/checkout']);
    return ['.github/workflows/teaching-ipad.yml', 'apps/ucat-app/app.json'];
  }), false);
  for (const path of ['apps/teaching-ipad/App/AltitutorTeachingApp.swift', 'apps/tutor-web/src/app/api/teaching/release/route.ts']) {
    assert.equal(teachingNeedsDelivery(release, liveSource, '/checkout', () => [path]), true);
  }
  assert.equal(teachingNeedsDelivery({ ...release, profile: 'preview' }, liveSource, '/checkout', () => []), true);
  assert.equal(teachingNeedsDelivery(release, undefined, '/checkout', () => []), true);
  assert.equal(teachingNeedsDelivery(release, liveSource, '/checkout', () => { throw new Error('diverged'); }), true);
});

test('production delivery requires the successful exact-SHA deployment and smoke check', () => {
  const jobs = [success('deploy'), success('Smoke production web apps')];
  assert.equal(verifyDeployment({ run, jobs, repository, branchHead: sha }).profile, 'production');
  assert.equal(verifyDeployment({
    run, jobs: [...jobs, success('Deploy tutor-web to Vercel production')],
    repository, branchHead: sha, requireTutorWeb: true,
  }).profile, 'production');
  assert.throws(() => verifyDeployment({ run, jobs: [success('deploy')], repository, branchHead: sha }), /smoke/i);
  assert.throws(() => verifyDeployment({ run, jobs, repository, branchHead: 'b'.repeat(40) }), /current/i);
  assert.throws(() => verifyDeployment({
    run: { ...run, head_repository: { full_name: 'other/fork' } }, jobs, repository, branchHead: sha,
  }), /trusted/i);
});

test('preview uses the completed development deployment without a production smoke job', () => {
  const preview = { ...run, head_branch: 'develop' };
  assert.equal(verifyDeployment({ run: preview, jobs: [success('deploy')], repository, branchHead: sha }).profile, 'preview');
  assert.throws(() => verifyDeployment({ run: preview, jobs: [], repository, branchHead: sha }), /deployment/i);
});

test('a Teaching retry reuses the existing protected upload for the exact environment and SHA', () => {
  const teaching = { ...run, path: '.github/workflows/teaching-release.yml', event: 'workflow_dispatch',
    display_title: `Teaching production ${sha} upload=true` };
  const release = { branch: 'main', source: sha, backend: 'production' };
  assert.equal(matchingTeachingRun([
    { ...teaching, head_branch: 'develop' },
    { ...teaching, display_title: `Teaching production ${sha} upload=false` },
    teaching,
  ], release), teaching);
  const automatic = { ...teaching, actor: { login: 'github-actions[bot]' },
    display_title: `${teaching.display_title} internal-testflight` };
  assert.equal(matchingTeachingRun([
    teaching, { ...automatic, actor: { login: 'operator' } }, automatic,
  ], { ...release, automaticTestFlight: true }), automatic);
  assert.equal(matchingTeachingRun([automatic, teaching], release), teaching);
});

test('a confirmed Teaching skip retains the processed source as the Expo delivery baseline', () => {
  const source = { conclusion: 'success', name: `Mobile source production ${sha}` };
  const skip = { conclusion: 'success', name: 'Teaching TestFlight skipped for closed marketing version' };
  const processed = { conclusion: 'success', name: 'Processed production mobile release', steps: [source, skip] };
  assert.equal(mobileReceiptSource([processed], 'production'), sha);
  assert.equal(mobileReceiptSource([{ ...processed, steps: [source] }], 'production'), null);
  assert.equal(mobileReceiptSource([{ ...processed, name: 'Delivered production mobile release', steps: [source] }], 'production'), sha);
});

test('automatic Teaching run evidence distinguishes an upload from a closed version', () => {
  for (const outcome of ['uploaded', 'closed-marketing-version']) {
    assert.equal(teachingOutcome({ total_count: 1, jobs: [{ conclusion: 'success',
      steps: [{ conclusion: 'success', name: `Teaching TestFlight outcome ${outcome}` }],
    }] }), outcome);
  }
  assert.throws(() => teachingOutcome({ total_count: 1, jobs: [{ conclusion: 'success', steps: [] }] }), /Missing exact/);
});

test('assigns exactly one processed Teaching build to the existing pilot group and verifies it', async () => {
  const build = '00000000-0000-4000-9000-000000000001';
  let assigned = false;
  const mutations = [];
  const call = async (path, options) => {
    if (path.startsWith('/v1/apps/')) return { data: [{ id: 'pilot', attributes: { name: 'Altitutor iPad Pilot' } }] };
    if (path.startsWith('/v1/builds/')) return { data: assigned ? [{ id: 'pilot' }] : [] };
    mutations.push({ path, options });
    assigned = true;
    return null;
  };
  assert.equal(await assignTeachingPilot(call, build), 'assigned');
  assert.equal(await assignTeachingPilot(call, build), 'assigned');
  assert.deepEqual(mutations, [{ path: '/v1/betaGroups/pilot/relationships/builds',
    options: { method: 'POST', body: { data: [{ type: 'builds', id: build }] } } }]);
});

test('preview and store promotion cannot use an implicitly created GitHub environment', () => {
  const reader = ({ branch = 'main', bypass = false } = {}) => (path) => path.includes('deployment-branch-policies')
    ? { total_count: 1, branch_policies: [{ name: branch, type: 'branch' }] }
    : { deployment_branch_policy: { custom_branch_policies: true }, can_admins_bypass: bypass,
      protection_rules: [{ type: 'required_reviewers', reviewers: [{}] }] };
  assert.doesNotThrow(() => verifyReleaseEnvironment('mobile-preview', false, reader()));
  assert.throws(() => verifyReleaseEnvironment('mobile-preview', false, reader({ branch: 'develop' })), /main branch/);
  assert.throws(() => verifyReleaseEnvironment('mobile-store-promotion', true, reader({ bypass: true })), /approval protection/);
});

test('Tutor keeps legacy production submissions and the separate release-testing profile', () => {
  const { submit } = JSON.parse(readFileSync(new URL('../apps/tutor-app/eas.json', import.meta.url)));
  assert.deepEqual(submit.production.android, { track: 'production', releaseStatus: 'completed' });
  assert.equal(submit.production.ios.ascAppId, '6834382269');
  assert.equal(submit['release-testing'].android.track, 'internal');
});

test('an exact Admin-only deployment cannot dispatch production Teaching signing', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'mobile-teaching-plan-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const dispatch = join(directory, 'dispatched');
  writeFileSync(join(directory, 'gh'), `#!/usr/bin/env node
const args = process.argv.slice(2);
const route = args[1];
const jobs = ${JSON.stringify([success('deploy'), success('Smoke production web apps'), success('Deploy admin-web to Vercel production')])};
if (args.includes('POST')) {
  require('node:fs').writeFileSync(process.env.TEST_DISPATCH_MARKER, 'posted');
  process.exit(42);
}
if (route.includes('/attempts/')) console.log(JSON.stringify({ jobs, total_count: jobs.length }));
else if (route.includes('/branches/')) console.log(JSON.stringify({ commit: { sha: '${sha}' } }));
else if (route.includes('/workflows/')) console.log(JSON.stringify({ workflow_runs: [] }));
else console.log(JSON.stringify(${JSON.stringify(run)}));
`, { mode: 0o700 });
  assert.throws(() => execFileSync(process.execPath, ['scripts/mobile-teaching.mjs'], {
    env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, TEST_DISPATCH_MARKER: dispatch,
      GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: repository, MOBILE_DEPLOYMENT_ID: '123', MOBILE_SOURCE: sha },
    stdio: ['ignore', 'pipe', 'pipe'],
  }), (error) => {
    assert.match(String(error.stderr), /Tutor Web.*exact release commit/iu);
    return true;
  });
  assert.throws(() => readFileSync(dispatch), { code: 'ENOENT' });
});
