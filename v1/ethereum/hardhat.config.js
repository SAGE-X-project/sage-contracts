import hardhatEthers from "@nomicfoundation/hardhat-ethers";
import hardhatToolbox from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import dotenv from "dotenv";
import { configVariable } from "hardhat/config";

dotenv.config();

// ============================================
// CONFIGURATION VALIDATION
// ============================================

// Helper function to validate environment variables
function getEnvVariable(key, defaultValue) {
  const value = process.env[key];
  if (!value && !defaultValue) {
    console.warn(`  Warning: ${key} is not set in environment variables`);
  }
  return value || defaultValue || "";
}

// Parse gas settings
const parseGasPrice = (envKey, defaultGwei) => {
  const gweiValue = getEnvVariable(envKey, defaultGwei);
  return gweiValue ? parseInt(gweiValue) * 1000000000 : undefined;
};

// Gas limit of a transaction: estimated by the node unless GAS_LIMIT fixes it
const gasLimit = () => (process.env.GAS_LIMIT ? parseInt(process.env.GAS_LIMIT) : "auto");

// Parse integer settings
const parseIntSetting = (envKey, defaultValue) => {
  return parseInt(getEnvVariable(envKey, defaultValue.toString()));
};

// ============================================
// NETWORK CONFIGURATION
// ============================================

