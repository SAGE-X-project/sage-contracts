/**
 * Deployment of all contracts, in this order:
 *   1. AgentCard: the same steps and the same record as scripts/deploy-agentcard.js
 *   2. ERC-8004 registries: the same as scripts/deploy-erc8004.js
 *   3. Governance: SimpleMultiSig and TEEKeyRegistry
 *
 * Usage:
 *   npx hardhat run scripts/deploy-all-contracts.js --network <network>
 *
 * Environment and conditions are those of scripts/deploy-agentcard.js. NEW_OWNER_ADDRESS gets an offer for
 * AgentCardRegistry and AgentCardVerifyHook only; the deployer owns the other contracts.
 */
import hre from 'hardhat';
import { deployAgentCard } from './lib/agentcard.js';
import { deployContract, printContracts, startDeployment } from './lib/deployment.js';
import { deployErc8004 } from './lib/erc8004.js';
import { createRecord } from './lib/records.js';
import { describeError } from './lib/secrets.js';

async function deployGovernance(run) {
  const record = createRecord(run, 'governance');
  await deployContract(run, record, 'SimpleMultiSig', [[run.deployer.address], 1]);
  await deployContract(run, record, 'TEEKeyRegistry');
  printContracts(run, 'Governance contracts', record.finish());
}

try {
  console.log(`\n SAGE Deployment of All Contracts\n${'='.repeat(80)}`);
  const run = await startDeployment(hre);
  await deployAgentCard(run);
  await deployErc8004(run);
  await deployGovernance(run);
  await run.close();
} catch (error) {
  console.error(`\n Deployment failed: ${describeError(error)}`);
  process.exitCode = 1;
}
