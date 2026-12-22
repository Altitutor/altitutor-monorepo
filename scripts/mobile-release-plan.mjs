import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gitChangedFiles } from './validation-plan.mjs';

export const mobileApps = ['student-app', 'tutor-app', 'ucat-app', 'teaching-ipad'];
export const expoApps = mobileApps.slice(0, 3);
export const platforms = ['ios', 'android'];
export const repositoryName = 'Altitutor/altitutor-monorepo';
const shaPattern = /^[a-f0-9]{40}$/u;
const deploymentPath = '.github/workflows/supabase-deploy.yml';
const mobilePath = '.github/workflows/mobile-release.yml';
const branches = { develop: 'preview', main: 'production' };
const teachingAPIPath = /^apps\/tutor-web\/src\/(?:app\/api|features)\/teaching\//u;

export function affectedMobileApps(files) {
  if (!files) return [...mobileApps];
  const affected = new Set();
  for (const file of files) {
    const directApp = mobileApps.find((app) => file.startsWith(`apps/${app}/`));
    if (directApp) affected.add(directApp);
    else if (teachingAPIPath.test(file) || /^scripts\/teaching-release/u.test(file)) affected.add('teaching-ipad');
    else if (file.startsWith('packages/native-calendar/')) {
      affected.add('student-app').add('tutor-app');
    } else if (/^(?:packages\/|pnpm-(?:lock\.yaml|workspace\.yaml)$|package\.json$|turbo\.json$|tsconfig\.json$|\.nvmrc$)/u.test(file)) {
      for (const app of expoApps) affected.add(app);
    } else if (/^(?:supabase\/|\.github\/workflows\/(?:mobile-release|supabase-deploy)\.yml$|scripts\/mobile-)/u.test(file)) {
      for (const app of mobileApps) affected.add(app);
    } else if (file === '.github/workflows/teaching-release.yml') affected.add('teaching-ipad');
  }
  return mobileApps.filter((app) => affected.has(app));
}

export function teachingNeedsDelivery(release, liveSource, cwd, changedFiles = gitChangedFiles) {
  if (release.profile !== 'production' || !shaPattern.test(liveSource ?? '')) return true;

  try {
    return changedFiles(liveSource, release.source, cwd).some((file) =>
      file.startsWith('apps/teaching-ipad/') || teachingAPIPath.test(file));
  } catch {
    console.log('Published Teaching source unavailable or divergent. Keeping Teaching delivery eligible.');
    return true;
  }
}

export function verifyDeployment({ run, jobs, repository, branchHead, requireTutorWeb = false }) {
  if (repository !== repositoryName || run?.path !== deploymentPath ||
      run.repository?.full_name !== repository || run.head_repository?.full_name !== repository ||
      !Object.hasOwn(branches, run.head_branch) || !['push', 'workflow_dispatch'].includes(run.event) ||
      !Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1 ||
      !shaPattern.test(run.head_sha ?? '')) throw new Error('Expected a trusted deployment from this repository');
  if (run.head_sha !== branchHead) throw new Error('Deployment source is no longer the current branch tip');
  const passed = (name) => jobs?.some((job) =>
    job.name === name && job.status === 'completed' && job.conclusion === 'success');
  if (run.status !== 'completed' || run.conclusion !== 'success' || !passed('deploy')) {
    throw new Error('The exact deployment must complete successfully');
  }
  const profile = branches[run.head_branch];
  if (profile === 'production' && !passed('Smoke production web apps')) {
    throw new Error('The exact production smoke job must complete successfully');
  }
  if (profile === 'production' && requireTutorWeb && !passed('Deploy tutor-web to Vercel production')) {
    throw new Error('Teaching requires Tutor Web on the exact release commit. Run the full production deployment for that commit before retrying Teaching.');
  }
  return { source: run.head_sha, branch: run.head_branch, profile, deployment: run.id, attempt: run.run_attempt };
}

export function githubJson(path) {
  return JSON.parse(execFileSync('gh', ['api', path], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000, maxBuffer: 8 * 1024 * 1024,
  }));
}

export function verifyReleaseEnvironment(name, needsReviewer = false, read = githubJson) {
  const prefix = `repos/${repositoryName}/environments/${name}`;
  const settings = read(prefix);
  const rules = read(`${prefix}/deployment-branch-policies?per_page=100`);
  const reviewers = settings.protection_rules?.find((rule) => rule.type === 'required_reviewers')?.reviewers;
  if (settings.deployment_branch_policy?.custom_branch_policies !== true ||
      rules.total_count !== 1 || rules.branch_policies?.[0]?.name !== 'main' || rules.branch_policies[0].type !== 'branch' ||
      (needsReviewer && (!reviewers?.length || settings.can_admins_bypass !== false))) {
    throw new Error(`Mobile release environment ${name} is missing the expected main branch or approval protection`);
  }
}

