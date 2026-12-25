/**
 * Deployment of the ERC-8004 registries that stand alone: ERC8004ValidationRegistry, ERC8004ReputationRegistry and
 * ERC8004IdentityRegistry
 *
 * Usage:
 *   npx hardhat run scripts/deploy-erc8004.js --network <network>
 *
 * Environment and conditions are those of scripts/deploy-agentcard.js; NEW_OWNER_ADDRESS has no effect here.
 */
import hre from 'hardhat';
import { startDeployment } from './lib/deployment.js';
import { deployErc8004 } from './lib/erc8004.js';
import { describeError } from './lib/secrets.js';

try {
  console.log(`\n ERC-8004 Deployment\n${'='.repeat(80)}`);
  const run = await startDeployment(hre);
  await deployErc8004(run);
  await run.close();
} catch (error) {
  console.error(`\n Deployment failed: ${describeError(error)}`);
  process.exitCode = 1;
}
