// SPDX-License-Identifier: MIT
/**
 * AgentCard deployment: AgentCardVerifyHook, Ed25519Verifier and AgentCardRegistry
 *
 * Usage:
 *   npx hardhat run scripts/deploy-agentcard.js --network <network>
 *
 * Without a network, neither from --network nor from HARDHAT_NETWORK, the script runs on the simulated network of the
 * process and saves nothing.
 *
 * Environment (.env is read as well), see scripts/lib/networks.js for the names of each network:
 *   <network>_RPC_URL                  RPC URL, required on a public network
 *   PRIVATE_KEY / MAINNET_PRIVATE_KEY  key of the deployer on a test network / on a mainnet, required there
 *   NEW_OWNER_ADDRESS                  optional; registry and hook are offered to this address, which has to accept
 *
 * On a public network, run it in a clean clone after npm ci. The commit has to be in a remote-tracking branch.
 */
import hre from 'hardhat';
import { deployAgentCard } from './lib/agentcard.js';
import { startDeployment } from './lib/deployment.js';
import { describeError } from './lib/secrets.js';

try {
  console.log(`\n AgentCard Deployment\n${'='.repeat(80)}`);
  const run = await startDeployment(hre);
  await deployAgentCard(run);
  await run.close();
} catch (error) {
  console.error(`\n Deployment failed: ${describeError(error)}`);
  process.exitCode = 1;
}
