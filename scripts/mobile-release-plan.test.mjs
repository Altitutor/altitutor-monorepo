import assert from 'node:assert/strict';
import { test } from 'node:test';
import { affectedMobileApps, verifyDeployment, verifyReleaseEnvironment } from './mobile-release-plan.mjs';
import { matchingTeachingRun } from './mobile-teaching.mjs';
import { assignTeachingPilot } from './teaching-release-build.mjs';

const sha = 'a'.repeat(40);
const repository = 'Altitutor/altitutor-monorepo';
const run = {
  id: 123, run_attempt: 1, event: 'push', status: 'completed', conclusion: 'success',
  path: '.github/workflows/supabase-deploy.yml', head_branch: 'main', head_sha: sha,
  repository: { full_name: repository }, head_repository: { full_name: repository },
};
const success = (name) => ({ name, status: 'completed', conclusion: 'success' });

test('mobile path selection includes shared calendar consumers and independently selects Teaching', () => {
  assert.deepEqual(affectedMobileApps(['packages/native-calendar/src/calendar.ts', 'apps/admin-web/src/page.tsx']), [
    'student-app', 'tutor-app',
  ]);
  assert.deepEqual(affectedMobileApps(['apps/teaching-ipad/Sources/App.swift']), ['teaching-ipad']);
  assert.deepEqual(affectedMobileApps(['apps/tutor-web/src/app/api/teaching/release/route.ts']), ['teaching-ipad']);
  assert.deepEqual(affectedMobileApps(['docs/agents/mobile-release.md']), []);
  assert.deepEqual(affectedMobileApps(null), ['student-app', 'tutor-app', 'ucat-app', 'teaching-ipad']);
});

test('production delivery requires the successful exact-SHA deployment and smoke check', () => {
  const jobs = [success('deploy'), success('Smoke production web apps')];
  assert.equal(verifyDeployment({ run, jobs, repository, branchHead: sha }).profile, 'production');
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