const networks = {
  // Local Development Networks
  hardhat: {
    type: "edr-simulated",
    chainId: 31337,
    blockGasLimit: 30000000, // 30M gas limit for complex governance operations
    mining: {
      auto: true,
      interval: 0
    },
    allowBlocksWithSameTimestamp: true
  },

  localhost: {
    type: "http",
    url: getEnvVariable("LOCALHOST_RPC_URL", "http://127.0.0.1:8545"),
    chainId: 31337,
    timeout: 60000
  },

  // Kaia Testnet (Kairos)
  kairos: {
    type: "http",
    url: getEnvVariable("KAIROS_RPC_URL", "https://public-en-kairos.node.kaia.io"),
    chainId: 1001,
    accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    gasPrice: parseGasPrice("GAS_PRICE_GWEI", "250"),
    gas: gasLimit(),
    timeout: 60000,
    confirmations: 2
  },

  // Kaia Mainnet (Cypress)
  kaia: {
    type: "http",
    url: getEnvVariable("KAIA_RPC_URL", "https://public-en.node.kaia.io"),
    chainId: 8217,
    accounts: process.env.MAINNET_PRIVATE_KEY
      ? [process.env.MAINNET_PRIVATE_KEY]
      : (process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : []),
    gasPrice: parseGasPrice("GAS_PRICE_GWEI", "250"),
    gas: gasLimit(),
    timeout: 60000,
    confirmations: 2
  },

  // Alias for Kaia Mainnet
  cypress: {
    type: "http",
    url: getEnvVariable("KAIA_RPC_URL", "https://public-en.node.kaia.io"),
    chainId: 8217,
    accounts: process.env.MAINNET_PRIVATE_KEY
      ? [process.env.MAINNET_PRIVATE_KEY]
      : (process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : []),
    gasPrice: parseGasPrice("GAS_PRICE_GWEI", "250"),
    gas: gasLimit(),
    timeout: 60000,
    confirmations: 2
  },

  // Ethereum Mainnet
  mainnet: {
    type: "http",
    url: getEnvVariable("ETHEREUM_MAINNET_RPC_URL", "https://eth.llamarpc.com"),
    chainId: 1,
    accounts: process.env.MAINNET_PRIVATE_KEY
      ? [process.env.MAINNET_PRIVATE_KEY]
      : [],
    gasPrice: "auto",
    gas: "auto",
    timeout: 60000,
    confirmations: 2
  },

  // Ethereum Sepolia Testnet
  sepolia: {
    type: "http",
    url: getEnvVariable("ETHEREUM_SEPOLIA_RPC_URL", "https://ethereum-sepolia-rpc.publicnode.com"),
    chainId: 11155111,
    accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    gasPrice: "auto",
    gas: "auto",
    timeout: 60000,
    confirmations: 2
  },

  // BSC Mainnet
  bsc: {
    type: "http",
    url: getEnvVariable("BSC_MAINNET_RPC_URL", "https://bsc-dataseed1.binance.org"),
    chainId: 56,
    accounts: process.env.MAINNET_PRIVATE_KEY
      ? [process.env.MAINNET_PRIVATE_KEY]
      : [],
    gasPrice: parseGasPrice("BSC_GAS_PRICE_GWEI", "3"),
    timeout: 60000,
    confirmations: 2
  },

  // BSC Testnet
  bscTestnet: {
    type: "http",
    url: getEnvVariable("BSC_TESTNET_RPC_URL", "https://data-seed-prebsc-1-s1.binance.org:8545"),
    chainId: 97,
    accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    gasPrice: parseGasPrice("BSC_GAS_PRICE_GWEI", "10"),
    timeout: 60000,
    confirmations: 2
  },

  // Base Mainnet
  base: {
    type: "http",
    url: getEnvVariable("BASE_MAINNET_RPC_URL", "https://mainnet.base.org"),
    chainId: 8453,
    accounts: process.env.MAINNET_PRIVATE_KEY
      ? [process.env.MAINNET_PRIVATE_KEY]
      : [],
    gasPrice: "auto",
    timeout: 60000,
    confirmations: 2
  },

  // Base Sepolia Testnet
  baseSepolia: {
    type: "http",
    url: getEnvVariable("BASE_TESTNET_RPC_URL", "https://sepolia.base.org"),
    chainId: 84532,
    accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    gasPrice: "auto",
    timeout: 60000,
    confirmations: 2
  },

  // Arbitrum One
  arbitrum: {
    type: "http",
    url: getEnvVariable("ARBITRUM_MAINNET_RPC_URL", "https://arb1.arbitrum.io/rpc"),
    chainId: 42161,
    accounts: process.env.MAINNET_PRIVATE_KEY
      ? [process.env.MAINNET_PRIVATE_KEY]
      : [],
    gasPrice: "auto",
    timeout: 60000,
    confirmations: 2
  },

  // Arbitrum Sepolia
  arbitrumSepolia: {
    type: "http",
    url: getEnvVariable("ARBITRUM_TESTNET_RPC_URL", "https://sepolia-rollup.arbitrum.io/rpc"),
    chainId: 421614,
    accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    gasPrice: "auto",
    timeout: 60000,
    confirmations: 2
  },

  // Optimism Mainnet
  optimism: {
    type: "http",
    url: getEnvVariable("OPTIMISM_MAINNET_RPC_URL", "https://mainnet.optimism.io"),
    chainId: 10,
    accounts: process.env.MAINNET_PRIVATE_KEY
      ? [process.env.MAINNET_PRIVATE_KEY]
      : [],
    gasPrice: "auto",
    timeout: 60000,
    confirmations: 2
  },

  // Optimism Sepolia
  optimismSepolia: {
    type: "http",
    url: getEnvVariable("OPTIMISM_TESTNET_RPC_URL", "https://sepolia.optimism.io"),
    chainId: 11155420,
    accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    gasPrice: "auto",
    timeout: 60000,
    confirmations: 2
  }
};

// ============================================
// SOLIDITY COMPILER CONFIGURATION
// ============================================

// Adjust optimizer runs for coverage to handle deep stacks
const optimizerRuns = process.env.COVERAGE
  ? 800  // Higher runs for coverage to reduce stack depth
  : parseIntSetting("OPTIMIZER_RUNS", 200);

// viaIR setting: Enable only when needed to avoid verification issues
// Note: viaIR can cause Etherscan/block explorer verification failures
// Enable with VIA_IR=true environment variable if you need it for stack depth issues
const useViaIR = process.env.VIA_IR === "true" || process.env.COVERAGE === "true";

const solidityConfig = {
  version: "0.8.20",
  settings: {
    optimizer: {
      enabled: true,
      runs: optimizerRuns,
      details: {
        yul: true,
        yulDetails: {
          stackAllocation: true,
          optimizerSteps: "dhfoDgvulfnTUtnIf"
        }
      }
    },
    viaIR: useViaIR,  // Conditional: only enable when explicitly needed
    evmVersion: "shanghai",
    metadata: {
      bytecodeHash: "ipfs",
      appendCBOR: true
    },
    outputSelection: {
      "*": {
        "*": [
          "abi",
          "evm.bytecode",
          "evm.deployedBytecode",
          "evm.methodIdentifiers",
          "metadata"
        ],
        "": ["ast"]
      }
    }
  },
  // Exclude deprecated contracts and tests from compilation
  exclude: [
    "contracts/**/deprecated/**",
    "contracts/**/archive/**",
    "test/**/deprecated/**"
  ]
};

