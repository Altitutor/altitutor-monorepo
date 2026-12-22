import { execFile } from 'node:child_process';
import { promisify, stripVTControlCharacters } from 'node:util';

const execute = promisify(execFile);
const tokenEndpoint = 'https://api.expo.dev/graphql';
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const usableBuild = (item) => !['ERRORED', 'CANCELED'].includes(item.status);

const environmentBanners = [
  /^Environment variables with visibility "Plain text" and "Sensitive" loaded from the "[^"]+" environment on EAS: .+\.$/u,
  /^No environment variables with visibility "Plain text" and "Sensitive" found for the "[^"]+" environment on EAS\.$/u,
];

function withoutFingerprintEnvironmentBanner(stdout) {
  const text = stdout.trimStart();
  const endOfFirstLine = text.indexOf('\n');
  if (endOfFirstLine === -1) return text;
  const firstLine = stripVTControlCharacters(text.slice(0, endOfFirstLine)).trim();
  return environmentBanners.some((pattern) => pattern.test(firstLine)) ? text.slice(endOfFirstLine + 1) : text;
}

export function createEas(cwd, run = execute) {
  return async (command, args, { json = true, timeout = 35_000 } = {}) => {
    try {
      const { stdout } = await run('eas', [command, ...args, ...(json ? ['--json'] : [])], {
        cwd, timeout, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8',
      });
      if (!json) return null;
      // EAS 24.9 logs the environment banner before enabling JSON output.
      const output = command === 'fingerprint:generate' && args.includes('--environment')
        ? withoutFingerprintEnvironmentBanner(stdout)
        : stdout;
      return JSON.parse(output);
    } catch {
      throw new Error(`EAS ${command} did not return confirmed evidence; inspect the provider before retrying`);
    }
  };
}

function buildShape(item) {
  if (!uuidPattern.test(item?.id ?? '')) throw new Error('EAS build identity is unavailable');
  return {
    ...item, channel: item.updateChannel?.name ?? null, runtimeVersion: item.runtime?.version ?? null,
  };
}

export async function exactBuildDetails(id, token) {
  if (!token) throw new Error('Expo release token missing');
  const query = 'query MobileReleaseBuild($id: ID!) { builds { byId(buildId: $id) { id status platform gitCommitHash buildProfile distribution appVersion appBuildVersion app { slug ownerAccount { name } } updateChannel { name } submissions { id status androidConfig { track } } } } }';
  const response = await fetch(tokenEndpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { id } }),
  });
  if (!response.ok) throw new Error('Cannot verify prior EAS submissions');
  const result = await response.json();
  const build = result.data?.builds?.byId;
  if (result.errors?.length || build?.id !== id || !Array.isArray(build.submissions)) throw new Error('Incomplete exact-build submission history');
  return build;
}

async function exactBuildSubmissions(id, token) { return (await exactBuildDetails(id, token)).submissions; }

export async function releaseRuntime(eas, profile, platform) {
  const result = await eas('fingerprint:generate', ['--build-profile', profile, '--platform', platform, '--non-interactive']);
  if (!/^[a-f0-9]{40,64}$/u.test(result.hash ?? '')) throw new Error('Expo native runtime fingerprint missing');
  return result.hash;
}

function updateGroupMessage(displayMessage) {
  if (typeof displayMessage !== 'string') return '';
  // EAS formats list entries for display. The group detail still has the raw message.
  return displayMessage.match(/^"([^"]+)" \([^\r\n]+\)$/u)?.[1]
    ?? displayMessage.replace(/^\[[^\r\n]+\] /u, '');
}

