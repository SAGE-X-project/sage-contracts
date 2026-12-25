// SPDX-License-Identifier: MIT
/**
 * Source verification of the latest AgentCard deployment on the block explorer of the network
 *
 * Usage:
 *   npx hardhat run scripts/verify-agentcard.js --network <network>
 *
 * Reads deployments/<network>-latest.json, the latest complete record of scripts/deploy-agentcard.js or
 * scripts/deploy-all-contracts.js. Run it in a clean clone of the commit that the record names, after npm ci: the script
 * compiles all contracts again and stops if the compiler input is not the one of the deployment.
 *
 * Environment (.env is read as well), see scripts/lib/networks.js for the names of each network:
 *   <network>_RPC_URL   RPC URL
 *   ETHERSCAN_API_KEY   one key for all explorers of Etherscan; KaiaScan reads KAIA_API_KEY or KAIROS_API_KEY
 */
import hre from 'hardhat';
import { verifyContract } from '@nomicfoundation/hardhat-verify/verify';
import { verificationPlan, verifyContracts } from './lib/agentcard.js';
import { rebuild, requireSameBuild } from './lib/build.js';
import { explorerUrl, identifyNetwork, networkEntry, prepareVerifyEnvironment } from './lib/networks.js';
import { loadRecord, saveRecord } from './lib/records.js';
import { describeError } from './lib/secrets.js';

async function main() {
  console.log(`\n AgentCard Contract Verification\n${'='.repeat(80)}`);
  const selected = networkEntry(hre.globalOptions.network ?? 'default');
  if (selected.local) {
    console.log(` "${selected.name}" is a local network and has no block explorer. Nothing to verify.`);
    return;
  }
  // The checks that need no node come first
  const record = loadRecord(selected);
  const plan = verificationPlan(selected, record);
  prepareVerifyEnvironment(selected);
  console.log(` Network: ${selected.name} (${selected.id}, chain ID ${selected.chainId})`);
  console.log(` Deployed at: ${record.deployedAt}, commit ${record.source.commit}`);
  console.log(' Compiling all contracts again...');
  await rebuild(hre);
  await requireSameBuild(hre, record);

  const connection = await hre.network.create();
  await identifyNetwork(connection);
  await connection.close();

  const result = await verifyContracts(record, plan, (args) => verifyContract(args, hre), console.log);
  saveRecord(result);

  console.log('\n Summary:');
  for (const [name, { address, verified }] of Object.entries(result.contracts)) {
    console.log(`   ${`${name}:`.padEnd(21)} ${verified ? 'verified' : 'NOT verified'}  ${explorerUrl(selected, address)}`);
  }
  if (Object.values(result.contracts).some(({ verified }) => !verified)) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(`\n Verification failed: ${describeError(error)}`);
  process.exitCode = 1;
}
