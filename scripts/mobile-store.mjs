import { createPrivateKey, sign } from 'node:crypto';

export const storeApps = {
  'student-app': { apple: '1638039014', ios: 'com.altitutor.altitutorstudent', android: 'com.altitutor.student' },
  'tutor-app': { apple: '6834382269', ios: 'com.altitutor.tutor', android: 'com.altitutor.tutor' },
  'ucat-app': { apple: '6817081340', ios: 'com.altitutor.ucat', android: 'com.altitutor.ucat' },
};

const appleOrigin = 'https://api.appstoreconnect.apple.com';
const playOrigin = 'https://androidpublisher.googleapis.com';
const successStates = new Set(['READY_FOR_DISTRIBUTION', 'READY_FOR_SALE']);
const blockedReviewStates = new Set(['WAITING_FOR_REVIEW', 'IN_REVIEW', 'ACCEPTED', 'COMPLETE']);
const versionState = (version) => version.attributes?.appVersionState ?? version.attributes?.appStoreState;
const playPublished = 'RELEASE_LIFECYCLE_STATE_PUBLISHED';

function jwt(algorithm, headers, claims, pem) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${encode({ alg: algorithm, typ: 'JWT', ...headers })}.${encode(claims)}`;
  const key = createPrivateKey(pem);
  const signer = algorithm === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key;
  return `${body}.${sign('sha256', Buffer.from(body), signer).toString('base64url')}`;
}

async function request(fetcher, url, { token, method = 'GET', body, form } = {}) {
  const response = await fetcher(url, {
    method, redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}),
    },
    body: body ? (form ? new URLSearchParams(body) : JSON.stringify(body)) : undefined,
  });
  if (!response.ok) {
    const error = new Error(`Store ${method} returned HTTP ${response.status}; verify exact store state before retrying`);
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

function appleClient(env, fetcher) {
  if (!/^[A-Z0-9]{10}$/u.test(env.MOBILE_ASC_KEY_ID ?? '') ||
      !/^[0-9a-f-]{36}$/iu.test(env.MOBILE_ASC_ISSUER_ID ?? '') || !env.MOBILE_ASC_PRIVATE_KEY) {
    throw new Error('App Store Connect release credentials are missing');
  }
  return (path, options) => {
    const url = new URL(path, appleOrigin);
    if (url.origin !== appleOrigin) throw new Error('Invalid App Store Connect origin');
    const now = Math.floor(Date.now() / 1000);
    const token = jwt('ES256', { kid: env.MOBILE_ASC_KEY_ID },
      { iss: env.MOBILE_ASC_ISSUER_ID, iat: now, exp: now + 540, aud: 'appstoreconnect-v1' }, env.MOBILE_ASC_PRIVATE_KEY);
    return request(fetcher, url, { ...options, token });
  };
}

async function playClient(env, fetcher) {
  if (!env.MOBILE_PLAY_SERVICE_ACCOUNT) throw new Error('Google Play release credentials are missing');
  let account;
  try { account = JSON.parse(env.MOBILE_PLAY_SERVICE_ACCOUNT); }
  catch { throw new Error('Google Play service account JSON is invalid'); }
  if (!account?.client_email || !account.private_key) throw new Error('Google Play service account identity is incomplete');
  const audience = 'https://oauth2.googleapis.com/token';
  let credentials;
  return async (path, options) => {
    const now = Math.floor(Date.now() / 1000);
    if (!credentials || credentials.expiresAt <= now + 60) {
      const assertion = jwt('RS256', {}, {
        iss: account.client_email, aud: audience, scope: 'https://www.googleapis.com/auth/androidpublisher', iat: now, exp: now + 900,
      }, account.private_key);
      const { access_token: token, expires_in: lifetime } = await request(fetcher, audience, {
        method: 'POST', form: true, body: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion },
      });
      if (!token || !Number.isInteger(lifetime) || lifetime <= 0) throw new Error('Google Play token evidence is incomplete');
      credentials = { token, expiresAt: now + lifetime };
    }
    return request(fetcher, new URL(path, playOrigin), { ...options, token: credentials.token });
  };
}

function resource(type, id) { return { type, id }; }
function relationship(type, id) { return { data: resource(type, id) }; }
function query(path, filters) { return `${path}?${new URLSearchParams(filters)}`; }
function requiredList(result) {
  if (!Array.isArray(result?.data) || result.links?.next) throw new Error('Incomplete App Store Connect evidence');
  return result.data;
}

export function appleStore(call, app, testflightGroup) {
  const appPath = `/v1/apps/${app.apple}`;
  async function verifyApp() {
    const result = await call(appPath);
    if (result.data?.attributes?.bundleId !== app.ios) throw new Error('App Store Connect bundle differs from the release target');
  }
  async function versionList(extra = {}) {
    const result = await call(query(`${appPath}/appStoreVersions`, {
      'filter[platform]': 'IOS', include: 'build,appStoreVersionPhasedRelease', limit: 200, ...extra,
    }));
    return { versions: requiredList(result), builds: result.included ?? [] };
  }
  async function testingBuild(build) {
    const result = await call(query('/v1/builds', { 'filter[app]': app.apple, 'filter[version]': build.number, include: 'preReleaseVersion', limit: 200 }));
    const matches = requiredList(result).filter((item) => result.included?.some((version) =>
      version.id === item.relationships?.preReleaseVersion?.data?.id && version.attributes?.version === build.version &&
      version.attributes?.platform === 'IOS'));
    if (matches.length > 1) throw new Error('App Store Connect returned ambiguous build identity');
    return matches[0];
  }
  async function isAssigned(buildID) {
    if (!testflightGroup) throw new Error('Configure the approved internal TestFlight group');
    // Developer keys can read beta groups included with a build.
    const result = await call(query(`/v1/builds/${buildID}`, {
      include: 'betaGroups', 'limit[betaGroups]': 50, 'fields[betaGroups]': 'name,isInternalGroup',
    }));
    const relationship = result?.data?.relationships?.betaGroups;
    const links = relationship?.data;
    if (result?.data?.id !== buildID || !Array.isArray(links) || relationship.links?.next ||
        relationship.meta?.paging?.total > links.length || (links.length && !Array.isArray(result.included))) {
      throw new Error('Incomplete App Store Connect beta group evidence');
    }
    const groupIDs = new Set(links.filter((link) => link.type === 'betaGroups').map((link) => link.id));
    return (result.included ?? []).some((group) => group.type === 'betaGroups' && groupIDs.has(group.id) &&
      group.attributes?.isInternalGroup === true && (group.id === testflightGroup || group.attributes?.name === testflightGroup));
  }
  return {
    async distributed() {
      await verifyApp();
      const { versions, builds } = await versionList({ 'filter[appVersionState]': 'READY_FOR_DISTRIBUTION' });
      return versions.filter((version) => successStates.has(versionState(version))).flatMap((version) => {
        const build = builds.find((item) => item.id === version.relationships?.build?.data?.id);
        return build ? [{ number: build.attributes.version, version: version.attributes.versionString }] : [];
      });
    },
    async testing(build) {
      await verifyApp();
      const item = await testingBuild(build);
      if (!item) return null;
      const state = item.attributes?.processingState;
      if (item.attributes?.expired || !['PROCESSING', 'VALID'].includes(state)) throw new Error('App Store Connect build needs operator attention');
      if (state === 'PROCESSING') return { status: 'processing' };
      return { status: await isAssigned(item.id) ? 'testing-ready' : 'processed' };
    },
    async promote(build, verify) {
      await verifyApp();
      const item = await testingBuild(build);
      if (item?.attributes?.processingState !== 'VALID' || item.attributes.expired) throw new Error('Exact TestFlight build is not valid');
      const { versions } = await versionList({ 'filter[versionString]': build.version });
      if (versions.length !== 1) throw new Error('Prepare App Store metadata for the exact version before promotion');
      const version = versions[0];
      const selectedBuild = version.relationships?.build?.data?.id;
      if (successStates.has(versionState(version)) && selectedBuild === item.id) return 'released';
      if (selectedBuild && selectedBuild !== item.id) throw new Error('App Store version already selects a different build');
      if (!await isAssigned(item.id)) throw new Error('The exact build is not assigned to the configured TestFlight group');
      const submissions = requiredList(await call(query(`${appPath}/reviewSubmissions`, {
        'filter[platform]': 'IOS', include: 'items,appStoreVersionForReview', limit: 200,
      })));
      const inReview = submissions.find((entry) => entry.relationships?.appStoreVersionForReview?.data?.id === version.id);
      if (inReview && blockedReviewStates.has(inReview.attributes?.state) && selectedBuild === item.id) return 'in-review';
      if (!['PREPARE_FOR_SUBMISSION', 'READY_FOR_REVIEW'].includes(versionState(version))) {
        throw new Error('App Store version needs operator attention');
      }
      const draft = inReview ?? submissions.find((entry) => entry.attributes?.state === 'READY_FOR_REVIEW');
      const items = draft ? requiredList(await call(`/v1/reviewSubmissions/${draft.id}/items?include=appStoreVersion&limit=200`)) : [];
      if (items.some((entry) => entry.relationships?.appStoreVersion?.data?.id !== version.id)) {
        throw new Error('App Store review includes unrelated items and needs operator attention');
      }
      const { versions: live } = await versionList({ 'filter[appVersionState]': 'READY_FOR_DISTRIBUTION' });
      const isUpdate = live.some((entry) => entry.id !== version.id && successStates.has(versionState(entry)));
      await verify();
      if (!selectedBuild) await call(`/v1/appStoreVersions/${version.id}/relationships/build`, { method: 'PATCH', body: relationship('builds', item.id) });
      const phased = version.relationships?.appStoreVersionPhasedRelease?.data;
      if (!phased && isUpdate) {
        await call('/v1/appStoreVersionPhasedReleases', { method: 'POST', body: { data: {
          type: 'appStoreVersionPhasedReleases', attributes: { phasedReleaseState: 'INACTIVE' },
          relationships: { appStoreVersion: relationship('appStoreVersions', version.id) },
        } } });
      }
      await call(`/v1/appStoreVersions/${version.id}`, { method: 'PATCH', body: { data: {
        ...resource('appStoreVersions', version.id), attributes: { releaseType: 'AFTER_APPROVAL' },
      } } });
      const submission = draft ?? (await call('/v1/reviewSubmissions', { method: 'POST', body: { data: {
        type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: relationship('apps', app.apple) },
      } } })).data;
      if (!items.length) await call('/v1/reviewSubmissionItems', {
        method: 'POST', body: { data: {
          type: 'reviewSubmissionItems', relationships: {
            reviewSubmission: relationship('reviewSubmissions', submission.id),
            appStoreVersion: relationship('appStoreVersions', version.id),
          },
        } },
      });
      await verify();
      await call(`/v1/reviewSubmissions/${submission.id}`, { method: 'PATCH', body: { data: {
        ...resource('reviewSubmissions', submission.id), attributes: { submitted: true },
      } } });
      return 'submitted-for-review';
    },
  };
}

export function googleStore(call, app) {
  const appPath = `/androidpublisher/v3/applications/${encodeURIComponent(app.android)}`;
  const prefix = `${appPath}/edits`;
  async function publishedTrack(track, optional = false) {
    try {
      const result = await call(`${appPath}/tracks/${track}/releases`);
      if (result === null) {
        if (optional) return [];
        throw new Error('Incomplete Play release lifecycle evidence');
      }
      const releases = result.releases ?? [];
      if (!Array.isArray(releases)) throw new Error('Incomplete Play release lifecycle evidence');
      return releases;
    } catch (error) {
      if (optional && error.status === 404) return [];
      throw error;
    }
  }
  const includes = (release, number) => release.activeArtifacts?.some((item) => String(item.versionCode) === number);
  async function testing(build) {
    const [qa, internal, production] = await Promise.all([
      publishedTrack('qa', true), publishedTrack('internal', true), publishedTrack('production'),
    ]);
    const matches = [...qa, ...internal, ...production].filter((release) => includes(release, build.number));
    if (matches.some((release) => release.releaseLifecycleState === playPublished)) return { status: 'testing-ready' };
    if (matches.length) return { status: 'processing' };
    return null;
  }
  async function edit(callback) {
    const { id } = await call(prefix, { method: 'POST', body: {} });
    if (!id) throw new Error('Google Play edit identifier is missing');
    const path = `${prefix}/${encodeURIComponent(id)}`;
    let committed = false;
    try {
      const result = await call(`${path}/tracks`);
      if (!Array.isArray(result.tracks)) throw new Error('Incomplete Google Play track evidence');
      return await callback(result.tracks, path, async () => {
        await call(`${path}:commit`, { method: 'POST' });
        committed = true;
      });
    } finally {
      if (!committed) await call(path, { method: 'DELETE' });
    }
  }
  return {
    distributed: async () => (await publishedTrack('production')).filter((release) => release.releaseLifecycleState === playPublished)
      .flatMap((release) => (release.activeArtifacts ?? []).map((item) => ({ number: String(item.versionCode) }))),
    testing,
    canary: async () => {
      const published = (await publishedTrack('production')).filter((release) => release.releaseLifecycleState === playPublished);
      return edit((tracks) => {
        const releases = tracks.find((track) => track.track === 'production')?.releases ?? [];
        const active = releases.filter((release) => release.status === 'inProgress');
        const release = active.length === 1 ? active[0] : null;
        const source = release?.name?.match(/^cd-([a-f0-9]{40})$/u)?.[1];
        const number = release?.versionCodes?.[0];
        if (!source || release.userFraction !== 0.1 || release.versionCodes.length !== 1 ||
            !published.some((item) => item.releaseName === release.name && includes(item, number))) return null;
        return { source, number };
      });
    },
    complete: (build, verify) => edit(async (tracks, path, commit) => {
      const production = tracks.find((track) => track.track === 'production')?.releases ?? [];
      const candidate = production.find((release) => release.name === `cd-${build.source}` &&
        release.versionCodes?.length === 1 && release.versionCodes[0] === build.number);
      if (candidate?.status === 'completed') return 'production-completed';
      if (candidate?.status !== 'inProgress' || candidate.userFraction !== 0.1) {
        throw new Error('Play canary changed during health verification');
      }
      await verify();
      const completed = { ...candidate, status: 'completed' };
      delete completed.userFraction;
      await call(`${path}/tracks/production`, { method: 'PUT', body: { track: 'production', releases: [completed] } });
      await commit();
      return 'production-completed';
    }),
    promote: async (build, verify) => {
      if ((await testing(build))?.status !== 'testing-ready') throw new Error('Exact Play internal candidate is not available to testers');
      return edit(async (tracks, path, commit) => {
        const production = tracks.find((track) => track.track === 'production')?.releases ?? [];
        const already = production.find((release) => release.versionCodes?.includes(build.number));
        if (already) return `production-${already.status}`;
        if (!/^[a-f0-9]{40}$/u.test(build.source ?? '')) throw new Error('Play promotion requires the reviewed source');
        if (production.some((release) => release.status === 'inProgress' || release.status === 'halted')) {
          throw new Error('A different Play production rollout is still active');
        }
        const internal = tracks.filter((track) => ['internal', 'qa'].includes(track.track)).flatMap((track) => track.releases ?? []);
        const candidate = internal.find((release) => release.status === 'completed' && release.versionCodes?.includes(build.number));
        if (!candidate) throw new Error('Play internal testing does not contain the exact build');
        const publishedReleases = production.filter((release) => release.status === 'completed');
        if (!publishedReleases.length) throw new Error('First public Play release requires store setup');
        const fullRollout = app.android === storeApps['tutor-app'].android ||
          app.android === storeApps['ucat-app'].android;
        const release = {
          name: `cd-${build.source}`, versionCodes: [build.number], status: fullRollout ? 'completed' : 'inProgress',
        };
        const releases = fullRollout ? [release] : [...publishedReleases, { ...release, userFraction: 0.1 }];
        await call(`${path}/tracks/production`, { method: 'PUT', body: { track: 'production', releases } });
        await verify();
        await commit();
        return `production-${release.status}`;
      });
    },
  };
}

export async function openStore(app, platform, { env = process.env, fetcher = fetch } = {}) {
  if (!Object.hasOwn(storeApps, app)) throw new Error('Invalid store app');
  if (platform === 'ios') return appleStore(appleClient(env, fetcher), storeApps[app], env.MOBILE_TESTFLIGHT_GROUP?.trim());
  if (platform === 'android') return googleStore(await playClient(env, fetcher), storeApps[app]);
  throw new Error('Invalid store platform');
}
