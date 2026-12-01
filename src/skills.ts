import {
  actionScanDirectory,
  actionWorkspace,
  writeActionArtifact,
} from './workspace';
import { uploadAgentCheckSarif } from './agent-check-upload';
import { relative, resolve, sep } from 'node:path';
import { runSkills, sanitizeGithub, skillsToSarif } from 'interfacedelta';
import type { ActionDependencies, ActionIo } from './action';

/** Opt-in stored-record/local-file mode; upload the same SARIF the CLI emits. */
export async function runSkillsMode(
  io: ActionIo,
  dependencies: ActionDependencies,
): Promise<string | undefined> {
  const env = dependencies.env ?? process.env;
  const key = env.INTERFACEDELTA_AGENT_KEY?.trim();
  if (key) io.setSecret(key);
  const token = io.getInput('github-token').trim();
  if (token) io.setSecret(token);
  const repository = env.GITHUB_REPOSITORY ?? '';
  const commit = env.GITHUB_SHA ?? '';
  const ref = env.GITHUB_REF ?? '';
  if (
    !token ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) ||
    !/^[a-f0-9]{40,64}$/.test(commit) ||
    !ref.startsWith('refs/')
  )
    throw new Error(
      'Skills SARIF upload needs github-token, GITHUB_REPOSITORY, GITHUB_SHA and GITHUB_REF; grant security-events: write.',
    );
  let api: URL;
  try {
    api = new URL(env.GITHUB_API_URL || 'https://api.github.com');
    if (
      api.protocol !== 'https:' ||
      api.username ||
      api.password ||
      api.search ||
      api.hash
    )
      throw new Error();
  } catch {
    throw new Error(
      'GITHUB_API_URL must be HTTPS without credentials, query or fragment.',
    );
  }
  const workspace = actionWorkspace(env);
  const directory = await actionScanDirectory(
    workspace,
    io.getInput('skills-dir').trim(),
    'skills-dir',
  );
  const prefix = relative(
    await actionScanDirectory(workspace, '.', 'workspace'),
    directory,
  );
  const outcome = await runSkills(
    {
      dependencies: io.getInput('dependencies').trim() || undefined,
      skillsDir: directory,
      skillIncludes: io
        .getInput('skills-include')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
      mcpConfig: io.getInput('skills-mcp-config').trim() || undefined,
      since: io.getInput('skills-since').trim() || undefined,
      failOn: io.getInput('skills-fail-on').trim() || undefined,
      apiUrl: io.getInput('api-url').trim() || undefined,
    },
    { env, fetch: dependencies.fetch ?? fetch },
  );
  // The CLI reports paths relative to its scan root. GitHub needs paths
  // relative to the checkout, including a selected subdirectory.
  const located = {
    ...outcome.report,
    mentions: outcome.report.mentions.map((item) => ({
      ...item,
      path: [prefix.split(sep).join('/'), item.path].filter(Boolean).join('/'),
    })),
  };
  const sarif = JSON.stringify(skillsToSarif(located));
  const path = resolve(workspace, '.interfacedelta/skills.sarif');
  await writeActionArtifact(workspace, path, sarif + '\n');
  io.setOutput('skills-sarif-path', path);
  io.setOutput('skills-mentions-count', outcome.report.mentions.length);
  await io.writeSummary(
    `\n### InterfaceDelta skills\n\n${outcome.report.mentions.length} stale mentions across ${outcome.report.filesRead} instruction files.${outcome.report.truncated ? ' Scan truncated; some locations may be missing.' : ''}\n`,
  );
  // Do not put file contents or signed remote text in workflow annotations.
  for (const item of located.mentions.slice(0, 20))
    io.notice(
      sanitizeGithub(
        `${item.term}: ${item.why.join(', ')} (${item.tool} at ${item.endpoint})`,
      ),
      { file: item.path, startLine: item.line },
    );
  await uploadAgentCheckSarif(
    sarif,
    workspace,
    env,
    token,
    dependencies.fetch ?? fetch,
  );
  return outcome.exitCode === 1
    ? 'InterfaceDelta skills threshold matched.'
    : undefined;
}
