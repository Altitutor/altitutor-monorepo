import { pathToFileURL } from 'node:url';
import { appendFile, writeFile } from 'node:fs/promises';
import { githubJson, readDeployment } from './mobile-release-plan.mjs';

const repository = 'Altitutor/altitutor-monorepo';
const origins = { production: 'https://tutor.altitutor.com', qa: 'https://tutor.development.altitutor.com' };

async function jsonRequest(url, token) {
  const response = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } : {},
    redirect: 'error', signal: AbortSignal.timeout(15000), cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Release evidence unavailable (HTTP ${response.status})`);
  return response.json();
}

async function verify() {
  const env = process.env;
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REPOSITORY !== repository) throw new Error('Only this repository workflow dispatch may release');
  if (!/^[a-f0-9]{40}$/.test(env.TEACHING_SOURCE_SHA ?? '') || !['main', 'develop'].includes(env.GITHUB_REF_NAME)) throw new Error('Pinned source or trusted dispatch is invalid');
  if (!Object.hasOwn(origins, env.TEACHING_BACKEND)) throw new Error('Backend is invalid');
  const automaticTestFlight = env.TEACHING_AUTOMATIC_TESTFLIGHT === 'true';
  const selectedRun = env.TEACHING_DEPLOYMENT_RUN_ID;
  checkAutomaticDispatch({
    automaticTestFlight, enabled: env.TEACHING_AUTO_TESTFLIGHT === 'true',
    actor: env.GITHUB_ACTOR, workflowSHA: env.GITHUB_SHA, sourceSHA: env.TEACHING_SOURCE_SHA,
    backend: env.TEACHING_BACKEND, workflowRef: env.GITHUB_REF, upload: env.TEACHING_UPLOAD === 'true',
    deploymentRunID: selectedRun,
  });
  const environmentName = automaticTestFlight ? 'teaching-production-testflight' : 'teaching-release';
  if (!env.GH_TOKEN) throw new Error('Read-only GitHub evidence token is missing');
  const github = (path) => jsonRequest(`https://api.github.com/repos/${repository}/${path}`, env.GH_TOKEN);
  const [branch, deploy, environment, branchRules] = await Promise.all([
    github(`branches/${env.TEACHING_BACKEND === 'production' ? 'main' : 'develop'}`),
    github(`actions/workflows/supabase-deploy.yml/runs?head_sha=${env.TEACHING_SOURCE_SHA}&per_page=1`),
    github(`environments/${environmentName}`),
    github(`environments/${environmentName}/deployment-branch-policies?per_page=100`),
  ]);
  const verifiedGate = selectedRun
    ? readDeployment(repository, selectedRun, githubJson, { requireTutorWeb: automaticTestFlight })
    : null;
  if (verifiedGate && (verifiedGate.source !== env.TEACHING_SOURCE_SHA || verifiedGate.branch !== env.GITHUB_REF_NAME)) {
    throw new Error('Teaching source or backend differs from the verified upstream deployment');
  }
  const deployment = selectedRun ? await github(`actions/runs/${selectedRun}`) : deploy.workflow_runs?.[0];
  if (!deployment?.id || deployment.head_sha !== env.TEACHING_SOURCE_SHA || deployment.conclusion !== 'success') throw new Error('Deployment must succeed for the pinned source');
  const jobs = await github(`actions/runs/${deployment.id}/jobs?per_page=100`);
  if (jobs.total_count > 100) throw new Error('CI evidence exceeds the bounded job inventory');
  const apiURL = origins[env.TEACHING_BACKEND];
  const [api, auth] = await Promise.all([
    jsonRequest(`${apiURL}/api/teaching/release`),
    fetch(`${apiURL}/api/teaching/sessions`, { redirect: 'error', signal: AbortSignal.timeout(15000), cache: 'no-store' }),
  ]);
  const reviewers = environment.protection_rules?.find((rule) => rule.type === 'required_reviewers')?.reviewers ?? [];
  const rules = branchRules.branch_policies ?? [];
  const input = {
    sourceSHA: env.TEACHING_SOURCE_SHA, workflowRef: env.GITHUB_REF,
    backend: env.TEACHING_BACKEND, branchSHA: branch.commit?.sha,
    runNumber: Number(env.GITHUB_RUN_NUMBER), runAttempt: Number(env.GITHUB_RUN_ATTEMPT),
    automaticTestFlight, upload: env.TEACHING_UPLOAD === 'true', ciJobs: jobs.jobs,
    deployment: { sha: deployment.head_sha, status: deployment.conclusion },
    api: { ...api, authStatus: auth.status },
    environment: {
      reviewers: reviewers.map((reviewer) => ({ type: reviewer.type, id: reviewer.reviewer?.id })),
      canAdminsBypass: environment.can_admins_bypass,
      protectionRules: environment.protection_rules?.map((rule) => rule.type),
      branches: environment.deployment_branch_policy?.custom_branch_policies === true && rules.length === branchRules.total_count && rules.every((rule) => rule.type === 'branch')
        ? rules.map((rule) => rule.name) : [],
    },
  };
  if (!['true', 'false'].includes(env.TEACHING_UPLOAD)) throw new Error('Upload must be explicitly true or false');
  const result = { ...plan(input, Boolean(verifiedGate)), runID: env.GITHUB_RUN_ID, runNumber: input.runNumber, runAttempt: input.runAttempt,
    workflowSHA: env.GITHUB_SHA, verifiedAt: new Date().toISOString(),
    deploymentRun: deployment.html_url };
  if (env.TEACHING_PLAN_PATH) await writeFile(env.TEACHING_PLAN_PATH, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
  if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `source_sha=${result.sourceSHA}\nbuild_number=${result.buildNumber}\n`);
  console.log(JSON.stringify(result, null, 2));
  return result;
}


