import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createEas, exactBuildDetails, expoProviders, releaseRuntime } from './mobile-expo-provider.mjs';
import { deliverExpo, evaluateRollout } from './mobile-expo-release.mjs';
import { openStore } from './mobile-store.mjs';
import { affectedMobileApps, expoApps, githubJson, platforms, readDeployment, repositoryName, verifyReleaseEnvironment } from './mobile-release-plan.mjs';
import { gitChangedFiles } from './validation-plan.mjs';

const buildIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const env = process.env;

function validTarget({ app, platform }) {
  if (!expoApps.includes(app) || !platforms.includes(platform)) throw new Error('Unknown mobile release target');
}

function currentDeployment() {
  if (env.GITHUB_REF !== 'refs/heads/main') throw new Error('Mobile workflow must use main');
  return readDeployment(env.GITHUB_REPOSITORY, env.MOBILE_DEPLOYMENT_ID);
}

async function checkBuild(target, deployed) {
  if (!buildIdPattern.test(env.MOBILE_BUILD_ID ?? '')) throw new Error('Exact EAS build ID is required');
  const item = await exactBuildDetails(env.MOBILE_BUILD_ID, env.EXPO_TOKEN);
  if (item?.id !== env.MOBILE_BUILD_ID || item.app?.slug !== target.app ||
      item.app?.ownerAccount?.name !== 'altitutor' ||
      item.platform?.toLowerCase() !== target.platform || item.gitCommitHash !== deployed.source ||
      item.status !== 'FINISHED' || item.buildProfile !== 'production' ||
      item.distribution !== 'STORE' || item.updateChannel?.name !== 'production' ||
      typeof item.appVersion !== 'string' || !/^[0-9]+(?:\.[0-9]+){0,2}$/u.test(String(item.appBuildVersion))) {
    throw new Error('EAS build must match the exact reviewed application, platform and production source');
  }
  return { id: item.id, version: item.appVersion, number: item.appBuildVersion, source: deployed.source };
}

