// The build that a deployment uses: its sources, its compiler input and its code.

import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const BUILD_INPUTS = ['contracts', 'hardhat.config.js', 'package.json', 'package-lock.json'];

export const PROJECT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The commit of the sources, whether a file that goes into the build differs from it, and whether a remote has it. */
export function sourceCommit(root = PROJECT_ROOT) {
  const git = (...args) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const commit = git('rev-parse', 'HEAD');
    return {
      commit,
      modified: git('status', '--porcelain', '--', ...BUILD_INPUTS) !== '',
      published: git('branch', '--remotes', '--contains', commit) !== ''
    };
  } catch {
    return { commit: null, modified: null, published: null };
  }
}

/** On a public network the bytecode has to come from a commit that others can check out. */
export function requirePublishedSources(network, source) {
  if (network.local) return;
  if (!source.commit) {
    throw new Error('The sources are not in a git checkout, so the commit of the deployment cannot be recorded');
  }
  if (source.modified) {
    throw new Error(`Commit the changes in ${BUILD_INPUTS.join(', ')} before a deployment to "${network.name}"`);
  }
  if (!source.published) {
    throw new Error(`No remote-tracking branch contains commit ${source.commit}. Push it, or run git fetch, first`);
  }
}

/** Compiles everything again, so that the artifacts are those of the sources, whatever was on the disk. */
export async function rebuild(hre) {
  await hre.tasks.getTask('build').run({ force: true, quiet: true });
}

/** Compiler, settings and hash of the complete compiler input, which includes the sources from node_modules. */
export async function describeBuild(hre, artifact) {
  const file = await hre.artifacts.getBuildInfoPath(artifact.buildInfoId);
  const { solcLongVersion, input } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { outputSelection: _, ...settings } = input.settings;
  const inputHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  return { compiler: solcLongVersion, settings, inputHash };
}

/** True if the code on the chain is the one of the artifact. The constructor sets immutables, so they do not count. */
export function isCodeOfBuild(artifact, code) {
  const immutables = Object.values(artifact.immutableReferences ?? {}).flat();
  const comparable = immutables.reduce(
    (hex, { start, length }) =>
      hex.slice(0, 2 + 2 * start) + '00'.repeat(length) + hex.slice(2 + 2 * (start + length)),
    code
  );
  return comparable === artifact.deployedBytecode;
}

/** Fails if the build here is not the one that was deployed, for example because a dependency differs. */
export async function requireSameBuild(hre, record) {
  const different = [];
  for (const [name, { build }] of Object.entries(record.contracts)) {
    const { compiler, inputHash } = await describeBuild(hre, await hre.artifacts.readArtifact(name));
    if (compiler !== build?.compiler || inputHash !== build.inputHash) different.push(name);
  }
  if (different.length > 0) {
    throw new Error(
      `The compiler input here is not the one of the record for ${different.join(', ')}. ` +
        `Verify from a clean clone of commit ${record.source?.commit} after npm ci`
    );
  }
}
