const activeBuilds = new Set(['NEW', 'IN_QUEUE', 'IN_PROGRESS', 'PENDING_CANCEL']);

function compatible(build, release) {
  return build?.status === 'FINISHED' && build.runtimeVersion === release.runtime &&
    build.channel === release.profile && build.distribution === (release.profile === 'production' ? 'STORE' : 'INTERNAL');
}

function buildIdentity(build) {
  return { id: build.id, version: build.appVersion, number: build.appBuildVersion };
}

export async function deliverExpo(release, providers) {
  const { profile, source } = release;
  const outcome = (state, extra = {}) => ({ ...release, state, ...extra });
  const existingUpdate = await providers.update();
  if (existingUpdate) return outcome(existingUpdate.rolloutPercentage < 100 ? 'rolling-out' : 'published', { update: existingUpdate });

  const distributed = await providers.distributedBuild();
  if (compatible(distributed, release)) {
    await providers.verify();
    const update = await providers.publish(profile === 'production' ? 10 : 100);
    return outcome(profile === 'production' ? 'rolling-out' : 'published', { update });
  }

  let build = await providers.sourceBuild();
  if (activeBuilds.has(build?.status)) return outcome('build-pending', { build: buildIdentity(build) });
  if (!build) {
    await providers.verify();
    build = await providers.build();
  }
  if (!compatible(build, release) || build.gitCommitHash !== source) throw new Error('EAS build differs from the exact release source, channel, or runtime');
  const identity = buildIdentity(build);
  if (profile === 'preview') return outcome('preview-build', { build: identity });
  const testing = await providers.testing(build);
  if (testing) return outcome(testing.status, { build: identity, testing });
  await providers.verify();
  return outcome('uploaded', { build: identity, testing: await providers.upload(build.id) });
}

export function evaluateRollout({ sessions, fatals, startupP90, baselineP90 }) {
  if (Number.isFinite(fatals) && fatals > 0) return 'hold';
  if (!Number.isInteger(sessions) || sessions < 30 || fatals !== 0 ||
      !Number.isFinite(startupP90) || !Number.isFinite(baselineP90) || baselineP90 <= 0) return 'wait';
  return startupP90 > Math.max(baselineP90 * 1.25, baselineP90 + 500) ? 'hold' : 'promote';
}
