import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import { parse } from 'yaml';

const execFileAsync = promisify(execFile);

export const DEFAULT_BENCHMARK_ID = 'pr-1842-checkout-api-deployment';

export class EvaluationMaterializationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EvaluationMaterializationError';
  }
}

export const locateRepositoryRoot = () =>
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const loadBenchmarkManifest = async (
  repositoryRoot = locateRepositoryRoot(),
  benchmarkId = DEFAULT_BENCHMARK_ID,
) => {
  const manifest = parse(
    await readFile(path.join(repositoryRoot, 'evaluations', `${benchmarkId}.yaml`), 'utf8'),
  );
  if (manifest?.id !== benchmarkId) {
    throw new EvaluationMaterializationError(`Benchmark manifest id is not ${benchmarkId}.`);
  }
  return manifest;
};

const assertPackageRelativePath = (value, label) => {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.includes('\\') ||
    path.posix.isAbsolute(value) ||
    value.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new EvaluationMaterializationError(`${label} is not a safe relative path: ${value}`);
  }
};

export const resolveLevel = (manifest, levelId) => {
  const levels = manifest.levels ?? {};
  const chain = [];
  for (let current = levelId; current !== null; current = levels[current].extends ?? null) {
    if (!Object.hasOwn(levels, current)) {
      throw new EvaluationMaterializationError(`Unknown benchmark level: ${current}`);
    }
    if (chain.includes(current)) {
      throw new EvaluationMaterializationError(`Benchmark level cycle at: ${current}`);
    }
    chain.unshift(current);
  }

  const artifacts = chain.flatMap((id) => levels[id].addedArtifacts ?? []);
  for (const artifact of artifacts) {
    assertPackageRelativePath(artifact, `Level ${levelId} artifact`);
  }
  if (new Set(artifacts).size !== artifacts.length) {
    throw new EvaluationMaterializationError(`Level ${levelId} repeats a participant artifact.`);
  }

  return {
    id: levelId,
    chain,
    capabilities: [...levels[levelId].capabilities],
    constraints: { ...levels[levelId].constraints },
    artifacts,
  };
};

export const storagePathFor = (manifest, artifact) => {
  const storagePath = manifest.participantPackage.storageNames?.[artifact] ?? artifact;
  assertPackageRelativePath(storagePath, `Storage path for ${artifact}`);
  return storagePath;
};

export const participantSourceRoot = (repositoryRoot, manifest) =>
  path.join(repositoryRoot, 'evaluations', ...manifest.participantPackage.sourceRoot.split('/'));

const isWithin = (parent, candidate) => {
  const relative = path.relative(parent, candidate);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
};

const enclosingGitWorkTree = async (candidate) => {
  for (let directory = candidate; ; directory = path.dirname(directory)) {
    try {
      await lstat(path.join(directory, '.git'));
      return directory;
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') {
        throw error;
      }
    }
    if (path.dirname(directory) === directory) {
      return undefined;
    }
  }
};

const realpathOfNearestAncestor = async (candidate) => {
  let existing = candidate;
  for (;;) {
    try {
      return path.join(await realpath(existing), path.relative(existing, candidate));
    } catch (error) {
      const parent = path.dirname(existing);
      if (error.code !== 'ENOENT' || parent === existing) {
        throw error;
      }
      existing = parent;
    }
  }
};

const assertIsolatedDestination = async (repositoryRoot, destination) => {
  if (typeof destination !== 'string' || !path.isAbsolute(destination)) {
    throw new EvaluationMaterializationError('Destination must be an absolute path.');
  }

  const resolved = path.resolve(destination);
  const candidates = [resolved, await realpathOfNearestAncestor(resolved)];
  const roots = [path.resolve(repositoryRoot), await realpath(repositoryRoot)];
  if (roots.some((root) => candidates.some((candidate) => isWithin(root, candidate)))) {
    throw new EvaluationMaterializationError(
      'Destination must be outside this repository so evaluator material is unreachable.',
    );
  }
  // Other checkouts of this repository, or any enclosing repository, would be discoverable from the
  // participant workspace root.
  for (const candidate of candidates) {
    const workTree = await enclosingGitWorkTree(candidate);
    if (workTree !== undefined) {
      throw new EvaluationMaterializationError(
        `Destination must not be inside a Git working tree: ${workTree}`,
      );
    }
  }

  try {
    if ((await readdir(resolved)).length > 0) {
      throw new EvaluationMaterializationError('Destination must be empty or absent.');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
  return resolved;
};

const isolatedGitEnvironment = (missingPath, baseCommit) => {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')),
  );
  // Missing files read as empty, isolating user and system config, attributes, ignores, and hooks.
  return {
    ...inherited,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: missingPath,
    XDG_CONFIG_HOME: missingPath,
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: baseCommit.authorName,
    GIT_AUTHOR_EMAIL: baseCommit.authorEmail,
    GIT_AUTHOR_DATE: baseCommit.timestamp,
    GIT_COMMITTER_NAME: baseCommit.authorName,
    GIT_COMMITTER_EMAIL: baseCommit.authorEmail,
    GIT_COMMITTER_DATE: baseCommit.timestamp,
  };
};

const listFiles = async (root, relative = '') => {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entryPath !== 'repository/.git') {
        files.push(...(await listFiles(root, entryPath)));
      }
    } else {
      files.push(entryPath);
    }
  }
  return files.sort();
};

const sha256 = (content) => createHash('sha256').update(content).digest('hex');

