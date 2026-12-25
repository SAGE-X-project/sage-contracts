// Deployment and source verification of AgentCardRegistry, AgentCardVerifyHook and Ed25519Verifier.
// The registry keeps the address of the Ed25519 verifier for ever, so the verifier is tried before it is used.

import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { describeError } from './secrets.js';

const PROJECT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const KEY_PROOFS = path.join(PROJECT_ROOT, 'test', 'vectors', 'spec-key-proofs.json');
const BUILD_INPUTS = ['contracts', 'hardhat.config.js', 'package.json', 'package-lock.json'];

export const DEPLOYMENTS_DIR = path.join(PROJECT_ROOT, 'deployments');
export const CONTRACTS = {
  AgentCardVerifyHook: 'contracts/AgentCardVerifyHook.sol:AgentCardVerifyHook',
  Ed25519Verifier: 'contracts/crypto/Ed25519Verifier.sol:Ed25519Verifier',
  AgentCardRegistry: 'contracts/AgentCardRegistry.sol:AgentCardRegistry'
};

/** The commit of the sources, and whether a file that goes into the bytecode differs from it. */
export function sourceCommit(root = PROJECT_ROOT) {
  const git = (...args) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return { commit: git('rev-parse', 'HEAD'), modified: git('status', '--porcelain', '--', ...BUILD_INPUTS) !== '' };
  } catch {
    return { commit: null, modified: null };
  }
}

/** On a public network the bytecode has to come from a commit that others can check out. */
export function requireCommittedSources(network, source) {
  if (network.local) return;
  if (!source.commit) {
    throw new Error('The sources are not in a git checkout, so the commit of the deployment cannot be recorded');
  }
  if (source.modified) {
    throw new Error(`Commit the changes in ${BUILD_INPUTS.join(', ')} before a deployment to "${network.name}"`);
  }
}

/** The compiler settings, because environment variables can change them (OPTIMIZER_RUNS, VIA_IR). */
export function compilerSettings(config) {
  const [{ version, settings }] = config.solidity.profiles.default.compilers;
  return {
    version,
    evmVersion: settings.evmVersion,
    optimizerRuns: settings.optimizer.runs,
    viaIR: settings.viaIR === true
  };
}

/** The Ed25519 key proof of the SAGE specification as arguments of IEd25519Verifier.verify. */
export function knownSignature(ethers) {
  const proof = JSON.parse(fs.readFileSync(KEY_PROOFS, 'utf8'))['pop-ed25519'];
  return {
    publicKey: `0x${proof.key_data}`,
    r: `0x${proof.proof.slice(0, 64)}`,
    s: `0x${proof.proof.slice(64)}`,
    message: ethers.sha256(ethers.toUtf8Bytes(proof.challenge))
  };
}

/** Fails unless the verifier accepts a valid signature and refuses it for a message with one other bit. */
export async function checkVerifier(ethers, verifier) {
  const { publicKey, r, s, message } = knownSignature(ethers);
  const otherMessage = ethers.toBeHex(BigInt(message) ^ 1n, 32);
  if ((await verifier.verify(publicKey, r, s, message)) !== true) {
    throw new Error('The Ed25519 verifier refuses a valid signature; the registry is not deployed');
  }
  if ((await verifier.verify(publicKey, r, s, otherMessage)) !== false) {
    throw new Error('The Ed25519 verifier accepts an invalid signature; the registry is not deployed');
  }
}

/** The address that becomes the owner, or undefined if none is given. */
export function parseNewOwner(ethers, value, deployer) {
  if (!value) return undefined;
  if (!ethers.isAddress(value)) throw new Error('NEW_OWNER_ADDRESS is not an address');
  const address = ethers.getAddress(value);
  if (address === ethers.ZeroAddress) throw new Error('NEW_OWNER_ADDRESS is the zero address');
  return address === deployer ? undefined : address;
}

async function deployContract(ethers, name, args, { confirmations, log }) {
  log(`\n Deploying ${name}...`);
  const [deployer] = await ethers.getSigners();
  const factory = await ethers.getContractFactory(name);
  // Estimated here, because a fixed limit in the network configuration can be too low for the registry
  const estimate = await ethers.provider.estimateGas({
    ...(await factory.getDeployTransaction(...args)),
    from: deployer.address
  });
  const contract = await factory.deploy(...args, { gasLimit: (estimate * 12n) / 10n });
  const transaction = contract.deploymentTransaction();
  log(`    Tx: ${transaction.hash}`);
  const receipt = await transaction.wait(confirmations);
  const address = await contract.getAddress();
  log(`    Address: ${address}`);
  log(`    Block: ${receipt.blockNumber}, gas used: ${receipt.gasUsed}`);
  return {
    contract,
    entry: {
      address,
      deployer: deployer.address,
      blockNumber: receipt.blockNumber,
      transactionHash: receipt.hash,
      gasUsed: receipt.gasUsed.toString(),
      constructorArgs: args,
      verified: false
    }
  };
}

