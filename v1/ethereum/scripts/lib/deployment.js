// What all deployment scripts share: the checks before a run, and transactions that leave a record.

import { describeBuild, isCodeOfBuild, rebuild, requirePublishedSources, sourceCommit } from './build.js';
import { explorerUrl, identifyNetwork, networkEntry, requireDeployEnvironment } from './networks.js';
import { DEPLOYMENTS_DIR, requireNoIncompleteRecord } from './records.js';

/** The address that becomes the owner, or undefined if none is given. */
export function parseNewOwner(ethers, value, deployer) {
  if (!value) return undefined;
  if (!ethers.isAddress(value)) throw new Error('NEW_OWNER_ADDRESS is not an address');
  const address = ethers.getAddress(value);
  if (address === ethers.ZeroAddress) throw new Error('NEW_OWNER_ADDRESS is the zero address');
  return address === deployer ? undefined : address;
}

/** Checks everything that can be checked before the first transaction and returns what the run needs. */
export async function startDeployment(hre, options = {}) {
  const {
    networkName = hre.globalOptions.network ?? 'default',
    connect = () => hre.network.create(),
    env = process.env,
    dir = DEPLOYMENTS_DIR,
    source = sourceCommit(),
    log = console.log
  } = options;
  // The checks that need no node come first
  const selected = networkEntry(networkName);
  requireDeployEnvironment(selected, env);
  requirePublishedSources(selected, source);
  requireNoIncompleteRecord(selected, dir);
  if (!selected.local) {
    log(' Compiling all contracts again...');
    await rebuild(hre);
  }

  const connection = await connect();
  const { ethers } = connection;
  const network = await identifyNetwork(connection);
  const [deployer] = await ethers.getSigners();
  const newOwner = parseNewOwner(ethers, env.NEW_OWNER_ADDRESS, deployer.address);
  const balance = await ethers.provider.getBalance(deployer.address);
  log(` Network: ${network.name} (${network.id}, chain ID ${network.chainId})`);
  log(` Commit: ${source.commit ?? 'unknown'}${source.modified ? ' (modified)' : ''}`);
  log(` Deployer: ${deployer.address}, balance ${ethers.formatEther(balance)}`);
  if (balance === 0n) throw new Error('The deployer has no balance');

  // Counted here, because a node behind a load balancer can answer with an old value after a transaction
  let nonce = await deployer.getNonce('pending');
  return {
    hre, ethers, network, deployer, newOwner, source, dir, log,
    confirmations: network.local ? 1 : 2,
    nextNonce: () => nonce++,
    close: () => connection.close()
  };
}

/**
 * Sends one transaction and waits for it. beforeSending gets the nonce and afterSending the hash, both before the
 * next request to the node, because every request can fail.
 */
export async function sendTransaction(run, { to, data }, { beforeSending, afterSending } = {}) {
  const { ethers, deployer, confirmations, nextNonce } = run;
  const request = { from: deployer.address, to, data };
  // Estimated here, because a fixed limit in the network configuration can be too low for the registry
  const gas = ((await ethers.provider.estimateGas(request)) * 12n) / 10n;
  const nonce = nextNonce();
  beforeSending?.(nonce);
  const hash = await ethers.provider.send('eth_sendTransaction', [
    { ...request, gas: ethers.toQuantity(gas), nonce: ethers.toQuantity(nonce) }
  ]);
  afterSending?.(hash);
  const receipt = await ethers.provider.waitForTransaction(hash, confirmations);
  if (receipt.status !== 1) throw new Error(`Transaction ${hash} failed`);
  return receipt;
}

/** Deploys a contract. The record names its address before the transaction is sent. */
export async function deployContract(run, record, name, constructorArgs = []) {
  const { hre, ethers, deployer, log } = run;
  log(`\n Deploying ${name}...`);
  const artifact = await hre.artifacts.readArtifact(name);
  const build = await describeBuild(hre, artifact);
  const factory = await ethers.getContractFactoryFromArtifact(artifact);
  const { data } = await factory.getDeployTransaction(...constructorArgs);

  let address;
  const { contractAddress, blockNumber, gasUsed } = await sendTransaction(run, { data }, {
    beforeSending(nonce) {
      address = ethers.getCreateAddress({ from: deployer.address, nonce });
      const entry = { address, deployer: deployer.address, nonce, constructorArgs, build, verified: false };
      record.updateContract(name, entry);
      log(`    Address: ${address}, nonce ${nonce}`);
    },
    afterSending(transactionHash) {
      record.updateContract(name, { transactionHash });
      log(`    Tx: ${transactionHash}`);
    }
  });
  record.updateContract(name, { blockNumber, gasUsed: gasUsed.toString() });
  log(`    Block: ${blockNumber}, gas used: ${gasUsed}`);

  if (contractAddress !== address) throw new Error(`${name} is at ${contractAddress} instead of ${address}`);
  if (!isCodeOfBuild(artifact, await ethers.provider.getCode(address))) {
    throw new Error(`The code of ${name} at ${address} is not the one of this build`);
  }
  return ethers.getContractAt(artifact.abi, address, deployer);
}

export function printContracts({ network, log }, title, { contracts }) {
  log(`\n ${title}:`);
  for (const [name, { address }] of Object.entries(contracts)) {
    log(`   ${`${name}:`.padEnd(27)} ${address}`);
    if (network.explorer) log(`   ${''.padEnd(27)} ${explorerUrl(network, address)}`);
  }
  const gasUsed = Object.values(contracts).reduce((sum, entry) => sum + BigInt(entry.gasUsed), 0n);
  log(`   ${'Gas used:'.padEnd(27)} ${gasUsed}`);
}
