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

`scripts/deploy-agentcard.js` writes the same record to two files:

```
{network}-agentcard-{timestamp}.json
{network}-latest.json
```

**Examples:**
- `ethereum-mainnet-agentcard-1729123456789.json`
- `kaia-kairos-latest.json`

Git ignores these files. Enter a public deployment in `v1/docs/DEPLOYMENTS.md` as well.

## Deployment File Structure

```json
{
  "network": "ethereum-mainnet",
  "chainId": "1",
  "timestamp": 1729123456789,
  "deployedAt": "2024-10-17T00:04:16.789Z",
  "source": { "commit": "<git commit of the sources>", "modified": false },
  "compiler": { "version": "0.8.20", "evmVersion": "shanghai", "optimizerRuns": 200, "viaIR": false },
  "contracts": {
    "AgentCardRegistry": {
      "address": "0x...",
      "deployer": "0x...",
      "blockNumber": 12345680,
      "transactionHash": "0x...",
      "gasUsed": "5147626",
      "constructorArgs": ["<AgentCardVerifyHook>", "<Ed25519Verifier>"],
      "verified": false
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
MAINNET_PRIVATE_KEY=your_private_key_for_mainnets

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

After deployment, verify contracts on block explorers, from the commit that the record names:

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