/** Deploys hook, verifier and registry; the registry only after the verifier has passed checkVerifier. */
export async function deployAgentCard(ethers, { confirmations = 1, log = () => {} } = {}) {
  const options = { confirmations, log };
  const hook = await deployContract(ethers, 'AgentCardVerifyHook', [], options);
  const verifier = await deployContract(ethers, 'Ed25519Verifier', [], options);
  await checkVerifier(ethers, verifier.contract);
  log('    Accepts a valid signature and refuses an invalid one');

  const args = [hook.entry.address, verifier.entry.address];
  const registry = await deployContract(ethers, 'AgentCardRegistry', args, options);
  const configured = [await registry.contract.verifyHook(), await registry.contract.ed25519Verifier()];
  if (configured.join() !== args.join()) {
    throw new Error(`The registry uses ${configured.join(' and ')} instead of ${args.join(' and ')}`);
  }
  return {
    contracts: { registry: registry.contract, hook: hook.contract },
    entries: {
      AgentCardRegistry: registry.entry,
      AgentCardVerifyHook: hook.entry,
      Ed25519Verifier: verifier.entry
    }
  };
}

/** Owner and pending owner of registry and hook, read from the chain. */
export async function readOwners({ registry, hook }) {
  const owners = async (contract) => ({ owner: await contract.owner(), pendingOwner: await contract.pendingOwner() });
  return { AgentCardRegistry: await owners(registry), AgentCardVerifyHook: await owners(hook) };
}

/** First step of the transfer of both contracts; the new owner finishes it with acceptOwnership(). */
export async function offerOwnership({ registry, hook }, newOwner, { confirmations = 1 } = {}) {
  for (const contract of [registry, hook]) {
    await (await contract.transferOwnership(newOwner)).wait(confirmations);
  }
}

export function latestFile(network, dir = DEPLOYMENTS_DIR) {
  return path.join(dir, `${network.id}-latest.json`);
}

/** Writes the record under its time and as the latest one; returns the names of both files. */
export function saveRecord(network, record, dir = DEPLOYMENTS_DIR) {
  fs.mkdirSync(dir, { recursive: true });
  const files = [path.join(dir, `${network.id}-agentcard-${record.timestamp}.json`), latestFile(network, dir)];
  for (const file of files) fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  return files.map((file) => path.basename(file));
}

export function loadRecord(network, dir = DEPLOYMENTS_DIR) {
  const file = latestFile(network, dir);
  if (!fs.existsSync(file)) {
    throw new Error(`${path.basename(file)} not found; deploy first with --network ${network.name}`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** What has to be verified for a record; fails if the record is not one of this network and of these sources. */
export function verificationPlan(network, record) {
  if (String(record.chainId) !== String(network.chainId)) {
    throw new Error(`The record is of chain ID ${record.chainId}, "${network.name}" has ${network.chainId}`);
  }
  const { AgentCardRegistry: registry, AgentCardVerifyHook: hook, Ed25519Verifier: verifier } = record.contracts;
  if (!registry || !hook || !verifier) {
    throw new Error(
      'The record does not name registry, hook and Ed25519 verifier. It is of older sources; verify it from their commit'
    );
  }
  const args = [hook.address, verifier.address];
  if (JSON.stringify(registry.constructorArgs) !== JSON.stringify(args)) {
    throw new Error(`The constructor arguments of the registry in the record are not ${args.join(' and ')}`);
  }
  return Object.entries(CONTRACTS).map(([name, contract]) => ({
    name,
    contract,
    address: record.contracts[name].address,
    constructorArgs: record.contracts[name].constructorArgs
  }));
}

/** Verifies every contract of the plan and returns the record with the results; one failure does not stop the rest. */
export async function verifyContracts(record, plan, verify, log = () => {}) {
  const contracts = { ...record.contracts };
  for (const { name, ...args } of plan) {
    log(`\n Verifying ${name} at ${args.address}...`);
    const { verificationError: _, ...entry } = contracts[name];
    try {
      await verify(args);
      contracts[name] = { ...entry, verified: true };
      log('    Verified');
    } catch (error) {
      const verificationError = describeError(error);
      contracts[name] = { ...entry, verified: false, verificationError };
      log(`    Failed: ${verificationError}`);
    }
  }
  return { ...record, contracts };
}