export function expoProviders(release, { eas, store, verify, env = process.env, submissions = exactBuildSubmissions }) {
  const { source, profile, platform, runtime } = release;
  const noninteractive = ['--non-interactive'];
  const platformArgs = ['--platform', platform, ...noninteractive];
  const buildScope = [...platformArgs, '--build-profile', profile];
  const message = `mobile-cd:${source}:${profile}:${platform}`;

  async function buildList(args) {
    const items = await eas('build:list', [...buildScope, ...args, '--limit', '20']);
    if (!Array.isArray(items)) throw new Error('EAS build list has an unexpected format');
    return items.map(buildShape);
  }

  async function channelBranch() {
    let channel;
    for (let offset = 0; offset < 200; offset += 25) {
      const { currentPage } = await eas('channel:list', ['--limit', '25', '--offset', String(offset), ...noninteractive]);
      if (!Array.isArray(currentPage)) throw new Error('Unrecognized EAS channel inventory');
      channel = currentPage.find((item) => item.name === profile);
      if (channel || currentPage.length < 25) break;
      if (offset === 175) throw new Error('Incomplete EAS channel inventory');
    }
    if (!channel) return null;
    const { data: mappings } = JSON.parse(channel.branchMapping);
    if (!Array.isArray(mappings) || mappings.length !== 1 || mappings[0].branchMappingLogic !== 'true') {
      throw new Error('Expected a single branch mapped to the EAS delivery channel');
    }
    const view = await eas('channel:view', [profile, ...noninteractive]);
    const branch = view.currentPage?.updateBranches?.find((item) => item.id === mappings[0].branchId);
    if (branch?.name !== profile || view.currentPage?.isPaused === true) throw new Error('EAS channel is paused or mapped to a different branch');
    return branch.name;
  }

  async function readUpdate(active = false) {
    const branch = await channelBranch();
    if (!branch) return null;
    const known = await eas('update:list', ['--branch', branch, ...platformArgs, '--runtime-version', runtime, '--limit', '20']);
    if (!Array.isArray(known.currentPage)) throw new Error('EAS update list has an unexpected format');
    const owned = new RegExp(`^mobile-cd:([a-f0-9]{40}):${profile}:${platform}$`, 'u');
    const group = known.currentPage.find((item) => {
      const listed = updateGroupMessage(item.message);
      return active ? item.rolloutPercentage === 10 && owned.test(listed) : listed === message;
    });
    if (!group) return null;
    const updates = await eas('update:view', [group.group]);
    if (!Array.isArray(updates)) throw new Error('EAS update group evidence is incomplete');
    const updateSource = active ? updateGroupMessage(group.message).match(owned)?.[1] : source;
    const messageForSource = `mobile-cd:${updateSource}:${profile}:${platform}`;
    const item = updates.find((entry) => entry.platform?.toLowerCase() === platform && entry.message === messageForSource &&
      entry.branch === profile && entry.runtimeVersion === runtime && entry.gitCommitHash === updateSource);
    if (!item || !uuidPattern.test(item.id) || !uuidPattern.test(item.group)) throw new Error('EAS update does not match the pinned release');
    return { id: item.id, group: item.group, source: updateSource, createdAt: item.createdAt, rolloutPercentage: group.rolloutPercentage ?? 100 };
  }
  const update = () => readUpdate();

  async function lookup(buildId) {
    return buildShape(await eas('build:view', [buildId]));
  }

  return {
    verify,
    lookup,
    update,
    activeCanary: () => readUpdate(true),
    async distributedBuild() {
      if (!await channelBranch()) return null;
      const builds = await buildList(['--status', 'finished', '--channel', profile, '--runtime-version', runtime,
        '--fingerprint-hash', runtime, '--distribution', profile === 'preview' ? 'internal' : 'store']);
      if (profile === 'preview') {
        return builds.find((build) => build.artifacts?.buildUrl && (platform === 'android' || build.isForIosSimulator === false) &&
          (!build.expirationDate || Date.parse(build.expirationDate) > Date.now())) ?? null;
      }
      const live = await store.distributed();
      return builds.find((build) => live.some((binary) => binary.number === build.appBuildVersion &&
        (!binary.version || binary.version === build.appVersion))) ?? null;
    },
    async sourceBuild() {
      const builds = (await buildList(['--git-commit-hash', source, '--runtime-version', runtime, '--channel', profile])).filter(usableBuild);
      if (builds.length > 1) throw new Error('More than one EAS build matches the release source; reconcile before continuing');
      return builds[0] ?? null;
    },
    async build() {
      const results = await eas('build', ['--profile', profile, ...platformArgs, '--wait', '--message', message], { timeout: 6_900_000 });
      if (!Array.isArray(results) || results.length !== 1) throw new Error('EAS returned an ambiguous build result');
      return lookup(results[0].id);
    },
    async testing(build) {
      const inStore = await store.testing({ version: build.appVersion, number: build.appBuildVersion });
      if (inStore) return inStore;
      const prior = await submissions(build.id, env.EXPO_TOKEN);
      const relevant = prior.filter((entry) => platform === 'ios' || ['internal', 'qa'].includes(entry.androidConfig?.track));
      if (relevant.some((entry) => entry.status === 'FINISHED')) return { status: 'processing' };
      if (relevant.some((entry) => ['AWAITING_BUILD', 'IN_QUEUE', 'IN_PROGRESS'].includes(entry.status))) return { status: 'upload-pending' };
      if (relevant.length) throw new Error('An exact EAS submission failed; reconcile or retry it before submitting again');
      return null;
    },
    async upload(id) {
      const group = env.MOBILE_TESTFLIGHT_GROUP?.trim();
      if (platform === 'ios' && !group) throw new Error('Configure the approved internal TestFlight group before uploading');
      await eas('submit', ['--profile', 'release-testing', ...platformArgs, '--id', id, '--wait',
        ...(platform === 'ios' ? ['--groups', group, '--no-auto-testflight-setup'] : [])], { json: false, timeout: 1_800_000 });
      return { status: 'uploaded' };
    },
    async publish(percentage) {
      if (await channelBranch() !== profile) throw new Error('The delivery channel no longer maps to the expected branch');
      const updateFingerprint = await eas('fingerprint:generate', ['--environment', profile, ...platformArgs]);
      if (updateFingerprint?.hash !== runtime) throw new Error('Expo update and native build environments produce different runtimes');
      await verify();
      await eas('update', ['--branch', profile, '--environment', profile, ...platformArgs, '--message', message,
        '--rollout-percentage', String(percentage)], { timeout: 1_200_000 });
      const item = await update();
      if (!item) throw new Error('EAS update was not visible on the target channel after publish');
      return item;
    },
    async health(item) {
      const buildCanary = typeof item.buildNumber === 'string';
      if ((!buildCanary && !uuidPattern.test(item.id)) || !Number.isFinite(Date.parse(item.createdAt))) throw new Error('Invalid canary identity');
      const now = Date.now();
      const start = Date.parse(item.createdAt);
      if (now - start < 30 * 60_000) return {};
      const flags = ['--platform', platform, '--environment', 'production', ...noninteractive];
      const identity = buildCanary ? ['--app-version', item.version, '--build-number', item.buildNumber] : ['--update-id', item.id];
      const scope = ['--start', item.createdAt, ...identity];
      const matches = (event) => buildCanary
        ? event.appVersion === item.version && String(event.appBuildNumber) === item.buildNumber
        : event.appUpdateId === item.id;
      const [sample, errors, baseline] = await Promise.all([
        eas('observe:metrics', ['cold_launch', ...flags, ...scope, '--sort', 'newest', '--limit', '100']),
        eas('observe:errors', [...flags, ...scope, '--severity', 'fatal']),
        eas('observe:metrics', ['cold_launch', ...flags, '--start', new Date(start - 72 * 3600_000).toISOString(),
          '--end', item.createdAt, '--sort', 'newest', '--limit', '100']),
      ]);
      const sessions = new Map((sample.events ?? []).filter((event) => matches(event) &&
        typeof event.sessionId === 'string' && Number.isFinite(event.value)).map((event) => [event.sessionId, event.value]));
      const nativeBuilds = new Set((sample.events ?? []).filter(matches)
        .map((event) => `${event.appVersion}:${event.appBuildNumber}`));
      const prior = new Map((baseline.events ?? []).filter((event) => typeof event.sessionId === 'string' &&
        (buildCanary ? !matches(event) : nativeBuilds.has(`${event.appVersion}:${event.appBuildNumber}`)) && Number.isFinite(event.value))
        .map((event) => [event.sessionId, event.value]));
      const p90 = (values) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.9) - 1] * 1000;
      return {
        sessions: sessions.size,
        fatals: Array.isArray(errors.errors) && errors.isTruncated === false && errors.errors.every((event) => Number.isInteger(event.eventCount))
          ? errors.errors.reduce((count, event) => count + event.eventCount, 0) : null,
        startupP90: p90([...sessions.values()]),
        baselineP90: prior.size >= 30 ? p90([...prior.values()]) : null,
      };
    },
    async promoteUpdate(item) {
      const current = await update();
      if (current?.id !== item.id || current.group !== item.group) {
        throw new Error('Expo rollout changed during health verification');
      }
      if (current.rolloutPercentage === 100) return current;
      if (current.rolloutPercentage !== 10) throw new Error('Expo rollout was adjusted independently; promotion held');
      await verify();
      try {
        await eas('update:edit', [item.group, '--rollout-percentage', '100', ...noninteractive]);
      } catch (error) {
        const observed = await update();
        if (observed?.id === item.id && observed.group === item.group && observed.rolloutPercentage === 100) return observed;
        throw error;
      }
      const after = await update();
      if (after?.id !== item.id || after.rolloutPercentage !== 100) throw new Error('Expo rollout promotion was not verified');
      return after;
    },
  };
}