export const materializeEvaluationWorkspace = async ({
  repositoryRoot = locateRepositoryRoot(),
  benchmarkId = DEFAULT_BENCHMARK_ID,
  levelId,
  destination,
}) => {
  const manifest = await loadBenchmarkManifest(repositoryRoot, benchmarkId);
  const level = resolveLevel(manifest, levelId);
  const { workspaceRoot: participantDirectory, repository } = manifest.participantPackage;
  assertPackageRelativePath(participantDirectory, 'Participant workspace root');
  assertPackageRelativePath(repository.path, 'Participant repository path');
  assertPackageRelativePath(repository.pullRequestPatch, 'Pull request patch path');
  if (!level.artifacts.includes(repository.pullRequestPatch)) {
    throw new EvaluationMaterializationError(`Level ${levelId} omits the pull request patch.`);
  }

  const workspaceRoot = await assertIsolatedDestination(repositoryRoot, destination);
  const participantRoot = path.join(workspaceRoot, ...participantDirectory.split('/'));
  const sourceRoot = participantSourceRoot(repositoryRoot, manifest);

  for (const artifact of level.artifacts) {
    const target = path.join(participantRoot, ...artifact.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(
      path.join(sourceRoot, ...storagePathFor(manifest, artifact).split('/')),
      target,
      constants.COPYFILE_EXCL,
    );
  }

  const repositoryPath = path.join(participantRoot, ...repository.path.split('/'));
  const patchPath = path.join(participantRoot, ...repository.pullRequestPatch.split('/'));
  const missingPath = path.join(workspaceRoot, '.isolated-git-config-not-created');
  const environment = isolatedGitEnvironment(missingPath, repository.baseCommit);
  const git = async (...arguments_) =>
    (
      await execFileAsync(
        'git',
        [
          '-C',
          repositoryPath,
          '-c',
          'core.autocrlf=false',
          '-c',
          'core.fileMode=false',
          '-c',
          `core.attributesFile=${missingPath}`,
          '-c',
          `core.excludesFile=${missingPath}`,
          ...arguments_,
        ],
        { env: environment, windowsHide: true },
      )
    ).stdout;

  await git('init', '--quiet', '--template=', '--initial-branch=main');
  await git('apply', '--reverse', patchPath);
  await git('add', '--all');
  await git('commit', '--quiet', '--no-verify', '--no-gpg-sign', '--message', repository.baseCommit.message);
  const baseCommit = (await git('rev-parse', 'HEAD')).trim();
  if (repository.baseCommit.expectedSha && baseCommit !== repository.baseCommit.expectedSha) {
    throw new EvaluationMaterializationError(
      `Base commit ${baseCommit} does not match ${repository.baseCommit.expectedSha}.`,
    );
  }
  await git('apply', patchPath);

  const changedFiles = (await git('diff', '--name-only')).split(/\r?\n/u).filter(Boolean);
  if (JSON.stringify(changedFiles) !== JSON.stringify(repository.changedFiles)) {
    throw new EvaluationMaterializationError(
      `Pull request changed ${changedFiles.join(', ')} instead of ${repository.changedFiles.join(', ')}.`,
    );
  }

  const materializedFiles = await listFiles(participantRoot);
  if (JSON.stringify(materializedFiles) !== JSON.stringify([...level.artifacts].sort())) {
    throw new EvaluationMaterializationError(
      `Participant workspace files ${materializedFiles.join(', ')} do not match level ${levelId}.`,
    );
  }
  const files = [];
  for (const relativePath of materializedFiles) {
    const content = await readFile(path.join(participantRoot, ...relativePath.split('/')));
    const stored = await readFile(
      path.join(sourceRoot, ...storagePathFor(manifest, relativePath).split('/')),
    );
    if (!content.equals(stored)) {
      throw new EvaluationMaterializationError(
        `Materialized ${relativePath} differs from its stored fixture.`,
      );
    }
    files.push({ path: `${participantDirectory}/${relativePath}`, sha256: sha256(content) });
  }
  const workspaceDigest = `sha256:${sha256(
    JSON.stringify({
      benchmarkId: manifest.id,
      fixtureVersion: manifest.fixtureVersion,
      level: level.id,
      baseCommit,
      files,
    }),
  )}`;

  return {
    benchmarkId: manifest.id,
    fixtureVersion: manifest.fixtureVersion,
    level: level.id,
    capabilities: level.capabilities,
    constraints: level.constraints,
    workspaceRoot,
    baseCommit,
    changedFiles,
    files,
    workspaceDigest,
  };
};

const runCli = async () => {
  const { values } = parseArgs({
    options: {
      benchmark: { type: 'string', default: DEFAULT_BENCHMARK_ID },
      destination: { type: 'string' },
      level: { type: 'string' },
    },
    strict: true,
  });
  if (!values.level || !values.destination) {
    throw new EvaluationMaterializationError(
      'Usage: node scripts/materialize-evaluation.mjs --level <L1|L2|L3> --destination <absolute-empty-directory> [--benchmark <id>]',
    );
  }

  const result = await materializeEvaluationWorkspace({
    benchmarkId: values.benchmark,
    levelId: values.level,
    destination: path.resolve(values.destination),
  });
  console.log(JSON.stringify(result, null, 2));
};

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : undefined;
if (invokedPath === import.meta.url) {
  try {
    await runCli();
  } catch (error) {
    console.error(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    process.exitCode = 1;
  }
}
