# Deployment Records

This directory stores deployment information for AgentCard contracts across multiple blockchain networks.

## Supported Networks

### Ethereum
- **Mainnet**: Production deployments
- **Sepolia**: Testnet deployments

### Kaia (formerly Klaytn)
- **Cypress (Mainnet)**: Production deployments
- **Kairos (Testnet)**: Testnet deployments

### Binance Smart Chain (BSC)
- **Mainnet**: Production deployments
- **Testnet**: Testnet deployments

### Base
- **Mainnet**: Production deployments
- **Sepolia (Testnet)**: Testnet deployments

### Arbitrum
- **One (Mainnet)**: Production deployments
- **Sepolia (Testnet)**: Testnet deployments

### Optimism
- **Mainnet**: Production deployments
- **Sepolia (Testnet)**: Testnet deployments

## File Naming Convention

```
{network}-{kind}-{timestamp}.json   record of one run
{network}-latest.json               the latest complete record of kind agentcard
{network}-{kind}-latest.json        the latest complete record of kind erc8004 or governance
```

`scripts/deploy-agentcard.js` writes a record of kind `agentcard`, `scripts/deploy-erc8004.js` one of kind `erc8004`, and
`scripts/deploy-all-contracts.js` one of each kind.

**Examples:**
- `ethereum-mainnet-agentcard-1729123456789.json`
- `kaia-kairos-latest.json`

Git ignores these files. Enter a public deployment in `v1/docs/DEPLOYMENTS.md` as well.

## Incomplete Records

A run writes its record before each transaction, with the address that the nonce of the sender gives, and adds the hash
of the transaction as soon as the node has answered. `complete` becomes `true` only at the end. A record with
`"complete": false` is of a run that stopped half way: some of its contracts may be on the chain. A new deployment to the
network prints it and stops until you have moved the file out of this folder.

`deploy-all-contracts.js` finishes one kind before it starts the next, so an incomplete record of kind `erc8004` leaves
the AgentCard deployment complete. Deploy only the ERC-8004 registries again then, with `scripts/deploy-erc8004.js`;
`deploy-all-contracts.js` would deploy a second AgentCard registry.

## Deployment File Structure

```json
{
  "network": "ethereum-mainnet",
  "chainId": "1",
  "kind": "agentcard",
  "complete": true,
  "timestamp": 1729123456789,
  "deployedAt": "2024-10-17T00:04:16.789Z",
  "source": { "commit": "<git commit of the sources>", "modified": false, "published": true },
  "contracts": {
    "AgentCardRegistry": {
      "address": "0x...",
      "deployer": "0x...",
      "nonce": 2,
      "constructorArgs": ["<AgentCardVerifyHook>", "<Ed25519Verifier>"],
      "build": {
        "compiler": "0.8.20+commit.a1b79de6",
        "settings": { "evmVersion": "shanghai", "optimizer": { "enabled": true, "runs": 200 }, "viaIR": false },
        "inputHash": "<SHA-256 of the complete compiler input>"
      },
      "verified": false,
      "transactionHash": "0x...",
      "blockNumber": 12345680,
      "gasUsed": "5147638"
    },
    "AgentCardVerifyHook": { "constructorArgs": [], "...": "as above" },
    "Ed25519Verifier": { "constructorArgs": [], "...": "as above" }
  },
  "owners": {
    "AgentCardRegistry": { "owner": "0x...", "pendingOwner": "0x..." },
    "AgentCardVerifyHook": { "owner": "0x...", "pendingOwner": "0x..." }
  }
}
```

`build` comes from the build info of the contract. `inputHash` covers all sources that were compiled together with it,
those from `node_modules` included, and the settings, of which the example shows a part.

`scripts/verify-agentcard.js` sets `verified`, or `verificationError` with the reason.

## Network Configuration

### Ethereum Networks
```javascript
// Mainnet
chainId: 1
rpcUrl: "https://eth-mainnet.g.alchemy.com/v2/YOUR-API-KEY"

// Sepolia
chainId: 11155111
rpcUrl: "https://eth-sepolia.g.alchemy.com/v2/YOUR-API-KEY"
```

### Kaia Networks
```javascript
// Cypress (Mainnet)
chainId: 8217
rpcUrl: "https://public-en.node.kaia.io"

// Kairos (Testnet)
chainId: 1001
rpcUrl: "https://public-en-kairos.node.kaia.io"
```

### BSC Networks
```javascript
// Mainnet
chainId: 56
rpcUrl: "https://bsc-dataseed.binance.org"

// Testnet
chainId: 97
rpcUrl: "https://data-seed-prebsc-1-s1.binance.org:8545"
```

### Base Networks
```javascript
// Mainnet
chainId: 8453
rpcUrl: "https://mainnet.base.org"

// Sepolia
chainId: 84532
rpcUrl: "https://sepolia.base.org"
```

### Arbitrum Networks
```javascript
// One (Mainnet)
chainId: 42161
rpcUrl: "https://arb1.arbitrum.io/rpc"

// Sepolia
chainId: 421614
rpcUrl: "https://sepolia-rollup.arbitrum.io/rpc"
```

### Optimism Networks
```javascript
// Mainnet
chainId: 10
rpcUrl: "https://mainnet.optimism.io"

// Sepolia
chainId: 11155420
rpcUrl: "https://sepolia.optimism.io"
```

## Deployment Scripts

Deploy to specific networks using:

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
```

## Environment Variables

Set the following in `.env` file:

```bash
# Private Keys
PRIVATE_KEY=your_private_key_for_testnets
MAINNET_PRIVATE_KEY=your_private_key_for_mainnets   # all mainnets, Kaia included

# RPC URL of each network that you use
ETHEREUM_MAINNET_RPC_URL=
ETHEREUM_SEPOLIA_RPC_URL=
KAIA_RPC_URL=
KAIROS_RPC_URL=
BSC_MAINNET_RPC_URL=
BSC_TESTNET_RPC_URL=
BASE_MAINNET_RPC_URL=
BASE_TESTNET_RPC_URL=
ARBITRUM_MAINNET_RPC_URL=
ARBITRUM_TESTNET_RPC_URL=
OPTIMISM_MAINNET_RPC_URL=
OPTIMISM_TESTNET_RPC_URL=

# Verification: one key for all explorers of Etherscan. KaiaScan needs none
ETHERSCAN_API_KEY=

# Optional: the address that registry and hook are offered to
NEW_OWNER_ADDRESS=
```

## Verification

After deployment, verify contracts on block explorers, in a clean clone of the commit that the record names and after
`npm ci`. Copy the `-latest.json` of the network into its `deployments/` first. The script compiles all contracts again and
stops if the compiler input is not the one of the record, for example because a dependency differs.

```bash
npm run verify:ethereum:mainnet
npm run verify:kaia:mainnet
npm run verify:bsc:mainnet
npm run verify:base:mainnet
npm run verify:arbitrum:mainnet
npm run verify:optimism:mainnet
```

## Security Notes

1. **Never commit private keys** to version control
2. **Use separate keys** for testnet and mainnet
3. **Verify deployed contracts** on block explorers
4. **Test thoroughly** on testnets before mainnet deployment
5. **Keep deployment records** for audit trail
