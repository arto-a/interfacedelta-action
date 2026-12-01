import { isAbsolute, relative, resolve, sep } from 'node:path';
import { validateScanRoot, writeAtomic } from 'interfacedelta';

export const actionWorkspace = (env: Record<string, string | undefined>) =>
  resolve(env.GITHUB_WORKSPACE?.trim() || process.cwd());

export async function actionScanDirectory(
  workspace: string,
  input: string,
  label: string,
) {
  const directory = resolve(workspace, input || '.');
  const prefix = relative(workspace, directory);
  if (prefix === '..' || prefix.startsWith(`..${sep}`) || isAbsolute(prefix))
    throw new Error(`${label} must be inside GITHUB_WORKSPACE.`);
  return validateScanRoot(directory, workspace);
}

export async function writeActionArtifact(
  workspace: string,
  path: string,
  contents: string,
) {
  await writeAtomic(resolve(workspace, path), contents, true, workspace);
}