function record(result, file = env.MOBILE_RECEIPT) {
  writeFileSync(file, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
  const { app, platform, profile, state, source, build, update } = result;
  const line = `${app} ${platform} ${profile}: ${state} at ${source}${build ? ` | EAS build ${build.id}` : ''}${update ? ` | EAS update ${update.group}` : ''}`;
  console.log(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

async function finishCanary(result, providers) {
  if (result.state !== 'rolling-out') return result;
  for (let check = 0; check < 10; check += 1) {
    const decision = evaluateRollout(await providers.health(result.update));
    if (decision === 'hold') throw new Error('Canary health breached the release threshold. Expansion held; review the exact Expo update.');
    if (decision === 'promote') return { ...result, state: 'published', update: await providers.promoteUpdate(result.update) };
    if (check < 9) await delay(5 * 60_000);
  }
  throw new Error('Canary needs additional healthy startup evidence. Rerun delivery for the same deployment to resume this rollout.');
}

function isCurrentAppSource(candidate, release) {
  if (candidate === release.source) return true;
  try {
    return !affectedMobileApps(gitChangedFiles(candidate, release.source, resolve(env.MOBILE_SOURCE_DIR))).includes(release.app);
  } catch {
    return false;
  }
}

function approvedPlayPromotion(source, app, buildId) {
  const prefix = `repos/${repositoryName}/actions`;
  const { workflow_runs: runs } = githubJson(`${prefix}/workflows/mobile-release.yml/runs?event=workflow_dispatch&head_sha=${source}&per_page=40`);
  for (const run of runs ?? []) {
    if (run.event !== 'workflow_dispatch' || run.path !== '.github/workflows/mobile-release.yml' ||
        run.head_branch !== 'main' || run.head_sha !== source || run.conclusion !== 'success' ||
        run.head_repository?.full_name !== repositoryName || run.repository?.full_name !== repositoryName ||
        !Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt)) continue;
    const { jobs, total_count: count } = githubJson(`${prefix}/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
    if (jobs?.length !== count) throw new Error('Approved Play promotion history is incomplete');
    const exact = jobs.find((job) => job.name === `Promote ${app} android EAS build ${buildId}` &&
      job.conclusion === 'success' && Number.isFinite(Date.parse(job.completed_at)));
    if (exact) return exact.completed_at;
  }
  return null;
}

function playObservation(app, buildId, approvedAt) {
  const prefix = `repos/${repositoryName}/actions`;
  const name = `play-published-${app}-${buildId}`;
  const { workflow_runs: runs } = githubJson(`${prefix}/workflows/mobile-release.yml/runs?event=schedule&branch=main&per_page=40`);
  let observedAt = null;
  for (const run of runs ?? []) {
    if (run.status !== 'completed' || run.path !== '.github/workflows/mobile-release.yml' ||
        run.event !== 'schedule' || run.head_branch !== 'main' ||
        run.head_repository?.full_name !== repositoryName || run.repository?.full_name !== repositoryName ||
        !Number.isSafeInteger(run.id) || Date.parse(run.updated_at) < Date.parse(approvedAt)) continue;
    const { artifacts, total_count: count } = githubJson(`${prefix}/runs/${run.id}/artifacts?per_page=100`);
    if (artifacts?.length !== count) throw new Error('Play observation history is incomplete');
    for (const artifact of artifacts) {
      if (artifact.expired || !artifact.digest || !artifact.name.startsWith(`${name}-`) ||
          artifact.workflow_run?.id !== run.id || artifact.workflow_run?.head_sha !== run.head_sha) continue;
      const epoch = Number(artifact.name.slice(name.length + 1));
      if (Number.isSafeInteger(epoch) && epoch >= Date.parse(approvedAt) && epoch <= Date.now()) {
        observedAt = observedAt === null ? epoch : Math.min(observedAt, epoch);
      }
    }
  }
  if (observedAt !== null) return new Date(observedAt).toISOString();
  appendFileSync(env.GITHUB_OUTPUT, `play_observation=${name}-${Date.now()}\n`);
  return null;
}

async function resumeCanaries(release, eas, verify) {
  const providerFor = (source) => expoProviders({ ...release, source }, { eas, verify });
  const current = providerFor(release.source);
  const update = await current.activeCanary();
  if (update && isCurrentAppSource(update.source, release)) {
    const provider = providerFor(update.source);
    const result = { ...release, source: update.source, verifiedAgainst: release.source, state: 'rolling-out', update };
    record(result);
    const decision = evaluateRollout(await provider.health(update));
    if (decision === 'hold') throw new Error('Canary health breached the release threshold. Expansion held.');
    if (decision === 'promote') record({ ...result, state: 'published', update: await provider.promoteUpdate(update) });
  } else if (update) {
    console.log('A previous Expo rollout predates changes to this app. Reconcile it before releasing the newer source.');
  }
  if (release.platform !== 'android') return;
  const store = await openStore(release.app, release.platform);
  const canary = await store.canary();
  if (!canary || !isCurrentAppSource(canary.source, release)) return;
  const provider = providerFor(canary.source);
  const build = await provider.sourceBuild();
  if (!build || build.status !== 'FINISHED' || build.appBuildVersion !== canary.number) return;
  const approvedAt = approvedPlayPromotion(canary.source, release.app, build.id);
  if (!approvedAt) throw new Error('The exact Play build has no recorded protected promotion. Expansion held.');
  const publishedAt = playObservation(release.app, build.id, approvedAt);
  if (!publishedAt) {
    record({ ...release, source: canary.source, state: 'play-publication-observed', build: { id: build.id, number: canary.number } },
      env.MOBILE_RECEIPT.replace(/\.json$/u, '-play.json'));
    return;
  }
  const decision = evaluateRollout(await provider.health({ createdAt: publishedAt, buildNumber: canary.number, version: build.appVersion }));
  const result = { ...release, source: canary.source, verifiedAgainst: release.source, build: { id: build.id, number: canary.number, version: build.appVersion } };
  if (decision === 'hold') throw new Error('Play canary health breached the release threshold. Expansion held.');
  record({ ...result, state: decision === 'promote' ? await store.complete(canary, verify) : 'production-inProgress' },
    env.MOBILE_RECEIPT.replace(/\.json$/u, '-play.json'));
}

async function main() {
  const mode = process.argv[2];
  const deployed = currentDeployment();
  const target = { app: env.MOBILE_APP, platform: env.MOBILE_PLATFORM };
  validTarget(target);
  const cwd = resolve(env.MOBILE_SOURCE_DIR, 'apps', target.app);
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd }).trim();
  if (revision !== deployed.source || env.MOBILE_SOURCE !== deployed.source) throw new Error('Mobile checkout is not the deployed source');

  const verify = async () => {
    const current = currentDeployment();
    if (current.source !== deployed.source || current.attempt !== deployed.attempt) throw new Error('Deployment changed before release action');
  };
  const eas = createEas(cwd);
  if (mode === 'check-promotion' || mode === 'promote') {
    if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || deployed.profile !== 'production') throw new Error('Production promotion requires a manual request from main');
    verifyReleaseEnvironment('mobile-store-promotion', true);
    const build = await checkBuild(target, deployed);
    if (mode === 'check-promotion') {
      appendFileSync(env.GITHUB_STEP_SUMMARY, `Promote exact EAS build ${build.id} (${build.version} / ${build.number}) for ${target.app} ${target.platform} from ${deployed.source}\n`);
      return;
    }
    const store = await openStore(target.app, target.platform);
    record({ ...deployed, ...target, build, state: await store.promote(build, verify) });
    return;
  }
  if (!['deliver', 'resume-rollout'].includes(mode)) throw new Error('Unknown mobile delivery operation');
  const release = { ...deployed, ...target, runtime: await releaseRuntime(eas, deployed.profile, target.platform) };
  if (mode === 'resume-rollout') {
    if (env.GITHUB_EVENT_NAME !== 'schedule' || release.profile !== 'production') throw new Error('Scheduled recovery only advances production rollouts');
    await resumeCanaries(release, eas, verify);
    return;
  }
  const store = release.profile === 'production' ? await openStore(target.app, target.platform) : null;
  const providers = expoProviders(release, { eas, store, verify });
  let result = await deliverExpo(release, providers);
  record(result);
  if (result.state === 'rolling-out') {
    result = await finishCanary(result, providers);
    record(result);
  }
  if (['uploaded', 'processing', 'processed', 'upload-pending'].includes(result.state)) {
    // TestFlight processing and assignment can finish asynchronously. The provider
    // lookup binds each retry to the same native version and EAS build.
    for (let check = 0; check < 10; check += 1) {
      const observed = await providers.testing({ id: result.build.id, appVersion: result.build.version, appBuildVersion: result.build.number });
      if (observed?.status === 'testing-ready') {
        record({ ...result, state: observed.status, testing: observed });
        return;
      }
      if (observed) record({ ...result, state: observed.status, testing: observed });
      if (check < 9) await delay(2 * 60_000);
    }
    throw new Error('The exact native binary has not reached internal testers; rerun delivery to reconcile its status');
  }
  if (result.state === 'build-pending') throw new Error('The exact EAS build is still running; rerun delivery to reconcile its status');
}

try { await main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
