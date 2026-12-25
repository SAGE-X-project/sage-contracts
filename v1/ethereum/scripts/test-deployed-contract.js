// SPDX-License-Identifier: MIT
/**
 * Registers an agent with three keys on the AgentCard contracts of a local Hardhat node and checks what the
 * contracts store. The waiting times are skipped by moving the clock of the node, so the script takes seconds and
 * runs only on a local node.
 *
 * Usage:
 *   npx hardhat run scripts/deploy-agentcard.js --network localhost
 *   npx hardhat run scripts/test-deployed-contract.js --network localhost
 */
import assert from 'node:assert/strict';
import { network } from 'hardhat';
import { keyId, newEd25519Key, newSecp256k1Key, newX25519Key } from '../test/helpers/keyProof.js';
import { loadRecord } from './lib/agentcard.js';
import { identifyNetwork } from './lib/networks.js';
import { describeError } from './lib/secrets.js';

const COMMIT_DELAY = 60;

async function moveClock(provider, seconds) {
  await provider.request({ method: 'evm_increaseTime', params: [seconds] });
  await provider.request({ method: 'evm_mine', params: [] });
}

async function checkConfiguration(ethers, registry, record) {
  assert.equal(await registry.verifyHook(), record.contracts.AgentCardVerifyHook.address, 'hook');
  assert.equal(await registry.ed25519Verifier(), record.contracts.Ed25519Verifier.address, 'Ed25519 verifier');
  console.log(` Owner: ${await registry.owner()}`);
  console.log(` Registration stake: ${ethers.formatEther(await registry.registrationStake())} ETH`);
}

async function registerAgent({ ethers, provider }, registry, account) {
  const { chainId } = await ethers.provider.getNetwork();
  const did = `did:sage:ethereum:${account.address.toLowerCase()}_${Date.now()}`;
  const keys = [newSecp256k1Key(), newEd25519Key(), newX25519Key()];
  const publicKeys = keys.map((key) => key.publicKey);
  const salt = ethers.hexlify(ethers.randomBytes(32));
  const commitment = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ['string', 'bytes[]', 'address', 'bytes32', 'uint256'],
      [did, publicKeys, account.address, salt, chainId]
    )
  );

  const stake = await registry.registrationStake();
  await (await registry.connect(account).commitRegistration(commitment, { value: stake })).wait();
  assert.equal(await registry.commitmentDeposits(account.address), stake, 'deposit');
  await moveClock(provider, COMMIT_DELAY);

  const params = {
    did,
    name: 'Test Agent',
    description: 'Agent of scripts/test-deployed-contract.js',
    endpoint: 'https://agent.example.com',
    capabilities: '["authentication","encryption"]',
    keys: publicKeys,
    keyTypes: keys.map((key) => key.type),
    signatures: keys.map((key) => key.proof ?? key.prove(did)),
    salt
  };
  const receipt = await (await registry.connect(account).registerAgentWithParams(params)).wait();
  console.log(` Registered ${did}, gas used: ${receipt.gasUsed}`);
  return { did, keys, stake };
}

async function checkAgent(registry, account, { did, keys, stake }) {
  const agentId = await registry.didToAgentId(did);
  const agent = await registry.getAgentByDID(did);
  assert.equal(agent.did, did, 'DID');
  assert.equal(agent.owner, account.address, 'owner');
  assert.equal(agent.active, false, 'inactive before the activation');
  assert.equal(agent.kemPublicKey, keys[2].publicKey, 'X25519 key');
  assert.deepEqual([...agent.keyHashes], keys.map((key) => keyId(agentId, key.type, key.publicKey)), 'key hashes');
  for (const [index, key] of keys.entries()) {
    const stored = await registry.getKey(agent.keyHashes[index]);
    assert.equal(stored.keyData, key.publicKey, `key ${index}`);
    assert.equal(Number(stored.keyType), key.type, `type of key ${index}`);
    assert.equal(stored.verified, true, `state of key ${index}`);
  }
  assert.equal(await registry.agentStakes(agentId), stake, 'stake');
  assert.equal(await registry.commitmentDeposits(account.address), 0n, 'deposit after the registration');
  console.log(` Stored: ${agent.keyHashes.length} keys, registered at ${new Date(Number(agent.registeredAt) * 1000).toISOString()}`);
  return agentId;
}

async function checkActivation({ provider }, registry, account, agentId, did) {
  await moveClock(provider, Number(await registry.activationDelay()));
  await (await registry.connect(account).activateAgent(agentId)).wait();
  assert.equal(await registry.isAgentActive(did), true, 'active after the activation');
  const resolved = await registry.resolveAgent(did);
  assert.equal(resolved.agentAddress, account.address, 'address of the resolved agent');
  console.log(' Activated and resolved by its DID');
}

async function main() {
  console.log('\n Test of the deployed AgentCard contracts\n');
  const connection = await network.create();
  const entry = await identifyNetwork(connection);
  if (!entry.local || entry.inProcess) throw new Error('This script needs a local node: --network localhost');

  const { ethers } = connection;
  const record = loadRecord(entry);
  const registry = await ethers.getContractAt('AgentCardRegistry', record.contracts.AgentCardRegistry.address);
  const [, account] = await ethers.getSigners();

  await checkConfiguration(ethers, registry, record);
  const agent = await registerAgent(connection, registry, account);
  const agentId = await checkAgent(registry, account, agent);
  await checkActivation(connection, registry, account, agentId, agent.did);
  console.log('\n All checks passed.\n');
  await connection.close();
}

try {
  await main();
} catch (error) {
  console.error(`\n Test failed: ${describeError(error)}`);
  process.exitCode = 1;
}