const secretNames = [
  'TEACHING_DISTRIBUTION_P12_BASE64', 'TEACHING_DISTRIBUTION_P12_PASSWORD',
  'TEACHING_PROFILE_BASE64', 'TEACHING_ASC_PRIVATE_KEY',
  'TEACHING_ASC_KEY_ID', 'TEACHING_ASC_ISSUER_ID',
];

function credentials(env) {
  for (const name of secretNames) {
    if (!env[name]?.trim()) throw new Error(`Missing protected secret: ${name}`);
  }
}

export function checkAutomaticDispatch(input) {
  if (!input.automaticTestFlight) return;
  if (input.enabled !== true || input.actor !== 'github-actions[bot]' ||
      input.workflowRef !== 'refs/heads/main' || input.workflowSHA !== input.sourceSHA ||
      input.backend !== 'production' || input.upload !== true ||
      !/^[1-9][0-9]*$/u.test(input.deploymentRunID ?? '')) {
    throw new Error('Automatic Teaching TestFlight requires an enabled bot dispatch for an exact main production deployment');
  }
}

export function plan(input, verifiedGate = false) {
  if (!/^[a-f0-9]{40}$/.test(input.sourceSHA ?? '')) throw new Error('Pinned source must be a full lowercase commit SHA');
  if (!['refs/heads/main', 'refs/heads/develop'].includes(input.workflowRef)) throw new Error('Trusted dispatch branch must be main or develop');
  if (input.sourceSHA !== input.branchSHA) throw new Error('Current release branch does not match the pinned source');
  const branches = { production: 'refs/heads/main', qa: 'refs/heads/develop' };
  if (!Object.hasOwn(branches, input.backend) || input.workflowRef !== branches[input.backend]) throw new Error('Backend must match its trusted dispatch branch');
  const requiredCI = ['Lint', 'Type Check', 'Test', 'UCAT Contracts', 'Build'];
  if (input.backend === 'production') requiredCI.push('Web Browser and Database');
  if (!verifiedGate && (!Array.isArray(input.ciJobs) || !requiredCI.every((name) => input.ciJobs.some((job) =>
    job.name === `Verify release commit / ${name}` && job.conclusion === 'success')))) throw new Error('CI verification inside the exact deployment must pass');
  if (input.deployment?.sha !== input.sourceSHA || input.deployment?.status !== 'success') throw new Error('Deployment must succeed for the pinned source');
  if (input.api?.sha !== input.sourceSHA || input.api?.contract !== 1 || input.api?.ready !== true || input.api?.authStatus !== 401) throw new Error('Tutor API identity or authentication boundary does not match');
  if (!Number.isInteger(input.runNumber) || input.runNumber < 1 || input.runNumber > 8999 ||
      !Number.isInteger(input.runAttempt) || input.runAttempt < 1 || input.runAttempt > 99) throw new Error('Build identity exceeds its supported run/attempt bounds');
  if (typeof input.upload !== 'boolean') throw new Error('Upload must be an explicit boolean');
  const environment = input.environment;
  if (input.automaticTestFlight) {
    if (!verifiedGate || input.backend !== 'production' || !input.upload ||
        environment?.branches?.length !== 1 || environment.branches[0] !== 'main' ||
        environment.canAdminsBypass !== false || environment.reviewers?.length !== 0 ||
        environment.protectionRules?.length !== 1 || environment.protectionRules[0] !== 'branch_policy') {
      throw new Error('Automatic Teaching TestFlight requires the exact deployment and the main-only signing environment without bypass');
    }
  } else if (!Array.isArray(environment?.reviewers) || environment.reviewers.length !== 1 ||
      environment.reviewers[0]?.type !== 'User' || environment.reviewers[0]?.id !== 155211953 || environment.canAdminsBypass !== false ||
      !Array.isArray(environment.branches) || environment.branches.length !== 2 ||
      !['main', 'develop'].every((branch) => environment.branches.includes(branch))) throw new Error('Protected Teaching environment must require the owner and only main/develop without bypass');
  return { sourceSHA: input.sourceSHA, backend: input.backend,
    automaticTestFlight: input.automaticTestFlight === true, buildNumber: `${1000 + input.runNumber}.${input.runAttempt}.0`, upload: input.upload,
    apiURL: input.backend === 'production' ? 'https://tutor.altitutor.com' : 'https://tutor.development.altitutor.com' };

}