const buildProfile = {
  compilers: [{ version: solidityConfig.version, settings: solidityConfig.settings }],
  // The vendored curve arithmetic has blocks that the IR pipeline cannot place on the stack.
  overrides: Object.fromEntries(
    [
      "contracts/crypto/Ed25519Verifier.sol",
      "contracts/test/Ed25519VerifierHarness.sol",
      "contracts/vendor/scl/src/lib/libSCL_EIP6565.sol"
    ].map((file) => [
      file,
      { version: solidityConfig.version, settings: { ...solidityConfig.settings, viaIR: false } }
    ])
  ),
  exclude: solidityConfig.exclude
};

// The verification builds with the profile "production". Hardhat derives that one without the settings above, and the
// bytecode would not be the deployed one, so both profiles are given.
const compilerProfiles = { profiles: { default: buildProfile, production: buildProfile } };

// ============================================
// ETHERSCAN/EXPLORER CONFIGURATION
// ============================================

// One key for all explorers of Etherscan, read when a verification needs it
const verifyConfig = {
  etherscan: { apiKey: configVariable("ETHERSCAN_API_KEY") },
  sourcify: { enabled: process.env.SOURCIFY_ENABLED !== "false" }
};

// Hardhat knows the explorers of the other networks
const chainDescriptors = {
  1001: {
    name: "Kaia Kairos",
    blockExplorers: {
      etherscan: {
        name: "KaiaScan",
        url: "https://kairos.kaiascan.io",
        apiUrl: "https://kairos-api.kaiascan.io/hardhat-verify"
      }
    }
  },
  8217: {
    name: "Kaia",
    blockExplorers: {
      etherscan: {
        name: "KaiaScan",
        url: "https://kaiascan.io",
        apiUrl: "https://api.kaiascan.io/api"
      }
    }
  }
};

// ============================================
// GAS REPORTER CONFIGURATION
// ============================================

const gasReporterConfig = {
  enabled: process.env.REPORT_GAS === "true",
  currency: "USD",
  gasPrice: 250,  // in gwei for Kaia
  coinmarketcap: process.env.COINMARKETCAP_API_KEY,
  excludeContracts: [],
  src: "./contracts",
  outputFile: process.env.GAS_REPORT_FILE
};

// ============================================
// MAIN CONFIGURATION EXPORT
// ============================================

const config = {
  plugins: [hardhatEthers, hardhatToolbox],

  defaultNetwork: "hardhat",

  solidity: compilerProfiles,

  networks: networks,

  // Source verification on block explorers
  verify: verifyConfig,
  chainDescriptors,

  // Gas reporting
  gasReporter: gasReporterConfig,

  // Path configuration
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
    scripts: "./scripts"
  },

  // Test configuration
  mocha: {
    timeout: parseIntSetting("TEST_TIMEOUT", 60000),
    reporter: getEnvVariable("TEST_REPORTER", "spec")
  },

  // TypeChain configuration
  typechain: {
    outDir: "typechain-types",
    target: "ethers-v6",
    alwaysGenerateOverloads: false,
    externalArtifacts: ["externalArtifacts/*.json"],
    dontOverrideCompile: false
  }
};

// ============================================
// CONFIGURATION VALIDATION
// ============================================

// Validate critical configuration on startup
if (!process.env.PRIVATE_KEY && !process.env.TEST_MNEMONIC) {
  console.log("\n Configuration Status:");
  console.log("   No private key configured - using Hardhat default accounts");
  console.log("   Set PRIVATE_KEY in .env for testnet/mainnet deployment\n");
}

// Display active network configuration
const activeNetwork = process.env.HARDHAT_NETWORK || "hardhat";
if (activeNetwork !== "hardhat") {
  console.log(`\n Active Network: ${activeNetwork}`);
  if (networks[activeNetwork]) {
    console.log(`   Chain ID: ${networks[activeNetwork].chainId}\n`);
  }
}

export default config;
