# SAGE AgentCard Contracts

## Overview

This directory contains the AgentCard smart contracts for SAGE (Secure Agent Guarantee Engine) - a multi-chain EVM implementation for decentralized AI agent identity management with ERC-8004 compliance.

**Current Version**: V4.1 (AgentCard Architecture)

### Key Features

- **ERC-8004 Compliant**: Full implementation of ERC-8004 Identity Registry standard
- **Multi-Chain Support**: Deployable on 12 EVM-compatible networks
- **Multi-Key Architecture**: Support for ECDSA, Ed25519, and X25519 keys
- **Commit-Reveal Pattern**: Front-running protection for agent registration
- **Testing**: Unit, integration, access and stake tests; see [Test Coverage](#test-coverage)

## Architecture

### Contracts

```
contracts/
├── AgentCardRegistry.sol      # Main registry with ERC-8004 integration
├── AgentCardStorage.sol       # Storage layer for agent data
├── AgentCardVerifyHook.sol    # DID and key validation hook
├── erc-8004/                  # ERC-8004 standard interfaces
│   └── interfaces/
│       └── IERC8004IdentityRegistry.sol
├── governance/                # Governance contracts
│   ├── SimpleMultiSig.sol     # Multi-signature governance
│   ├── TimelockController.sol # Time-locked execution
│   └── TEEKeyRegistry.sol     # TEE key management
└── deprecated/                # Legacy contracts (DO NOT USE)
```

### AgentCardRegistry

The core contract that implements both SAGE-specific functionality and ERC-8004 standard interface:

- **Commit-Reveal Registration**: Two-phase registration to prevent front-running
- **Multi-Key Support**: Up to 10 keys per agent (ECDSA, Ed25519, X25519)
- **Key Management**: Add, revoke, and rotate keys
- **Agent Lifecycle**: Activation, updates, and deactivation. Anyone can complete the first activation after the
  delay; after a deactivation only the owner or an approved operator can activate the agent
- **Deposit and Stake**: The ether sent with a commitment becomes the stake of the agent. The account that paid gets it
  back with `withdrawDeposit` before the registration, or with `closeAgent` from an inactive agent 30 days or more after
  the registration. `closeAgent` ends the agent for good; nobody can change or activate it afterwards. A deactivation
  moves no ether and can be undone. An account that cannot receive ether loses its deposit and its stake
- **Security Features**: Pausable, reentrancy protection, two-step ownership. A pause stops commitments,
  registrations, activations, agent updates and new keys, but not `revokeKey`, deactivations, operator approvals and
  returns of ether

### AgentCardVerifyHook

The registry asks this hook before a registration. The hook refuses

- a DID that is not in the canonical form `did:sage:ethereum:{identifier}`, with an identifier in the grammar of
  chapter 06 section 1 and at most 256 bytes
- an address on its blacklist
- a key that its records hold for another owner
- an address with 24 recorded registrations on the same day, unless the address is on its whitelist

Only the owner of the hook writes the lists and the records (`markKeyUsed`). The registry does not write to the hook, so
without an entry of its owner the last two checks refuse nobody. The hook does not check keys otherwise: the registry checks
their type, length and proof, refuses used keys and limits the commitments of an account to 24 a day. The owner of the
registry can replace the hook with `setVerifyHook`.

## Supported Networks

### Production Mainnets (6)

| Network | Chain ID | RPC Configuration | Explorer |
|---------|----------|-------------------|----------|
| Ethereum Mainnet | 1 | `ETHEREUM_MAINNET_RPC_URL` | etherscan.io |
| Kaia Mainnet (Cypress) | 8217 | `KAIA_RPC_URL` | kaiascan.io |
| BSC Mainnet | 56 | `BSC_MAINNET_RPC_URL` | bscscan.com |
| Base Mainnet | 8453 | `BASE_MAINNET_RPC_URL` | basescan.org |
| Arbitrum One | 42161 | `ARBITRUM_MAINNET_RPC_URL` | arbiscan.io |
| Optimism Mainnet | 10 | `OPTIMISM_MAINNET_RPC_URL` | optimistic.etherscan.io |

### Testnets (6)

| Network | Chain ID | RPC Configuration | Explorer |
|---------|----------|-------------------|----------|
| Ethereum Sepolia | 11155111 | `ETHEREUM_SEPOLIA_RPC_URL` | sepolia.etherscan.io |
| Kaia Kairos | 1001 | `KAIROS_RPC_URL` | kairos.kaiascan.io |
| BSC Testnet | 97 | `BSC_TESTNET_RPC_URL` | testnet.bscscan.com |
| Base Sepolia | 84532 | `BASE_TESTNET_RPC_URL` | sepolia.basescan.org |
| Arbitrum Sepolia | 421614 | `ARBITRUM_TESTNET_RPC_URL` | sepolia.arbiscan.io |
| Optimism Sepolia | 11155420 | `OPTIMISM_TESTNET_RPC_URL` | sepolia-optimistic.etherscan.io |

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

```bash
# Copy example environment file
cp .env.example .env

# Edit .env and configure:
nano .env
```

Required environment variables:

```bash
# Private Keys
PRIVATE_KEY=your_testnet_private_key_without_0x
MAINNET_PRIVATE_KEY=your_mainnet_private_key_without_0x

# RPC URLs (configure networks you want to use)
ETHEREUM_SEPOLIA_RPC_URL=https://eth-sepolia.g.alchemy.com/v2/YOUR-KEY
KAIROS_RPC_URL=https://public-en-kairos.node.kaia.io

# API key for contract verification: one key for all explorers of Etherscan
ETHERSCAN_API_KEY=your_etherscan_api_key
```

### 3. Compile Contracts

```bash
npm run compile
```

### 4. Run Tests

```bash
npm test
```

All tests must pass.

## Deployment

The registry cannot be changed after its deployment. Deploy to a public network, and verify, from a clean clone:

```bash
git clone https://github.com/sage-x-project/sage-contracts.git
cd sage-contracts/v1/ethereum
npm ci
```

`npm ci` installs exactly the dependencies of `package-lock.json`, which are part of the bytecode. The deployment scripts
compile all contracts again on a public network, also with `--no-compile`, and they stop

- if the RPC URL or the key of the deployer is not in the environment (the scripts never print them), or if the deployer
  has no balance
- if the node answers with another chain ID than the one of the network in `hardhat.config.js`
- if the sources have changes that are not committed, or if no remote-tracking branch contains the commit, on a public
  network
- if an earlier deployment to the network did not finish, see [Deployment Records](#deployment-records)
- if the code on the chain is not the one of the build
- before the registry, if the Ed25519 verifier refuses a valid signature or accepts an invalid one

The account of the deployer owns the registry and the hook. Set `NEW_OWNER_ADDRESS` to offer both to another account,
for example a multi-signature wallet. The new owner then has to call `acceptOwnership()` on both contracts; until then
the deployer stays the owner. `transferOwnership(address)` does the same later.

`scripts/deploy-agentcard.js` (`npm run deploy:<network>`) deploys the three AgentCard contracts.
`scripts/deploy-all-contracts.js` (`npm run deploy:all:<network>`) does the same and then deploys the ERC-8004 registries
and the governance contracts, which stay with the deployer.

### Deploy to Testnet

#### Kaia Kairos (Recommended for Testing)

```bash
# Check your balance first
npm run check-balance -- --network kairos

# Deploy to Kairos
npm run deploy:kaia:kairos

# Verify contracts
npm run verify:kaia:kairos
```

#### Ethereum Sepolia

```bash
npm run deploy:ethereum:sepolia
npm run verify:ethereum:sepolia
```

### Deploy to Other Networks

```bash
# BSC
npm run deploy:bsc:testnet
npm run deploy:bsc:mainnet

# Base
npm run deploy:base:sepolia
npm run deploy:base:mainnet

# Arbitrum
npm run deploy:arbitrum:sepolia
npm run deploy:arbitrum:mainnet

# Optimism
npm run deploy:optimism:sepolia
npm run deploy:optimism:mainnet
```

### Deploy to Local Hardhat Network

```bash
# Terminal 1: Start local node
npm run node

# Terminal 2: Deploy
npm run deploy:localhost
```

## Deployment Output

The scripts print address and nonce of a contract before they send its transaction, and the hash of the transaction
before they wait for it:

```
 Deploying AgentCardRegistry...
    Address: 0x..., nonce 2
    Tx: 0x...
    Block: 3, gas used: 5147638

 Saved: deployments/kaia-kairos-agentcard-1729123456789.json, deployments/kaia-kairos-latest.json

 AgentCard contracts:
   AgentCardVerifyHook:        0x...
   Ed25519Verifier:            0x...
   AgentCardRegistry:          0x...
   Gas used:                   8099197

 Owners:
   AgentCardRegistry:          0x...
   AgentCardVerifyHook:        0x...
```

### Deployment Records

A run writes `deployments/{network}-agentcard-{timestamp}.json` before each transaction and marks it with
`"complete": true` only after every step has succeeded. Then it also writes `deployments/{network}-latest.json`, which
the verification reads. [`deployments/README.md`](deployments/README.md) describes the content.

A run that stops half way leaves its record with `"complete": false`. It names every address, also of a transaction whose
answer was lost. The next deployment to this network prints what the record contains and stops. Look the addresses up on
the chain, move the file out of `deployments/`, and start again; a run never continues an earlier one. The earlier
complete record stays as it is, and `verify-agentcard.js` says when a newer deployment did not finish.

Git ignores the records, so enter a public deployment in [`../docs/DEPLOYMENTS.md`](../docs/DEPLOYMENTS.md). Without a
network, neither from `--network` nor from the environment variable `HARDHAT_NETWORK`, the scripts deploy to a simulated
network that ends with the script, and save nothing.

## Deployed Contracts

### Ethereum Sepolia Testnet

#### AgentCard Contracts

These two contracts are superseded and must not be used with SAGE 0.9.0. The current sources are not deployed yet; see
[`../docs/DEPLOYMENTS.md`](../docs/DEPLOYMENTS.md).

- **AgentCardRegistry**: [`0xC7eCF7Ad6ee71CB0d94f0eb00F46f1DDf432a808`](https://sepolia.etherscan.io/address/0xC7eCF7Ad6ee71CB0d94f0eb00F46f1DDf432a808)
- **AgentCardVerifyHook**: [`0xf3be150cd4EC0819bef95890DeeE0B71d9C94F6b`](https://sepolia.etherscan.io/address/0xf3be150cd4EC0819bef95890DeeE0B71d9C94F6b)

#### ERC-8004 Standalone Contracts

ERC8004ValidationRegistry is superseded and to be redeployed.

- **ERC8004IdentityRegistry**: [`0x5B0763c3649eee889966dF478a73e53Df0420C84`](https://sepolia.etherscan.io/address/0x5B0763c3649eee889966dF478a73e53Df0420C84)
- **ERC8004ReputationRegistry**: [`0xE953B278fd2378BA4987FE07f71575dd3353C9a8`](https://sepolia.etherscan.io/address/0xE953B278fd2378BA4987FE07f71575dd3353C9a8)
- **ERC8004ValidationRegistry**: [`0x97291e2D3023d166878ed45BBD176F92E5Fda098`](https://sepolia.etherscan.io/address/0x97291e2D3023d166878ed45BBD176F92E5Fda098)

**Deployment Date**: November 3, 2025
**Network**: Sepolia Testnet (Chain ID: 11155111)
**Verification Status**: ✅ All contracts verified on Etherscan and Blockscout

**ERC8004ValidationRegistry Configuration**:
- Minimum Stake: 0.01 ETH
- Minimum Validators: 3
- Consensus Threshold: 66%

## Project Structure

```
contracts/ethereum/
├── contracts/               # Smart contracts
│   ├── AgentCardRegistry.sol       -  Main registry with ERC-8004
│   ├── AgentCardStorage.sol        -  Storage layer
│   ├── AgentCardVerifyHook.sol     -  Validation hook
│   ├── erc-8004/                   -  ERC-8004 interfaces
│   └── deprecated/                 - -   Legacy contracts
│
├── scripts/                 # Deployment scripts
│   ├── deploy-agentcard.js         -  AgentCard contracts
│   ├── deploy-erc8004.js           -  Standalone ERC-8004 registries
│   ├── deploy-all-contracts.js     -  AgentCard, ERC-8004 and governance contracts
│   ├── verify-agentcard.js         -  Contract verification
│   ├── lib/                        -  Networks, build, checks, transactions and records of these scripts
│   ├── test-deployed-contract.js   -  Registers an agent on a local deployment
│   ├── check-balance.js            -  Balance checker
│   ├── flatten-contracts.sh        -  Contract flattening
│   ├── generate-key-from-mnemonic.js -  Key generation
│   └── port-manager.sh             -  Local node management
│
├── test/                    # Test files
│   ├── *.test.js                   -  See Test Coverage below
│   ├── governance/                 -  Governance tests
│   ├── helpers/                    -  Keys, proofs, deployment and a failing node for the tests
│   └── vectors/                    -  Test vectors
│
├── deployments/             # Deployment records
│   ├── README.md                   -  Multi-chain deployment guide
│   ├── {network}-latest.json        Latest complete AgentCard deployment
│   ├── {network}-{kind}-latest.json Same for erc8004 and governance
│   └── {network}-{kind}-{timestamp}.json  Every run, also an incomplete one
│
├── hardhat.config.js        # Hardhat configuration
├── package.json             # NPM scripts and dependencies
└── README.md                # This file
```

## Available NPM Scripts

### Build & Test

```bash
npm run compile          # Compile contracts
npm test                 # Run all tests
npm run test:kairos      # Run tests on Kairos network
npm run coverage         # Generate coverage report
npm run lint             # Lint Solidity code
npm run lint:fix         # Fix linting issues
npm run size             # Check contract sizes
```

### Deployment (Multi-Chain)

```bash
# Ethereum
npm run deploy:ethereum:mainnet
npm run deploy:ethereum:sepolia

# Kaia
npm run deploy:kaia:mainnet
npm run deploy:kaia:kairos

# BSC
npm run deploy:bsc:mainnet
npm run deploy:bsc:testnet

# Base
npm run deploy:base:mainnet
npm run deploy:base:sepolia

# Arbitrum
npm run deploy:arbitrum:mainnet
npm run deploy:arbitrum:sepolia

# Optimism
npm run deploy:optimism:mainnet
npm run deploy:optimism:sepolia

# Local
npm run deploy:localhost
```

### Verification

```bash
# Verify on respective block explorers
npm run verify:ethereum:mainnet
npm run verify:kaia:kairos
npm run verify:bsc:mainnet
# ... (same pattern for all networks)
```

### Development Tools

```bash
npm run node              # Start local Hardhat node
npm run node:stop         # Stop local node
npm run node:restart      # Restart local node
npm run node:status       # Check node status

npm run console           # Open Hardhat console
npm run console:kairos    # Console on Kairos network

npm run check-balance     # Check deployer balance (add: -- --network <network>)
npm run flatten           # Flatten contracts for verification
```

### Cleanup

```bash
npm run clean             # Clean artifacts and cache
npm run clean:deployments # Remove the records of the local node
npm run clean:all         # Clean everything
npm run clean:deep        # Clean + remove node_modules
```

## Test Coverage

### Test Files

| Phase | Test File | Tests | Coverage |
|-------|-----------|-------|----------|
| Phase 1 | AgentCardStorage.test.js | 25 | Storage layer, structs, events |
| Phase 2 | AgentCardVerifyHook.test.js | 29 | DID form and grammar, lists, records |
| Phase 3 | AgentCardRegistry.test.js | 63 | Registration, key mgmt, security |
| Phase 4 | ERC8004InterfaceInRegistry.test.js, ERC8004AccessControl.test.js | 34 | ERC-8004 interface, owners of the standalone registries |
| Phase 5 | FullWorkflow.test.js | 10 | Integration workflows |
| Key proofs | KeyProof.test.js, Ed25519Verifier.test.js | 59 | Proof of possession, X25519 keys without one, DID form, revocation, KEM rotation, verdicts of the Go core |
| Access | RegistryAccess.test.js | 27 | Activation, settings, operators, records of key use, X25519 entries of several agents |
| Stake | RegistryStake.test.js | 65 | Deposits, deactivation, closing, pause, balance after random sequences of calls |
| Entry | RegistryEntry.test.js | 25 | Record of changes, closed agents, limits of the delays, settings and their events |
| Scripts | DeploymentScripts.test.js | 43 | Networks, environment, sources and build, check of the verifier, offers, failing nodes, records, source verification |
| Phase 6 | Governance tests | 63 | Multi-sig, TEE keys, timelock, integration |

**Phase 6 - Governance Tests:**

| Test File | Tests | Coverage |
|-----------|-------|----------|
| SimpleMultiSig.test.js | 15 | Multi-signature proposals and execution |
| TEEKeyRegistry.test.js | 20 | TEE key registration and attestation |
| TimelockController.test.js | 18 | Time-locked governance operations |
| GovernanceIntegration.test.js | 10 | End-to-end governance workflows |

**Total**: 443

### Key Test Areas

- Commit-reveal pattern
- Multi-key registration
- Key management
- Agent lifecycle
- Security features
- DID validation
- Key proofs
- ERC-8004 interface
- Full workflows

## Gas Costs

Approximate gas costs, measured with anvil. Amsterdam, in force on Ethereum Sepolia since 2026-10-06, charges much more
for new state (EIP-8037), so look at the column for the rules of your network:

| Operation | Before Amsterdam | Amsterdam | Description |
|-----------|----------|----------|-------------|
| Deploy Hook | ~899,000 | ~6,165,000 | AgentCardVerifyHook deployment |
| Deploy Ed25519Verifier | ~2,052,000 | ~14,507,000 | Ed25519Verifier deployment |
| Deploy Registry | ~5,166,000 | ~36,411,000 | AgentCardRegistry deployment |
| Commit Registration | ~144,000 | ~584,000 | Phase 1 commitment, first of an account |
| Withdraw Deposit | ~42,000 | ~62,000 | Return the deposit and end the commitment |
| Reveal Registration | ~850,000 | ~3,580,000 | Phase 2 reveal with 1 secp256k1 key |
| Reveal Registration | ~1,310,000 | ~3,860,000 | Phase 2 reveal with 1 Ed25519 key |
| Add Key | ~390,000 | ~1,446,000 | Add a secp256k1 key |
| Add Key | ~838,000 | ~1,733,000 | Add an Ed25519 key |
| Revoke Key | ~68,000 | ~105,000 | Revoke a key |
| Update Agent | ~53,000 | ~68,000 | Update endpoint/capabilities |
| Activate Agent | ~70,000 | ~166,000 | Activate an agent after the delay |
| Deactivate Agent | ~63,000 | ~160,000 | Deactivate agent |
| Close Agent | ~73,000 | ~172,000 | End an inactive agent and return its stake |

**Total deployment cost**: ~8,100,000 gas before Amsterdam, ~57,100,000 gas under its rules. `deploy-agentcard.js` adds a
fifth to each estimate, and a node takes a transaction only if the account can pay for that limit. If the balance runs out
after the first contract, the record stays incomplete and the script refuses to start again. So send enough ether first: at a
gas price of 1 gwei the deployment costs about 0.06 ETH, and 0.1 ETH is enough to finish it.

To try a deployment with the rules of Sepolia on your computer, run anvil 1.11.0 instead of `npm run node`:

```bash
# Terminal 1
anvil --hardfork amsterdam --gas-limit 200000000

# Terminal 2
npm run deploy:localhost
npm run test:deployed
```

## ERC-8004 Compliance

AgentCardRegistry implements the full ERC-8004 Identity Registry interface:

```solidity
interface IERC8004IdentityRegistry {
    function registerAgent(string calldata agentId, string calldata endpoint)
        external returns (bool success);

    function resolveAgent(string calldata agentId)
        external view returns (AgentInfo memory info);

    function resolveAgentByAddress(address agentAddress)
        external view returns (AgentInfo memory info);

    function isAgentActive(string calldata agentId)
        external view returns (bool);

    function updateAgentEndpoint(string calldata agentId, string calldata newEndpoint)
        external returns (bool success);

    function deactivateAgent(string calldata agentId)
        external returns (bool success);
}
```

**Note**: For SAGE-specific features (commit-reveal, multi-key), use the full `AgentCardRegistry` interface.

## Migration from Legacy Contracts

If you're migrating from SageRegistryV2 or SageRegistryV4:

1. **Deprecated Contracts** are in `contracts/deprecated/` directory
2. **Deprecated Scripts** are in `scripts/deprecated/` directory
3. **Deprecated Tests** are in `test/deprecated/` directory

**Do not use legacy contracts for new deployments**. Use AgentCardRegistry instead.

## Security

### Security Features

- -  Commit-reveal pattern (front-running protection)
- -  Reentrancy guards
- -  Pausable functionality
- -  Two-step ownership transfer
- -  DID format validation
- -  Public key type and length checks
- -  Key ownership verification (proof of possession for secp256k1 and Ed25519)

### Audit Status

- Code review: -  Complete
- Test coverage: see [Test Coverage](#test-coverage)
- Security audit:  Pending external audit

**Important**: Use testnets for initial deployment and testing. Deploy to mainnet only after thorough testing.

## Troubleshooting

### Deployment Fails

```bash
# Check balance
npm run check-balance

# Check network configuration
cat hardhat.config.js | grep -A 10 "kairos:"

# Check .env file
grep -c '^PRIVATE_KEY=.' .env   # 1 if the key is set; does not print it
```

### Verification Fails

```bash
# Ensure correct API key
grep -c '^ETHERSCAN_API_KEY=.' .env   # 1 if the key is set; does not print it

# Use the commit that the record of the deployment names
grep -A 2 '"source"' deployments/kaia-kairos-latest.json

# Wait 1-2 minutes after deployment
# Block explorers need time to index the contract

# Retry verification
npm run verify:kaia:kairos
```

### Tests Failing

```bash
# Clean and recompile
npm run clean
npm run compile

# Run tests
npm test

# Check for specific test failures
npm test -- --grep "AgentCard"
```

## Resources

### Documentation

- [ERC-8004 Contracts](contracts/erc-8004/standalone/README.md)
- [Deployment Guide](deployments/README.md)
- [Main Contracts README](../README.md)

### Network Faucets

- Ethereum Sepolia: https://sepoliafaucet.com/
- Kaia Kairos: https://kairos.wallet.kaia.io/faucet
- Base Sepolia: https://www.coinbase.com/faucets/base-sepolia-faucet
- Arbitrum Sepolia: https://faucet.quicknode.com/arbitrum/sepolia
- Optimism Sepolia: https://app.optimism.io/faucet

### Block Explorers

- Ethereum: https://etherscan.io / https://sepolia.etherscan.io
- Kaia: https://kaiascan.io / https://kairos.kaiascan.io
- BSC: https://bscscan.com / https://testnet.bscscan.com
- Base: https://basescan.org / https://sepolia.basescan.org
- Arbitrum: https://arbiscan.io / https://sepolia.arbiscan.io
- Optimism: https://optimistic.etherscan.io / https://sepolia-optimistic.etherscan.io

## Contributing

1. Fork the repository
2. Create a feature branch
3. Write tests for new features
4. Ensure all tests pass
5. Submit a pull request

## License

- Smart Contracts: MIT License
- Go Code: LGPL-v3 License

See [LICENSE](../../LICENSE) for details.

## Support

- GitHub Issues: https://github.com/sage-x-project/sage/issues
- Documentation: https://github.com/sage-x-project/sage/tree/main/docs

---

**Last Updated**: 2026-02-20
**Version**: 4.1 (AgentCard Architecture)
