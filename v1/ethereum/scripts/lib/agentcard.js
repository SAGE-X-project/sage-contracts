// Deployment and source verification of AgentCardRegistry, AgentCardVerifyHook and Ed25519Verifier.
// The registry keeps the address of the Ed25519 verifier for ever, so the verifier is tried before it is used.

import fs from 'fs';
import path from 'path';

import { PROJECT_ROOT } from './build.js';
import { deployContract, printContracts, sendTransaction } from './deployment.js';
import { createRecord } from './records.js';
import { describeError } from './secrets.js';

const KEY_PROOFS = path.join(PROJECT_ROOT, 'test', 'vectors', 'spec-key-proofs.json');

export const CONTRACTS = {
  AgentCardVerifyHook: 'contracts/AgentCardVerifyHook.sol:AgentCardVerifyHook',
  Ed25519Verifier: 'contracts/crypto/Ed25519Verifier.sol:Ed25519Verifier',
  AgentCardRegistry: 'contracts/AgentCardRegistry.sol:AgentCardRegistry'
};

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

/** Offers each contract to run.newOwner, who finishes the transfer with acceptOwnership(), and reads the offer back. */
async function offerOwnership(run, record, contracts) {
  const offered = [];
  for (const [name, contract] of Object.entries(contracts)) {
    try {
      const data = contract.interface.encodeFunctionData('transferOwnership', [run.newOwner]);
      await sendTransaction(run, { to: await contract.getAddress(), data });
      const pendingOwner = await contract.pendingOwner();
      const { owners } = record.current();
      record.update({ owners: { ...owners, [name]: { ...owners[name], pendingOwner } } });
      if (pendingOwner !== run.newOwner) throw new Error(`${name} answers ${pendingOwner} as the pending owner`);
      offered.push(name);
    } catch (cause) {
      const open = Object.keys(contracts).filter((other) => !offered.includes(other));
      throw new Error(
        `Offered to ${run.newOwner}: ${offered.join(' and ') || 'none'}. ` +
          `Not offered, or not confirmed: ${open.join(' and ')}`,
        { cause }
      );
    }
  }
}

function printOwners({ newOwner, network, log }, { owners }) {
  log('\n Owners:');
  for (const [name, { owner }] of Object.entries(owners)) {
    log(`   ${`${name}:`.padEnd(27)} ${owner}${newOwner ? `, offered to ${newOwner}` : ''}`);
  }
  if (newOwner) {
    log(`\n ${newOwner} has to call acceptOwnership() on both contracts.`);
    log(' Until then the deployer stays the owner.');
  } else {
    log('\n To give both contracts to another owner, call transferOwnership(address) on each of them, or set');
    log(' NEW_OWNER_ADDRESS for the next deployment. The new owner then has to call acceptOwnership().');
  }
  if (!network.local) {
    log(`\n Next: npx hardhat run scripts/verify-agentcard.js --network ${network.name}`);
    log(' Git ignores the saved files. Enter the deployment in v1/docs/DEPLOYMENTS.md.');
  }
}

/**
 * Deploys hook, verifier and registry, the registry only after the verifier has passed checkVerifier, and offers
 * registry and hook to run.newOwner. The record is complete only if every step has succeeded.
 */
export async function deployAgentCard(run) {
  const { ethers, deployer, log } = run;
  const record = createRecord(run, 'agentcard');
  const hook = await deployContract(run, record, 'AgentCardVerifyHook');
  const verifier = await deployContract(run, record, 'Ed25519Verifier');
  await checkVerifier(ethers, verifier);
  log('    Accepts a valid signature and refuses an invalid one');

  const args = [await hook.getAddress(), await verifier.getAddress()];
  const registry = await deployContract(run, record, 'AgentCardRegistry', args);
  const configured = [await registry.verifyHook(), await registry.ed25519Verifier()];
  if (configured.join() !== args.join()) {
    throw new Error(`The registry uses ${configured.join(' and ')} instead of ${args.join(' and ')}`);
  }

  const contracts = { AgentCardRegistry: registry, AgentCardVerifyHook: hook };
  for (const [name, contract] of Object.entries(contracts)) {
    const [owner, pendingOwner] = [await contract.owner(), await contract.pendingOwner()];
    record.update({ owners: { ...record.current().owners, [name]: { owner, pendingOwner } } });
    if (owner !== deployer.address) throw new Error(`The owner of ${name} is ${owner}, not the deployer`);
  }
  if (run.newOwner) await offerOwnership(run, record, contracts);

  const result = record.finish();
  printContracts(run, 'AgentCard contracts', result);
  printOwners(run, result);
  return result;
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