export function readDeployment(repository, runId, read = githubJson, { requireTutorWeb = false } = {}) {
  if (repository !== repositoryName || !/^[1-9][0-9]*$/u.test(String(runId))) throw new Error('Invalid release repository or deployment run');
  const prefix = `repos/${repository}`;
  const run = read(`${prefix}/actions/runs/${runId}`);
  if (run.id !== Number(runId) || !Object.hasOwn(branches, run.head_branch)) throw new Error('Unexpected deployment run identity');
  const listing = read(`${prefix}/actions/runs/${runId}/attempts/${run.run_attempt}/jobs?per_page=100`);
  if (!Array.isArray(listing.jobs) || listing.jobs.length !== listing.total_count) throw new Error('Incomplete deployment job evidence');
  const branchHead = read(`${prefix}/branches/${run.head_branch}`).commit?.sha;
  return verifyDeployment({ run, jobs: listing.jobs, repository, branchHead, requireTutorWeb });
}

export function mobileReceiptSource(jobs, profile) {
  const receipt = jobs.find((job) => job.conclusion === 'success' && (
    job.name === `Delivered ${profile} mobile release` ||
    (job.name === `Processed ${profile} mobile release` && job.steps?.some((step) =>
      step.conclusion === 'success' && step.name === 'Teaching TestFlight skipped for closed marketing version'))
  ));
  const source = receipt?.steps?.find((step) => step.conclusion === 'success' &&
    step.name.startsWith(`Mobile source ${profile} `))?.name.split(' ').at(-1);
  return shaPattern.test(source ?? '') ? source : null;
}

function lastDeliveredSource(release, workflowRunId) {
  const prefix = `repos/${repositoryName}`;
  const { workflow_runs: runs } = githubJson(`${prefix}/actions/workflows/mobile-release.yml/runs?event=workflow_run&per_page=40`);
  // workflow_run runs on main even when the deployed app source is on develop.
  // The name alone cannot identify the branch or certify a prior successful delivery.
  for (const run of runs) {
    if (run.id === workflowRunId || run.path !== mobilePath || run.conclusion !== 'success' ||
        run.repository?.full_name !== repositoryName || run.head_repository?.full_name !== repositoryName) continue;
    const { jobs, total_count: total } = githubJson(`${prefix}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
    if (jobs?.length !== total) return null;
    const source = mobileReceiptSource(jobs, release.profile);
    if (source) return source;
  }
  return null;
}

function main() {
  const env = process.env;
  if (env.GITHUB_REF !== 'refs/heads/main') throw new Error('Mobile release workflow must run from main');
  const mode = process.argv[2];
  let deploymentId = env.MOBILE_DEPLOYMENT_ID;
  if (!deploymentId && mode === 'identity' && env.GITHUB_EVENT_NAME === 'schedule' && env.GITHUB_REPOSITORY === repositoryName) {
    const prefix = `repos/${repositoryName}`;
    const sha = githubJson(`${prefix}/branches/main`).commit?.sha;
    if (!shaPattern.test(sha ?? '')) throw new Error('Main source could not be verified');
    const { workflow_runs: runs } = githubJson(`${prefix}/actions/workflows/supabase-deploy.yml/runs?branch=main&head_sha=${sha}&status=success&per_page=10`);
    deploymentId = runs?.find((run) => run.head_sha === sha)?.id;
    if (!deploymentId) {
      console.log('No successful deployment for the current source. No rollout resumed.');
      return;
    }
  }
  const release = readDeployment(env.GITHUB_REPOSITORY, deploymentId);
  if (mode === 'identity' && env.MOBILE_RELEASE_MODE === 'preview' && release.profile !== 'preview') {
    throw new Error('Production mobile delivery is not activated');
  }
  if (mode === 'verify') {
    if (release.source !== env.MOBILE_SOURCE || release.profile !== env.MOBILE_PROFILE) throw new Error('Release plan differs from deployed source');
    return;
  }
  if (mode === 'identity') {
    if (release.profile === 'preview') verifyReleaseEnvironment('mobile-preview');
    if (env.GITHUB_EVENT_NAME === 'schedule') verifyReleaseEnvironment('mobile-play-rollout');
    appendFileSync(env.GITHUB_OUTPUT, Object.entries(release).map(([key, value]) => `${key}=${value}\n`).join(''));
    return;
  }
  if (mode !== 'select') throw new Error('Unknown mobile release plan operation');
  let files = null;
  try {
    if (env.GITHUB_EVENT_NAME === 'workflow_run' && env.GITHUB_RUN_ATTEMPT === '1') {
      const baseline = lastDeliveredSource(release, Number(env.GITHUB_RUN_ID));
      if (baseline) files = gitChangedFiles(baseline, release.source, env.MOBILE_SOURCE_DIR);
    }
  } catch {
    console.log('Previous mobile delivery evidence unavailable. Selecting all mobile apps.');
  }
  const apps = affectedMobileApps(files);
  const matrix = apps.filter((app) => expoApps.includes(app)).flatMap((app) =>
    platforms.map((platform) => ({ app, platform, key: app.split('-')[0].toUpperCase() })));
  const teachingSelected = apps.includes('teaching-ipad');
  const teaching = teachingSelected && teachingNeedsDelivery(release, env.TEACHING_LIVE_SOURCE_SHA, env.MOBILE_SOURCE_DIR);
  if (teachingSelected && !teaching) {
    console.log('Teaching app and Tutor teaching API are unchanged since the verified published build.');
  }
  appendFileSync(env.GITHUB_OUTPUT, `expo=${JSON.stringify(matrix)}\nhas_expo=${matrix.length > 0}\nteaching=${teaching}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
