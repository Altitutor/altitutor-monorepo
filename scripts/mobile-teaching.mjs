import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { githubJson, readDeployment, repositoryName } from './mobile-release-plan.mjs';

const workflow = 'teaching-release.yml';
const statuses = new Set(['queued', 'in_progress', 'waiting', 'requested', 'pending']);

export function matchingTeachingRun(runs, { branch, source, backend, automaticTestFlight = false }) {
  const title = `Teaching ${backend} ${source} upload=true${automaticTestFlight ? ' internal-testflight' : ''}`;
  return runs.find((run) => run.path === `.github/workflows/${workflow}` &&
    run.event === 'workflow_dispatch' && run.head_branch === branch && run.head_sha === source &&
    run.repository?.full_name === repositoryName && run.head_repository?.full_name === repositoryName &&
    run.display_title === title && (!automaticTestFlight || run.actor?.login === 'github-actions[bot]'));
}

export function teachingOutcome({ jobs, total_count: count }) {
  if (jobs?.length !== count) throw new Error('Incomplete Teaching TestFlight job evidence');
  const report = jobs.flatMap((job) => job.conclusion === 'success' ? job.steps ?? [] : [])
    .filter((step) => step.conclusion === 'success' && /^Teaching TestFlight outcome (uploaded|closed-marketing-version)$/u.test(step.name));
  if (report.length !== 1) throw new Error('Missing exact Teaching TestFlight outcome');
  return report[0].name.split(' ').at(-1);
}

async function main() {
  const env = process.env;
  if (env.GITHUB_REF !== 'refs/heads/main') throw new Error('Teaching orchestration runs from trusted main');
  const release = readDeployment(env.GITHUB_REPOSITORY, env.MOBILE_DEPLOYMENT_ID, githubJson, { requireTutorWeb: true });
  if (release.source !== env.MOBILE_SOURCE) throw new Error('Teaching release differs from the deployed source');
  const backend = release.profile === 'production' ? 'production' : 'qa';
  const automaticTestFlight = backend === 'production' && env.TEACHING_AUTO_TESTFLIGHT === 'true';
  const endpoint = `repos/${repositoryName}/actions/workflows/${workflow}`;
  const find = () => matchingTeachingRun(githubJson(
    `${endpoint}/runs?branch=${release.branch}&event=workflow_dispatch&head_sha=${release.source}&per_page=50`,
  ).workflow_runs, { ...release, backend, automaticTestFlight });

  let run = find();
  if (!run) {
    execFileSync('gh', ['api', '--method', 'POST', `${endpoint}/dispatches`, '--input', '-'], {
      input: JSON.stringify({ ref: release.branch, inputs: {
        ...(automaticTestFlight ? { automatic_testflight: 'true' } : {}),
        source_sha: release.source, backend, upload: 'true', deployment_run_id: String(release.deployment),
      } }),
      stdio: ['pipe', 'ignore', 'pipe'], timeout: 30_000,
    });
    for (let check = 0; !run && check < 12; check += 1) {
      await delay(5000);
      run = find();
    }
  }
  if (!run || !Number.isSafeInteger(run.id)) throw new Error('Teaching dispatch could not be confirmed; inspect the exact run before retrying');
  console.log(`Teaching signing and TestFlight upload: https://github.com/${repositoryName}/actions/runs/${run.id}`);
  for (let check = 0; check < 350 && statuses.has(run.status); check += 1) {
    await delay(30_000);
    run = githubJson(`repos/${repositoryName}/actions/runs/${run.id}`);
  }
  if (run.status !== 'completed' || run.conclusion !== 'success') {
    throw new Error('Teaching release did not finish successfully. Reconcile that run’s signing and upload evidence before retrying.');
  }
  const outcome = automaticTestFlight
    ? teachingOutcome(githubJson(`repos/${repositoryName}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`))
    : 'reviewed-upload';
  appendFileSync(env.GITHUB_OUTPUT, `outcome=${outcome}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