function checkBuild({ buildNumber, existing }) {
  const parts = (value) => {
    if (typeof value !== 'string' || !/^[0-9]{1,4}(\.[0-9]{1,2}){0,2}$/.test(value)) throw new Error('Build must be newer: unsupported Apple build identity');
    const numbers = value.split('.').map(Number);
    while (numbers.length < 3) numbers.push(0);
    return numbers;
  };
  const proposed = parts(buildNumber);
  if (!Array.isArray(existing)) throw new Error('Build must be newer: missing Apple history');
  for (const version of existing) {
    const prior = parts(version);
    const difference = proposed.map((number, index) => number - prior[index]).find((number) => number !== 0) ?? 0;
    if (difference <= 0) throw new Error('Build must be newer than every existing Apple build; inspect ambiguous uploads before retrying');
  }
}

async function readInput() {
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 32768) throw new Error('Release evidence is too large');
  }
  return JSON.parse(input);
}

async function main() {
  if (process.argv[2] === 'cleanup') { const { cleanupRelease } = await import('./teaching-release-build.mjs'); await cleanupRelease(); return; }
  if (process.argv[2] === 'release') {
    credentials(process.env);
    const verified = await verify();
    const { runRelease } = await import('./teaching-release-build.mjs');
    const outcome = await runRelease(verified, checkBuild, verify);
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `outcome=${outcome}\n`);
    return;
  }
  if (process.argv[2] === 'verify') { await verify(); return; }
  if (process.argv[2] === 'check-build') { checkBuild(await readInput()); console.log('Build identity is newer.'); return; }
  if (process.argv[2] === 'plan') { console.log(JSON.stringify(plan(await readInput()))); return; }
  if (process.argv[2] !== 'credentials') throw new Error('Unknown Teaching release command');
  credentials(process.env);
  console.log('Protected credentials are present; no signing or upload performed.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
