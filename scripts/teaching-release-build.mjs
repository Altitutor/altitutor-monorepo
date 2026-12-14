import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, randomBytes, sign } from 'node:crypto';
import { access, appendFile, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { githubJson, repositoryName } from './mobile-release-plan.mjs';

const team = 'V2A5FZKMZ7';
const bundle = 'com.altitutor.teaching';
const appID = '6829958017';
const issuer = '78aab419-6d0d-4cbb-a296-73a1fbffec6f';
const provisioningProfilesDirectory = join(homedir(), 'Library/Developer/Xcode/UserData/Provisioning Profiles');

// Subprocess output can contain signing diagnostics. Keep it off logs/artifacts.
function run(command, args, options = {}) {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe', timeout: 1_200_000, maxBuffer: 64 * 1024 * 1024, ...options }).trim();
  } catch {
    throw new Error(`${command.split('/').at(-1)} failed; raw signing output was withheld`);
  }
}

function appleToken(env) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'ES256', kid: env.TEACHING_ASC_KEY_ID, typ: 'JWT' })}.${encode({ iss: issuer, iat: now, exp: now + 540, aud: 'appstoreconnect-v1' })}`;
  return `${unsigned}.${sign('sha256', Buffer.from(unsigned), { key: createPrivateKey(env.TEACHING_ASC_PRIVATE_KEY), dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

async function apple(path, env, { method = 'GET', body } = {}) {
  const url = new URL(path, 'https://api.appstoreconnect.apple.com');
  if (url.origin !== 'https://api.appstoreconnect.apple.com') throw new Error('Invalid Apple pagination origin');
  const response = await fetch(url, {
    method, headers: { Authorization: `Bearer ${appleToken(env)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`App Store Connect ${method} failed (HTTP ${response.status})`);
  return response.status === 204 ? null : response.json();
}

export function isClosedTeachingVersion(version, listing) {
  const parts = (value) => {
    if (typeof value !== 'string' || !/^\d{1,4}(\.\d{1,4}){0,2}$/u.test(value)) {
      throw new Error('Unsupported Teaching marketing version');
    }
    return [...value.split('.').map(Number), 0, 0].slice(0, 3);
  };
  const proposed = parts(version);
  if (!Array.isArray(listing.data) || listing.links?.next) throw new Error('Teaching App Store version history is incomplete');
  const closed = new Set([
    'ACCEPTED', 'PENDING_DEVELOPER_RELEASE', 'PENDING_APPLE_RELEASE', 'PROCESSING_FOR_DISTRIBUTION',
    'READY_FOR_DISTRIBUTION', 'READY_FOR_SALE', 'REPLACED_WITH_NEW_VERSION', 'PROCESSING_FOR_APP_STORE',
    'PREORDER_READY_FOR_SALE', 'DEVELOPER_REMOVED_FROM_SALE', 'REMOVED_FROM_SALE',
  ]);
  return listing.data.some(({ attributes }) => {
    if (!closed.has(attributes?.appStoreState) && !closed.has(attributes?.appVersionState)) return false;
    const difference = parts(attributes.versionString).map((part, index) => part - proposed[index]);
    return (difference.find((part) => part !== 0) ?? 0) >= 0;
  });
}

export async function teachingTestFlightGroup(call, name, internalOnly = false) {
  if (!name?.trim()) throw new Error('Teaching TestFlight group name is missing');
  const list = await call(`/v1/apps/${appID}/betaGroups?limit=200`);
  if (!Array.isArray(list.data) || list.links?.next) throw new Error('Teaching TestFlight group inventory is incomplete');
  const groups = list.data.filter((group) => group.attributes?.name === name);
  if (groups.length !== 1 || (internalOnly && groups[0].attributes.isInternalGroup !== true)) {
    throw new Error('Expected one matching Teaching TestFlight group with the required audience');
  }
  return groups[0];
}

async function assignTeachingGroup(call, buildID, group) {
  if (!/^[0-9a-f-]{36}$/iu.test(buildID ?? '')) throw new Error('Teaching TestFlight requires the exact processed Apple build ID');
  const path = `/v1/betaGroups/${group.id}/relationships/builds`;
  const assigned = async () => {
    const result = await call(`/v1/builds/${buildID}/betaGroups?limit=200`);
    if (!Array.isArray(result.data) || result.links?.next) throw new Error('Teaching TestFlight assignment evidence is incomplete');
    return result.data.some((entry) => entry.id === group.id);
  };
  if (!await assigned()) {
    await call(path, { method: 'POST', body: { data: [{ type: 'builds', id: buildID }] } });
    if (!await assigned()) throw new Error('Teaching TestFlight assignment has not been confirmed');
  }
  return 'assigned';
}

export async function assignTeachingPilot(call, buildID) {
  return assignTeachingGroup(call, buildID, await teachingTestFlightGroup(call, 'Altitutor iPad Pilot'));
}

async function reconcileAppleBuild(plan, env, receipt, record) {
  const deadline = Date.now() + 20 * 60_000;
  while (Date.now() < deadline) {
    const response = await apple(`/v1/builds?filter[app]=${appID}&filter[version]=${receipt.buildNumber}&limit=20`, env);
    const builds = response.data?.filter((entry) => entry.attributes?.version === receipt.buildNumber);
    if (!Array.isArray(builds) || builds.length > 1 || response.links?.next) throw new Error('Apple build identity is ambiguous');
    const build = builds[0];
    receipt.appleBuildID = build?.id ?? null;
    receipt.processingState = build?.attributes?.processingState ?? 'not-yet-visible';
    if (build) receipt.uploadState = 'accepted';
    if (plan.automaticTestFlight) receipt.buildAudience = build?.attributes?.buildAudienceType ?? null;
    await record();
    if (receipt.processingState === 'VALID') break;
    if (['FAILED', 'INVALID'].includes(receipt.processingState)) throw new Error('Apple processing rejected the build; inspect App Store Connect');
    await setTimeout(30_000);
  }
  if (receipt.processingState !== 'VALID') throw new Error('Apple processing is unresolved; inspect the exact recorded build before another upload');
  if (plan.automaticTestFlight) {
    if (receipt.buildAudience !== 'INTERNAL_ONLY') throw new Error('Apple did not confirm the Teaching build as TestFlight Internal Only');
    const group = await teachingTestFlightGroup((path) => apple(path, env), env.TEACHING_PRODUCTION_TESTFLIGHT_GROUP, true);
    if (group.id !== receipt.internalGroupID) throw new Error('Teaching internal group identity changed after upload');
    receipt.internalTestFlightState = await assignTeachingGroup((path, options) => apple(path, env, options), receipt.appleBuildID, group);
    await record();
  } else if (plan.backend === 'qa') {
    receipt.pilotState = await assignTeachingPilot((path, options) => apple(path, env, options), receipt.appleBuildID);
    await record();
  }
}

async function previousReceipt(plan, env) {
  if (plan.runAttempt === 1) return null;
  if (!/^\d+$/u.test(plan.runID ?? '') || !env.GH_TOKEN) throw new Error('Prior Teaching attempt cannot be authenticated');
  const path = `repos/${repositoryName}/actions/runs/${plan.runID}/artifacts?per_page=100`;
  const { artifacts, total_count: count } = githubJson(path);
  if (artifacts?.length !== count) throw new Error('Incomplete prior Teaching attempt inventory');
  const artifact = artifacts.find((entry) => entry.name === `teaching-receipt-${plan.runNumber}-${plan.runAttempt - 1}-${plan.backend}`);
  if (!artifact || artifact.expired || !Number.isSafeInteger(artifact.id) || artifact.size_in_bytes > 65536 || !artifact.digest) {
    throw new Error('Prior Teaching upload evidence is missing; reconcile the original attempt before retrying');
  }
  const directory = await mkdtemp(join(env.RUNNER_TEMP, 'teaching-receipt-'));
  try {
    const bytes = execFileSync('gh', ['api', `repos/${repositoryName}/actions/artifacts/${artifact.id}/zip`], {
      timeout: 30_000, maxBuffer: 65536, stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (artifact.digest !== `sha256:${createHash('sha256').update(bytes).digest('hex')}`) throw new Error('Prior Teaching receipt digest differs');
    const archive = join(directory, 'receipt.zip');
    await writeFile(archive, bytes, { mode: 0o600 });
    const receipt = JSON.parse(run('unzip', ['-p', archive, 'release.json'], { maxBuffer: 65536 }));
    if (receipt.sourceSHA !== plan.sourceSHA || receipt.backend !== plan.backend || receipt.runID !== plan.runID ||
        receipt.runNumber !== plan.runNumber || receipt.runAttempt !== plan.runAttempt - 1 ||
        !/^[0-9]{1,4}(\.[0-9]{1,2}){0,2}$/u.test(receipt.buildNumber ?? '')) throw new Error('Prior Teaching receipt does not match this release');
    if (!['not-attempted', 'attempting', 'ambiguous', 'accepted'].includes(receipt.uploadState)) throw new Error('Prior Teaching upload state is unknown');
    return receipt.uploadState === 'not-attempted' ? null : receipt;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function existingBuilds(env) {
  const builds = [];
  let path = `/v1/builds?filter[app]=${appID}&limit=200`;
  while (path) {
    const page = await apple(path, env);
    if (!Array.isArray(page.data)) throw new Error('Missing Apple build history');
    builds.push(...page.data);
    if (builds.length > 5000) throw new Error('Apple build history exceeds bounded release validation');
    path = page.links?.next;
  }
  return builds;
}

function value(plist, key) {
  return run('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist]);
}

function xml(value) { return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'); }

export async function cleanupRelease() {
  const root = process.env.RUNNER_TEMP;
  if (process.platform !== 'darwin' || process.env.GITHUB_ACTIONS !== 'true' || !root) throw new Error('Cleanup requires the owned macOS Actions runner');
  const receiptPath = join(root, 'teaching-signing-state.json');
  let state;
  try { state = JSON.parse(await readFile(receiptPath, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return; throw new Error('Cannot read signing cleanup receipt'); }
  const profileRoot = provisioningProfilesDirectory + sep;
  if (typeof state.temporary !== 'string' || !resolve(state.temporary).startsWith(resolve(root) + sep + 'teaching-signing-') ||
      state.keychain !== join(state.temporary, 'signing.keychain-db') || !Array.isArray(state.originalSearch) ||
      !state.originalSearch.every((path) => typeof path === 'string' && path.startsWith('/')) ||
      (state.profile && (!state.profile.startsWith(profileRoot) || !/^[A-Fa-f0-9-]{36}\.mobileprovision$/.test(state.profile.slice(profileRoot.length))))) throw new Error('Signing cleanup ownership receipt is invalid');
  const failures = [];
  let keychainExists = false;
  try { await access(state.keychain); keychainExists = true; } catch (error) { if (error.code !== 'ENOENT') failures.push('keychain inventory'); }
  if (keychainExists) {
    try { run('security', ['list-keychains', '-d', 'user', '-s', ...state.originalSearch]); } catch { failures.push('search list'); }
    try { run('security', ['delete-keychain', state.keychain]); } catch { failures.push('keychain'); }
  }
  try { if (state.profile) await rm(state.profile, { force: true }); } catch { failures.push('profile'); }
  try { await rm(state.temporary, { recursive: true, force: true }); } catch { failures.push('temporary files'); }
  if (failures.length) throw new Error(`Signing cleanup requires attention: ${failures.join(', ')}`);
  await rm(receiptPath);
}

export async function runRelease(plan, checkBuild, verify) {
  const env = process.env;
  if (process.platform !== 'darwin' || env.GITHUB_ACTIONS !== 'true' || !env.RUNNER_TEMP) throw new Error('Signing requires the protected ephemeral macOS Actions runner');
  if (!/^[A-Z0-9]{10}$/.test(env.TEACHING_ASC_KEY_ID ?? '') || env.TEACHING_ASC_ISSUER_ID !== issuer) throw new Error('Unexpected Apple key identifier or team issuer');
  const privateKey = createPrivateKey(env.TEACHING_ASC_PRIVATE_KEY);
  if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('Apple API key must be an ES256 P8 key');
  const source = resolve('release-source');
  if (run('git', ['-C', source, 'rev-parse', 'HEAD']) !== plan.sourceSHA ||
      run('git', ['-C', source, 'status', '--porcelain']) !== '') throw new Error('Archive source differs from the clean verified commit');
  const toolchain = run('xcodebuild', ['-version']);
  if (toolchain !== 'Xcode 26.5\nBuild version 17F42') throw new Error('Expected pinned Xcode 26.5 / 17F42');
  const output = join(env.RUNNER_TEMP, 'teaching-release-artifacts');
  await mkdir(output, { recursive: true, mode: 0o700 });
  const priorReceipt = plan.upload ? await previousReceipt(plan, env) : null;
  const project = join(source, 'apps/teaching-ipad/AltitutorTeaching.xcodeproj');
  const buildSettings = ['-project', project, '-scheme', 'AltitutorTeaching', '-configuration', 'Release', '-destination', 'generic/platform=iOS'];
  const receipt = priorReceipt
    ? { ...priorReceipt, runAttempt: plan.runAttempt, recoveredFromAttempt: priorReceipt.runAttempt }
    : { ...plan, bundle, team, appID, toolchain, uploadState: 'not-attempted', processingState: null };
  const record = () => writeFile(join(output, 'release.json'), JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
  await record();
  const app = await apple(`/v1/apps/${appID}`, env);
  if (app.data?.attributes?.bundleId !== bundle) throw new Error('App Store Connect app does not match Teaching');
  if (priorReceipt) {
    await reconcileAppleBuild(plan, env, receipt, record);
    if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY,
      `Reconciled Teaching build ${receipt.buildNumber}: Apple processing ${receipt.processingState}; TestFlight group ${receipt.internalTestFlightState ?? receipt.pilotState ?? 'not requested'}.\n`);
    return 'uploaded';
  }
  if (plan.automaticTestFlight) {
    const settings = JSON.parse(run('xcodebuild', [...buildSettings, '-showBuildSettings', '-json']));
    receipt.marketingVersion = settings.find((target) => target.buildSettings?.PRODUCT_BUNDLE_IDENTIFIER === bundle)?.buildSettings.MARKETING_VERSION;
    const versions = await apple(`/v1/apps/${appID}/appStoreVersions?filter[platform]=IOS&limit=200`, env);
    if (isClosedTeachingVersion(receipt.marketingVersion, versions)) {
      receipt.archiveState = 'skipped';
      receipt.skipReason = 'closed-marketing-version';
      await record();
      if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY,
        `Teaching TestFlight skipped. Apple has already approved version ${receipt.marketingVersion} or a newer version.\n`);
      return 'closed-marketing-version';
    }
  }
  if (plan.automaticTestFlight) {
    const group = await teachingTestFlightGroup((path) => apple(path, env), env.TEACHING_PRODUCTION_TESTFLIGHT_GROUP, true);
    receipt.internalGroupID = group.id;
  }
  const prior = await existingBuilds(env);
  checkBuild({ buildNumber: plan.buildNumber, existing: prior.map((build) => build.attributes.version) });

  const temporary = await mkdtemp(join(env.RUNNER_TEMP, 'teaching-signing-'));
  const keychain = join(temporary, 'signing.keychain-db');
  const profileFile = join(temporary, 'distribution.mobileprovision');
  const profilePlist = join(temporary, 'profile.plist');
  const keyDirectory = join(temporary, 'private_keys');
  const certificate = join(temporary, 'distribution.p12');
  const keychainPassword = randomBytes(32).toString('hex');
  const originalSearch = [...run('security', ['list-keychains', '-d', 'user']).matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  if (!originalSearch.length) throw new Error('Could not capture original runner keychain search list');
  const signingState = { temporary, keychain, originalSearch, profile: null };
  const statePath = join(env.RUNNER_TEMP, 'teaching-signing-state.json');
  await writeFile(statePath, JSON.stringify(signingState), { mode: 0o600 });
  try {
    for (const [name, path] of [['TEACHING_DISTRIBUTION_P12_BASE64', certificate], ['TEACHING_PROFILE_BASE64', profileFile]]) {
      const encoded = env[name].replace(/\s/g, '');
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length > 2_000_000) throw new Error(`Invalid protected ${name} encoding`);
      const bytes = Buffer.from(encoded, 'base64');
      if (!bytes.length || bytes.toString('base64') !== encoded) throw new Error(`Invalid protected ${name} encoding`);
      await writeFile(path, bytes, { mode: 0o600 });
    }
    await mkdir(keyDirectory, { mode: 0o700 });
    await writeFile(join(keyDirectory, `AuthKey_${env.TEACHING_ASC_KEY_ID}.p8`), env.TEACHING_ASC_PRIVATE_KEY, { mode: 0o600 });
    await writeFile(profilePlist, run('security', ['cms', '-D', '-i', profileFile]), { mode: 0o600 });
    const uuid = value(profilePlist, 'UUID');
    if (!/^[A-Fa-f0-9-]{36}$/.test(uuid) || value(profilePlist, 'TeamIdentifier:0') !== team ||
        value(profilePlist, 'Entitlements:application-identifier') !== `${team}.${bundle}` ||
        value(profilePlist, 'Entitlements:get-task-allow') !== 'false') throw new Error('Provisioning profile is not the Teaching distribution profile');
    const decodedProfile = await readFile(profilePlist, 'utf8');
    if (decodedProfile.includes('<key>ProvisionedDevices</key>') || decodedProfile.includes('<key>ProvisionsAllDevices</key>')) throw new Error('Use an App Store profile, not development/ad-hoc/enterprise');
    const expiry = decodedProfile.match(/<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/)?.[1];
    if (!expiry || Date.parse(expiry) <= Date.now()) throw new Error('Provisioning profile has expired');
    await mkdir(provisioningProfilesDirectory, { recursive: true, mode: 0o700 });
    const destination = join(provisioningProfilesDirectory, `${uuid}.mobileprovision`);
    try { await access(destination); throw new Error('Runner already has this provisioning profile; refusing to overwrite'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    signingState.profile = destination;
    await writeFile(statePath, JSON.stringify(signingState), { mode: 0o600 });
    await copyFile(profileFile, destination);
    run('security', ['create-keychain', '-p', keychainPassword, keychain]);
    run('security', ['set-keychain-settings', '-lut', '3600', keychain]);
    run('security', ['unlock-keychain', '-p', keychainPassword, keychain]);
    run('security', ['import', certificate, '-P', env.TEACHING_DISTRIBUTION_P12_PASSWORD, '-t', 'cert', '-f', 'pkcs12', '-k', keychain, '-T', '/usr/bin/codesign', '-T', '/usr/bin/security']);
    run('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:', '-s', '-k', keychainPassword, keychain]);
    run('security', ['list-keychains', '-d', 'user', '-s', keychain, ...originalSearch]);
    const identities = run('security', ['find-identity', '-v', '-p', 'codesigning', keychain]);
    const identity = identities.match(/([A-F0-9]{40}) "(?:Apple|iPhone) Distribution: Altitutor Pty Ltd \(V2A5FZKMZ7\)"/)?.[1];
    if (!identity) throw new Error('Expected Altitutor Apple/iOS Distribution identity is missing or invalid');
    const archive = join(output, 'AltitutorTeaching.xcarchive');
    run('xcodebuild', [...buildSettings, '-archivePath', archive,
      '-derivedDataPath', join(temporary, 'derived'), `DEVELOPMENT_TEAM=${team}`, 'CODE_SIGN_STYLE=Manual',
      `CODE_SIGN_IDENTITY=${identity}`, `PROVISIONING_PROFILE_SPECIFIER=${uuid}`, `CURRENT_PROJECT_VERSION=${plan.buildNumber}`,
      `TEACHING_API_URL=${plan.apiURL}`, 'archive']);
    const info = join(archive, 'Products/Applications/AltitutorTeaching.app/Info.plist');
    if (value(info, 'CFBundleIdentifier') !== bundle || value(info, 'CFBundleVersion') !== plan.buildNumber || value(info, 'TeachingAPIURL') !== plan.apiURL) throw new Error('Signed archive identity/backend differs from release plan');
    const archivedVersion = value(info, 'CFBundleShortVersionString');
    if (plan.automaticTestFlight && archivedVersion !== receipt.marketingVersion) throw new Error('Signed marketing version differs from the verified version');
    receipt.marketingVersion = archivedVersion;
    const options = join(temporary, 'ExportOptions.plist');
    await writeFile(options, `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>
      <key>method</key><string>app-store-connect</string><key>destination</key><string>export</string>
      <key>teamID</key><string>${team}</string><key>signingStyle</key><string>manual</string>
      <key>signingCertificate</key><string>${identity}</string><key>provisioningProfiles</key><dict><key>${bundle}</key><string>${xml(uuid)}</string></dict>
      <key>manageAppVersionAndBuildNumber</key><false/><key>testFlightInternalTestingOnly</key><${plan.automaticTestFlight ? 'true' : 'false'}/><key>uploadSymbols</key><true/>
      </dict></plist>`, { mode: 0o600 });
    const exported = join(temporary, 'exported');
    run('xcodebuild', ['-exportArchive', '-archivePath', archive, '-exportPath', exported, '-exportOptionsPlist', options]);
    const ipas = (await readdir(exported)).filter((file) => file.endsWith('.ipa'));
    if (ipas.length !== 1) throw new Error('Expected exactly one exported IPA');
    const ipa = join(output, 'AltitutorTeaching.ipa');
    await copyFile(join(exported, ipas[0]), ipa);
    receipt.ipaSHA256 = createHash('sha256').update(await readFile(ipa)).digest('hex');
    receipt.archiveState = 'exported';
    await record();
    if (plan.upload) {
      if (plan.automaticTestFlight) await verify();
      // Never automatically retry this call: a transport failure can be ambiguous.
      receipt.uploadState = 'attempting'; await record();
      try {
        run('xcrun', ['altool', '--upload-app', '-f', ipa, '--api-key', env.TEACHING_ASC_KEY_ID, '--api-issuer', issuer],
          { env: { ...env, API_PRIVATE_KEYS_DIR: keyDirectory } });
      } catch {
        receipt.uploadState = 'ambiguous'; await record();
        throw new Error('Apple upload failed or is ambiguous; inspect the exact build before another attempt');
      }
      receipt.uploadState = 'accepted'; await record();
      await reconcileAppleBuild(plan, env, receipt, record);
    }
    if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, `## Teaching release\n\nSource: ${plan.sourceSHA}\n\nBackend: ${plan.apiURL}\n\nVersion: ${receipt.marketingVersion} (${plan.buildNumber})\n\nUpload: ${receipt.uploadState}; Apple processing: ${receipt.processingState ?? 'not requested'}; TestFlight group: ${receipt.internalTestFlightState ?? receipt.pilotState ?? 'not requested'}.\n\nIPA SHA-256: ${receipt.ipaSHA256}\n\nTester installation, App Review, unlisted approval and release are separate steps.\n`);
    return plan.upload ? 'uploaded' : 'exported';
  } finally {
    // The workflow also invokes cleanup in an always() step after cancellation.
    let recordFailed = false;
    try { await record(); } catch { recordFailed = true; }
    await cleanupRelease();
    if (recordFailed) throw new Error('Could not preserve sanitized release receipt');
  }
}
