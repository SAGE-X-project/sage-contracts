// SPDX-License-Identifier: MIT
/**
 * Source verification of the latest AgentCard deployment on the block explorer of the network
 *
 * Usage:
 *   npx hardhat run scripts/verify-agentcard.js --network <network>
 *
 * Reads deployments/<network>-latest.json, which scripts/deploy-agentcard.js writes. Run it from the commit that the
 * record names, with the same compiler settings.
 *
 * Environment (.env is read as well), see scripts/lib/networks.js for the names of each network:
 *   <network>_RPC_URL   RPC URL
 *   ETHERSCAN_API_KEY   one key for all explorers of Etherscan; KaiaScan reads KAIA_API_KEY or KAIROS_API_KEY
 */
import hre from 'hardhat';
import { verifyContract } from '@nomicfoundation/hardhat-verify/verify';
import {
  compilerSettings,
  loadRecord,
  saveRecord,
  sourceCommit,
  verificationPlan,
  verifyContracts
} from './lib/agentcard.js';
import { explorerUrl, identifyNetwork, networkEntry, prepareVerifyEnvironment } from './lib/networks.js';
import { describeError } from './lib/secrets.js';

function warnAboutSources(record) {
  const source = sourceCommit();
  if (record.source?.commit !== source.commit || source.modified) {
    console.log(`\n The record names commit ${record.source?.commit ?? 'unknown'}; the sources here differ from it or`);
    console.log(' cannot be compared. The verification fails if the bytecode is another one.');
  }
  if (JSON.stringify(record.compiler) !== JSON.stringify(compilerSettings(hre.config))) {
    console.log('\n The record names other compiler settings than the ones used here.');
  }
}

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
  console.log(` Deployed at: ${record.deployedAt}`);
  warnAboutSources(record);

  const connection = await hre.network.create();
  await identifyNetwork(connection);
  await connection.close();

  const result = await verifyContracts(record, plan, (args) => verifyContract(args, hre), console.log);
  saveRecord(selected, result);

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
