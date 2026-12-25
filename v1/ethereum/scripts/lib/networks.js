// The networks of hardhat.config.js as the deployment scripts know them.
//
// id         name in the files of deployments/
// chainId    the chain the connection has to answer with
// rpcUrl     environment variable that holds the RPC URL
// privateKey environment variables that can hold the key of the deployer, the first one that is set counts
// apiKey     environment variable that holds the key of the block explorer
// explorer   address page of the block explorer

const ETHERSCAN_KEY = 'ETHERSCAN_API_KEY';
const testnetKey = ['PRIVATE_KEY'];
const mainnetKey = ['MAINNET_PRIVATE_KEY'];
const kaiaMainnetKey = ['MAINNET_PRIVATE_KEY', 'PRIVATE_KEY'];

const kaiaMainnet = {
  id: 'kaia-mainnet',
  chainId: 8217,
  rpcUrl: 'KAIA_RPC_URL',
  privateKey: kaiaMainnetKey,
  apiKey: 'KAIA_API_KEY',
  explorer: 'https://kaiascan.io/account/'
};

export const NETWORKS = {
  mainnet: {
    id: 'ethereum-mainnet',
    chainId: 1,
    rpcUrl: 'ETHEREUM_MAINNET_RPC_URL',
    privateKey: mainnetKey,
    apiKey: ETHERSCAN_KEY,
    explorer: 'https://etherscan.io/address/'
  },
  sepolia: {
    id: 'ethereum-sepolia',
    chainId: 11155111,
    rpcUrl: 'ETHEREUM_SEPOLIA_RPC_URL',
    privateKey: testnetKey,
    apiKey: ETHERSCAN_KEY,
    explorer: 'https://sepolia.etherscan.io/address/'
  },
  kaia: kaiaMainnet,
  cypress: kaiaMainnet,
  kairos: {
    id: 'kaia-kairos',
    chainId: 1001,
    rpcUrl: 'KAIROS_RPC_URL',
    privateKey: testnetKey,
    apiKey: 'KAIROS_API_KEY',
    explorer: 'https://kairos.kaiascan.io/account/'
  },
  bsc: {
    id: 'bsc-mainnet',
    chainId: 56,
    rpcUrl: 'BSC_MAINNET_RPC_URL',
    privateKey: mainnetKey,
    apiKey: ETHERSCAN_KEY,
    explorer: 'https://bscscan.com/address/'
  },
  bscTestnet: {
    id: 'bsc-testnet',
    chainId: 97,
    rpcUrl: 'BSC_TESTNET_RPC_URL',
    privateKey: testnetKey,
    apiKey: ETHERSCAN_KEY,
    explorer: 'https://testnet.bscscan.com/address/'
  },
  base: {
    id: 'base-mainnet',
    chainId: 8453,
    rpcUrl: 'BASE_MAINNET_RPC_URL',
    privateKey: mainnetKey,
    apiKey: ETHERSCAN_KEY,
    explorer: 'https://basescan.org/address/'
  },
  baseSepolia: {
    id: 'base-sepolia',
    chainId: 84532,
    rpcUrl: 'BASE_TESTNET_RPC_URL',
    privateKey: testnetKey,
    apiKey: ETHERSCAN_KEY,
    explorer: 'https://sepolia.basescan.org/address/'
  },
  arbitrum: {
    id: 'arbitrum-mainnet',
    chainId: 42161,
    rpcUrl: 'ARBITRUM_MAINNET_RPC_URL',
    privateKey: mainnetKey,
    apiKey: ETHERSCAN_KEY,
    explorer: 'https://arbiscan.io/address/'
  },
  arbitrumSepolia: {
    id: 'arbitrum-sepolia',
    chainId: 421614,
    rpcUrl: 'ARBITRUM_TESTNET_RPC_URL',
    privateKey: testnetKey,
    apiKey: ETHERSCAN_KEY,
    explorer: 'https://sepolia.arbiscan.io/address/'
  },
  optimism: {
    id: 'optimism-mainnet',
    chainId: 10,
    rpcUrl: 'OPTIMISM_MAINNET_RPC_URL',
    privateKey: mainnetKey,
    apiKey: ETHERSCAN_KEY,
    explorer: 'https://optimistic.etherscan.io/address/'
  },
  optimismSepolia: {
    id: 'optimism-sepolia',
    chainId: 11155420,
    rpcUrl: 'OPTIMISM_TESTNET_RPC_URL',
    privateKey: testnetKey,
    apiKey: ETHERSCAN_KEY,
    explorer: 'https://sepolia-optimism.etherscan.io/address/'
  },
  localhost: { id: 'localhost', chainId: 31337, local: true },
  // The simulated network ends with the process. "default" is its name when no --network is given.
  hardhat: { id: 'hardhat', chainId: 31337, local: true, inProcess: true },
  default: { id: 'hardhat', chainId: 31337, local: true, inProcess: true }
};

/** The entry of a network name; a name without an entry is an error, so that no record gets a wrong name. */
export function networkEntry(name) {
  if (!Object.hasOwn(NETWORKS, name)) {
    throw new Error(`Network "${name}" is not listed in scripts/lib/networks.js`);
  }
  return { name, local: false, inProcess: false, ...NETWORKS[name] };
}

/** The entry of the network that a connection uses, checked against the chain ID that the node answers. */
export async function identifyNetwork(connection) {
  const entry = networkEntry(connection.networkName);
  const chainId = BigInt(await connection.provider.request({ method: 'eth_chainId' }));
  if (chainId !== BigInt(entry.chainId)) {
    throw new Error(`Network "${entry.name}" has chain ID ${entry.chainId}, but the node answers ${chainId}`);
  }
  return entry;
}

function requireVariables(entry, groups, env) {
  const missing = groups.filter((names) => !names.some((name) => env[name])).map((names) => names.join(' or '));
  if (missing.length > 0) {
    throw new Error(`Set ${missing.join(' and ')} in the environment to use the network "${entry.name}"`);
  }
}

/** Fails, with the names only, if the RPC URL or the key of a public network is not in the environment. */
export function requireDeployEnvironment(entry, env = process.env) {
  if (!entry.local) requireVariables(entry, [[entry.rpcUrl], entry.privateKey], env);
}

/**
 * Fails, with the names only, if the RPC URL or the key of the explorer is not in the environment. The verification
 * plugin knows one key, ETHERSCAN_API_KEY; for KaiaScan it is replaced in this process, so that KaiaScan does not get
 * the key of Etherscan.
 */
export function prepareVerifyEnvironment(entry, env = process.env) {
  const ownKey = entry.apiKey !== ETHERSCAN_KEY;
  requireVariables(entry, [[entry.rpcUrl], ...(ownKey ? [] : [[ETHERSCAN_KEY]])], env);
  if (ownKey) env[ETHERSCAN_KEY] = env[entry.apiKey] || 'unnecessary';
}

export function explorerUrl(entry, address) {
  return entry.explorer ? `${entry.explorer}${address}` : undefined;
}
