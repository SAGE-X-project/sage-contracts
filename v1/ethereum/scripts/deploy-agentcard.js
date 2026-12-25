// SPDX-License-Identifier: MIT
/**
 * AgentCard deployment: AgentCardVerifyHook, Ed25519Verifier and AgentCardRegistry
 *
 * Usage:
 *   npx hardhat run scripts/deploy-agentcard.js --network <network>
 *
 * Without --network the script runs on the simulated network of the process and saves nothing.
 *
 * Environment (.env is read as well), see scripts/lib/networks.js for the names of each network:
 *   <network>_RPC_URL                  RPC URL, required on a public network
 *   PRIVATE_KEY / MAINNET_PRIVATE_KEY  key of the deployer, required on a public network
 *   NEW_OWNER_ADDRESS                  optional; registry and hook are offered to this address, which has to accept
 *
 * The registry cannot be changed after the deployment. It is deployed only if the node answers with the chain ID of the
 * network, if the Ed25519 verifier passes a check and, on a public network, if the sources are committed.
 */
import hre from 'hardhat';
import {
  compilerSettings,
  deployAgentCard,
  offerOwnership,
  parseNewOwner,
  readOwners,
  requireCommittedSources,
  saveRecord,
  sourceCommit
} from './lib/agentcard.js';
import { explorerUrl, identifyNetwork, networkEntry, requireDeployEnvironment } from './lib/networks.js';
import { describeError } from './lib/secrets.js';

const LINE = '='.repeat(80);

function printOwners(owners) {
  console.log('\n Owners:');
  for (const [name, { owner, pendingOwner }] of Object.entries(owners)) {
    const offer = /^0x0+$/.test(pendingOwner) ? '' : `, offered to ${pendingOwner}`;
    console.log(`   ${`${name}:`.padEnd(21)} ${owner}${offer}`);
  }
}

function printSummary(network, record) {
  console.log(`\n${LINE}\n Deployment Complete!\n${LINE}\n\n Summary:`);
  console.log(`   Network:              ${record.network}`);
  console.log(`   Chain ID:             ${record.chainId}`);
  console.log(`   Commit:               ${record.source.commit ?? 'unknown'}${record.source.modified ? ' (modified)' : ''}`);
  for (const [name, { address }] of Object.entries(record.contracts)) {
    console.log(`   ${`${name}:`.padEnd(21)} ${address}`);
    if (network.explorer) console.log(`   ${''.padEnd(21)} ${explorerUrl(network, address)}`);
  }
  const gasUsed = Object.values(record.contracts).reduce((sum, entry) => sum + BigInt(entry.gasUsed), 0n);
  console.log(`   Total Gas Used:       ${gasUsed}`);
}

function save(network, record) {
  if (network.inProcess) return;
  const files = saveRecord(network, record);
  console.log(`\n Saved: ${files.map((file) => `deployments/${file}`).join(', ')}`);
}

async function main() {
  console.log(`\n AgentCard Deployment\n${LINE}`);
  // The checks that need no node come first
  const source = sourceCommit();
  const selected = networkEntry(hre.globalOptions.network ?? 'default');
  requireDeployEnvironment(selected);
  requireCommittedSources(selected, source);

  const connection = await hre.network.create();
  const { ethers } = connection;
  const network = await identifyNetwork(connection);
  const [deployer] = await ethers.getSigners();
  const newOwner = parseNewOwner(ethers, process.env.NEW_OWNER_ADDRESS, deployer.address);
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(` Network: ${network.name} (${network.id}, chain ID ${network.chainId})`);
  console.log(` Deployer: ${deployer.address}, balance ${ethers.formatEther(balance)}`);
  if (balance === 0n) throw new Error('The deployer has no balance');

  const confirmations = network.local ? 1 : 2;
  const { contracts, entries } = await deployAgentCard(ethers, { confirmations, log: console.log });
  const timestamp = Date.now();
  const record = {
    network: network.id,
    chainId: String(network.chainId),
    timestamp,
    deployedAt: new Date(timestamp).toISOString(),
    source,
    compiler: compilerSettings(hre.config),
    contracts: entries,
    owners: await readOwners(contracts)
  };
  // Saved before the transfer, so that a failure there does not lose the addresses
  save(network, record);
  printSummary(network, record);

  if (newOwner) {
    await offerOwnership(contracts, newOwner, { confirmations });
    const owners = await readOwners(contracts);
    save(network, { ...record, owners });
    printOwners(owners);
    console.log(`\n ${newOwner} has to call acceptOwnership() on both contracts.`);
    console.log(' Until then the deployer stays the owner.');
  } else {
    printOwners(record.owners);
    console.log('\n To give both contracts to another owner, call transferOwnership(address) on each of them, or set');
    console.log(' NEW_OWNER_ADDRESS for the next deployment. The new owner then has to call acceptOwnership().');
  }

  if (!network.local) {
    console.log(`\n Next: npx hardhat run scripts/verify-agentcard.js --network ${network.name}`);
    console.log(' Git ignores the saved files. Enter the deployment in v1/docs/DEPLOYMENTS.md.');
  }
  await connection.close();
}

try {
  await main();
} catch (error) {
  console.error(`\n Deployment failed: ${describeError(error)}`);
  process.exitCode = 1;
}
