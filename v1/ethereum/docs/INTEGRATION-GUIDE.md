# SAGE Smart Contract Integration Guide

**Version**: 2.0
**Date**: 2025-11-01
**Status**: Current (AgentCard Architecture)
**Audience**: Developers integrating with SAGE smart contracts

---

## Table of Contents

1. [Quick Start](#quick-start)
2. [Environment Setup](#environment-setup)
3. [Contract Addresses](#contract-addresses)
4. [Agent Registration](#agent-registration)
5. [Task Validation](#task-validation)
6. [Reputation Management](#reputation-management)
7. [TEE Key Governance](#tee-key-governance)
8. [Code Examples](#code-examples)
9. [Best Practices](#best-practices)
10. [Troubleshooting](#troubleshooting)

---

## Quick Start

### Installation

```bash
# Install dependencies
npm install ethers @openzeppelin/contracts

# For TypeScript projects
npm install --save-dev @types/node
```

### Basic Connection

```javascript
const { ethers } = require("ethers");

// Connect to Sepolia testnet
const provider = new ethers.JsonRpcProvider(
  "https://sepolia.infura.io/v3/YOUR_INFURA_KEY"
);

// Connect wallet
const wallet = new ethers.Wallet(PRIVATE_KEY, provider);

// Contract addresses (Sepolia)
const SAGE_REGISTRY_ADDRESS = "0x...";
const VALIDATION_REGISTRY_ADDRESS = "0x...";
const REPUTATION_REGISTRY_ADDRESS = "0x...";

// Load contracts
const sageRegistry = new ethers.Contract(
  SAGE_REGISTRY_ADDRESS,
  SAGE_REGISTRY_ABI,
  wallet
);
```

---

## Environment Setup

### Required Tools

| Tool | Version | Purpose |
|------|---------|---------|
| Node.js | ≥16.0.0 | Runtime environment |
| npm/yarn | Latest | Package management |
| Hardhat | ≥2.12.0 | Development framework |
| ethers.js | ≥6.0.0 | Ethereum library |

### Network Configuration

```javascript
// hardhat.config.js
module.exports = {
  solidity: "0.8.20",
  networks: {
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL,
      accounts: [process.env.PRIVATE_KEY],
      chainId: 11155111,
    },
    mainnet: {
      url: process.env.MAINNET_RPC_URL,
      accounts: [process.env.PRIVATE_KEY],
      chainId: 1,
    },
  },
};
```

### Environment Variables

```bash
# .env
SEPOLIA_RPC_URL=https://sepolia.infura.io/v3/YOUR_KEY
MAINNET_RPC_URL=https://mainnet.infura.io/v3/YOUR_KEY
PRIVATE_KEY=0x...
ETHERSCAN_API_KEY=your_etherscan_key
```

---

## Contract Addresses

### Sepolia Testnet

```javascript
const SEPOLIA_CONTRACTS = {
  AgentCardRegistry: "0x...", // Main registry (replaces SageRegistryV3)
  AgentCardVerifyHook: "0x...", // Validation hook
  ERC8004ValidationRegistry: "0x...",
  ERC8004ReputationRegistryV2: "0x...",
  TEEKeyRegistry: "0x...",
};

// Note: AgentCardRegistry implements IERC8004IdentityRegistry natively
// No separate ERC8004IdentityRegistry adapter needed
```

### Mainnet (Coming Soon)

```javascript
const MAINNET_CONTRACTS = {
  // To be deployed after audit
};
```

### Contract ABIs

ABIs are available in the `artifacts/` directory after compilation:

```bash
npx hardhat compile
```

Or download from Etherscan after verification.

---

## Agent Registration

### Overview

AgentCardRegistry supports **multi-key registration** with three key types:
- **ECDSA (secp256k1)**: Ethereum-compatible signatures
- **Ed25519**: High-performance EdDSA signatures
- **X25519**: Encryption and key exchange (KEM public key for HPKE)

### Step 1: Generate Key Pairs

```javascript
const crypto = require("node:crypto");
const ethers = require("ethers");

const rawPublicKey = (pair) =>
  ethers.hexlify(pair.publicKey.export({ type: "spki", format: "der" }).subarray(-32));

// ECDSA (secp256k1) agent key. The registry accepts only the 65-byte form 0x04 || X || Y.
const ecdsaKey = ethers.Wallet.createRandom().signingKey;
const ecdsaPublicKey = ecdsaKey.publicKey;

// Ed25519 agent key, 32-byte public key
const ed25519Pair = crypto.generateKeyPairSync("ed25519");
const ed25519PublicKey = rawPublicKey(ed25519Pair);

// X25519 key for HPKE, 32-byte public key
const x25519Pair = crypto.generateKeyPairSync("x25519");
const x25519PublicKey = rawPublicKey(x25519Pair);
```

### Step 2: Commit Registration

```javascript
async function commitAgentRegistration(
  agentCardRegistry,
  did,
  keys,
  userAddress,
  wallet
) {
  // Generate random salt
  const salt = ethers.hexlify(ethers.randomBytes(32));

  // Get current chainId
  const network = await wallet.provider.getNetwork();
  const chainId = network.chainId;

  // Encode keys array for commitment hash
  // keys is an array of bytes: [ecdsaKey, ed25519Key, x25519Key]
  const encodedKeys = ethers.AbiCoder.defaultAbiCoder().encode(
    ["bytes[]"],
    [keys]
  );

  // Compute commitment hash
  // keccak256(abi.encode(did, keys, owner, salt, chainId))
  const commitHash = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["string", "bytes[]", "address", "bytes32", "uint256"],
      [did, keys, userAddress, salt, chainId]
    )
  );

  // Submit commitment with the deposit that becomes the stake (0.01 ETH by default)
  const stake = await agentCardRegistry.registrationStake();
  const tx = await agentCardRegistry.commitRegistration(commitHash, {
    value: stake,
  });
  await tx.wait();

  console.log(`Commitment submitted with ${ethers.formatEther(stake)} ETH`);
  console.log("Wait 60 seconds before revealing...");

  // Store salt for reveal phase
  return { salt, commitHash };
}
```

The ether is the deposit of the account until the reveal, which makes all of it the stake of the agent. An account has
one commitment at a time, and a new one replaces the earlier one. The ether paid before counts towards it, so commit
again with no ether, or with the difference if `registrationStake` was raised. Ether sent beyond that is not lost; it
adds to the stake, which stays in the registry for 30 days or more. `commitmentDeposits(account)` returns the deposit.

**The account that pays must be able to receive ether.** Deposit and stake go back only to the account that paid them, and
no function takes another recipient. An account that cannot receive ether, for example a contract without a `receive`
function, loses its deposit and its stake for good. Check this before the commitment.

**What the commitment hides.** The commitment shows the account and a hash, not the DID or the keys. A DID that others
can guess, such as one made from the address of the account (the convention of chapter 06 section 1), can be registered
by another account first, before or after the commitment. If that matters, use an identifier that does not follow from the
account. In both cases nobody may infer the owner from the identifier; `getAgentByDID(did).owner` names it.

Use signing keys that were never published, neither in another registry nor in a DID document or a message. The registry
lists a signing key only once.

**When a registration did not happen.** What to do depends on whether the transaction with `registerAgentWithParams`
was sent:

- It was sent and failed, for example because it came too early, too late or while the registry was paused. Its DID, its
  keys and its proofs are public now, and another account can register them. Use a new DID, new keys and a new salt.
- It was not sent, for example because the commitment expired before the reveal, or because the library stopped when the
  gas estimate failed. Then the DID and the keys were not published, and committing again with the same ones is safe. Use
  a new salt. (The node that made the estimate has seen the data. Use a node that you trust.)

The deposit counts towards the new commitment in both cases.

**Settings that change in between.** The owner of the registry can change two settings while a commitment is open:

| Setting | What applies to a commitment that was made before the change |
|---|---|
| `registrationStake` | The amount at the commitment. The reveal does not ask for more and returns nothing. A new commitment needs the new amount |
| `activationDelay` | The value at the reveal, at most 7 days. `agentActivationTime(agentId)` is fixed from then on |

To give up a commitment, also an expired one, call `withdrawDeposit`. It ends the commitment, returns the whole deposit to
the account that paid it, and works while the registry is paused. A commitment without a deposit, which is possible while
`registrationStake` is 0, ends in the same way, and no ether moves. Without an open commitment the call reverts with "No
deposit":

```javascript
await (await agentCardRegistry.withdrawDeposit()).wait();
```

### Step 3: Wait and Reveal

Each key needs a proof, in the order of `keys`:

| Key type | Proof |
|---|---|
| ECDSA (0) | 65 bytes `r \|\| s \|\| v` over the proof digest, made with the key itself; `v` is 0 or 1 and `s` is low |
| Ed25519 (1) | 64-byte signature over the 32-byte proof digest, made with the key itself |
| X25519 (2) | None: pass `0x`. Any other value is refused |

The proof digest is `SHA-256("SAGE-PoP:" || DID || ":" || hex(public key))` with lower-case hex and the DID
exactly as it is registered (SAGE 0.9.0-draft.1.1, chapter 06 section 4). `addKey` needs the same proofs, and
`updateKEMKey` takes `0x`.

Register the DID in its canonical form, `did:sage:ethereum:` followed by the identifier, with at most 256 bytes in all.
This is the only form that verifiers look up, and the registry refuses aliases of the chain such as `did:sage:eth:`. The
identifier consists of letters, digits, `-`, `.`, `_` and `~` in segments separated by single colons (chapter 06
section 1). A DID with a fragment, such as `...#key-1`, is a DID URL and is refused.

Check the lengths before the commitment. The registry stores longer values, but verifiers refuse a record with a name
over 256 bytes, a description over 4 KiB, an endpoint over 2 KiB, more than 32 keys or capabilities over 16 KiB
(chapter 06 section 3). The name and the description cannot be changed after the registration, and the DID and the keys
of such an agent cannot be registered again.

```javascript
const proofDigest = (did, publicKey) =>
  ethers.sha256(ethers.toUtf8Bytes(`SAGE-PoP:${did}:${ethers.hexlify(publicKey).slice(2)}`));

function proveEcdsa(did, signingKey) {
  const { r, s, yParity } = signingKey.sign(proofDigest(did, signingKey.publicKey));
  return ethers.concat([r, s, ethers.toBeHex(yParity, 1)]);
}

function proveEd25519(did, pair) {
  const digest = ethers.getBytes(proofDigest(did, rawPublicKey(pair)));
  return ethers.hexlify(crypto.sign(null, digest, pair.privateKey));
}

async function revealAgentRegistration(
  agentCardRegistry,
  owner, // the account that committed; it sends the transaction and owns the agent
  keys, // [ecdsaPublicKey, ed25519PublicKey, x25519PublicKey]
  keyTypes, // [0, 1, 2] for ECDSA, Ed25519, X25519
  salt,
  agentDetails
) {
  // Wait minimum delay (60 seconds)
  await new Promise(resolve => setTimeout(resolve, 61000));

  // Prepare registration data
  const { did, name, description, endpoint, capabilities } = agentDetails;

  const signatures = [
    proveEcdsa(did, ecdsaKey),
    proveEd25519(did, ed25519Pair),
    "0x", // X25519 keys have no proof
  ];

  // Create RegistrationParams struct
  const params = {
    did,
    name,
    description,
    endpoint,
    capabilities: JSON.stringify(capabilities),
    keys,
    keyTypes,
    signatures,
    salt,
  };

  // Reveal registration
  const tx = await agentCardRegistry.registerAgentWithParams(params);
  const receipt = await tx.wait();

  // Extract agentId from AgentRegistered event
  const event = receipt.logs.find(
    log => log.topics[0] === ethers.id("AgentRegistered(bytes32,string,address,uint256)")
  );

  const agentId = event.topics[1]; // First indexed parameter

  console.log("Agent registered successfully!");
  console.log("Agent ID:", agentId);
  console.log("Agent will be activated after 1 hour time-lock");

  return agentId;
}
```

### Step 4: Activate Agent

After the 1-hour time-lock expires, activate the agent:

```javascript
async function activateAgent(agentCardRegistry, agentId) {
  const tx = await agentCardRegistry.activateAgent(agentId);
  await tx.wait();

  console.log("Agent activated successfully!");
  console.log("Agent is now live and can accept tasks");
}
```

Anyone can send this transaction for the first activation. After `deactivateAgent` or `deactivateAgentByHash`, also
when it was called before the first activation, only the owner or an approved operator can activate the agent again.
While the registry is paused, nobody can activate an agent. Nobody can activate a closed agent; see step 5.

### Step 5: Deactivate or Close the Agent

**Deactivate** to stop an agent for a while. The owner or an approved operator can call `deactivateAgentByHash(agentId)`
or `deactivateAgent(did)` at any time, also while the registry is paused. Both follow the same rules: they only set the
agent inactive, move no ether and can be repeated, and `activateAgent` undoes them.

**Close** to end an agent for good. Only the owner can call `closeAgent(agentId)`, not an operator, also while the
registry is paused. The agent must be inactive, and 30 days must have passed since its registration. The call returns
the stake, exactly what the registration of this agent paid, and cannot be undone: nobody can activate or change the
agent again, and its DID and signing keys cannot be registered again. An agent that was registered without a stake can be
closed as well.

```javascript
async function retireAgent(agentCardRegistry, agentId, provider) {
  const { registeredAt } = await agentCardRegistry.getAgent(agentId);
  const { timestamp } = await provider.getBlock("latest");
  await (await agentCardRegistry.deactivateAgentByHash(agentId)).wait();

  if (BigInt(timestamp) < registeredAt + BigInt(30 * 24 * 3600)) {
    throw new Error("The agent is inactive; it can be closed 30 days after the registration");
  }
  await (await agentCardRegistry.closeAgent(agentId)).wait(); // final, returns the stake
}
```

Deactivate before you close, also when the agent was never activated, because anyone can complete the first activation
until then. `closeAgent` reverts with "Not agent owner", "Agent is active", "Agent already closed" or "Stake still
locked". If the owner cannot receive ether, closing reverts with "Stake return failed", and the agent stays inactive.
`agentClosed(agentId)` tells whether an agent is closed.

After the closing, `activateAgent`, `addKey`, `revokeKey`, `updateKEMKey`, `updateAgent` and `updateAgentEndpoint` revert
with "Agent already closed". Deactivation and the withdrawal of an operator approval still work; the entry of the agent
stays as it was.

### When an Agent Changed

`getAgent(agentId).updatedAt` is the time of the last change, and `agentNonce(agentId)` counts the changes since the
registration. Adding, revoking or replacing a key, updating the agent, activating, deactivating and closing are changes. A
deactivation counts also when the agent is inactive already. Operator approvals do not count. A client that cached an
agent reads the count to see whether the entry is still the same. The count is not part of any proof or signature.

### Revoke a Key at Any Time

`revokeKey(agentId, keyHash)` works also while the registry is paused, because a leaked key has to go at any time. Only
the last key in the list of an agent cannot be revoked. That key can be an X25519 key, so an agent has no signing key
after you revoke its only one. Add another signing key first or, while the registry is paused and none can be added,
deactivate the agent.

### Operators

`setApprovalForAgent(agentId, operator, true)` lets another account manage the agent. An operator can add, revoke and
replace keys, change the endpoint and the capabilities, and deactivate and activate the agent, also after the owner has
deactivated it. An operator can therefore replace all keys of the agent until the approval is withdrawn, and the change
stays after the withdrawal. An operator cannot approve other operators, close the agent or receive ether.

Approve only accounts that you trust with the identity of the agent. To stop an operator, withdraw the approval first
and then deactivate the agent if necessary. Both work while the registry is paused.

### A New Registry Starts Empty

The registry cannot be upgraded. A new deployment knows no agent, DID, key, approval, deposit or stake of an earlier
one, and every owner registers again. What stands in an earlier registry is public, and nothing reserves it in a new one,
so register there with a new DID and new keys, as after a registration that was sent and failed. A verifier uses exactly
one registry (chapter 06 section 2).

### Key Identifiers

`getAgent(agentId).keyHashes` lists the identifiers of the agent's keys, in the order in which verifiers select them.
Pass an identifier to `getKey` or `revokeKey`. The key events carry the same value.

| Key type | Identifier |
|---|---|
| ECDSA (0), Ed25519 (1) | `keccak256(keyData)` |
| X25519 (2) | `keccak256(abi.encode(agentId, keccak256(keyData)))` |

A signing key has a proof and can be listed only once in the registry. An X25519 key has no proof, so several agents
can list the same one, each with an entry of its own, and an agent can have X25519 keys only. To find the key for encryption, resolve the DID of the agent;
an X25519 key alone does not identify an agent.

### Complete Registration Example

```javascript
// owner: a funded signer that sends the transactions and owns the agent
async function registerAgent(agentCardRegistry, owner) {
  // 1. Collect the public keys from step 1
  const keys = [
    ecdsaPublicKey,    // ECDSA (65 bytes uncompressed)
    ed25519PublicKey,  // Ed25519 (32 bytes)
    x25519PublicKey,   // X25519 (32 bytes) - KEM for HPKE
  ];

  const keyTypes = [0, 1, 2]; // ECDSA, Ed25519, X25519

  // 2. Prepare agent details
  const agentDetails = {
    did: "did:sage:ethereum:0x1234...5678",
    name: "My AI Agent",
    description: "An intelligent assistant for task automation",
    endpoint: "https://my-agent.example.com/api",
    capabilities: {
      chat: true,
      vision: false,
      codeGen: true,
    },
  };

  // 3. Commit registration
  const { salt } = await commitAgentRegistration(
    agentCardRegistry,
    agentDetails.did,
    keys,
    owner.address,
    owner
  );

  // 4. Reveal registration
  const agentId = await revealAgentRegistration(
    agentCardRegistry,
    owner,
    keys,
    keyTypes,
    salt,
    agentDetails
  );

  // 5. Wait 1 hour, then activate
  setTimeout(async () => {
    await activateAgent(agentCardRegistry, agentId);
  }, 3600000); // 1 hour

  return { agentId, keys };
}
```

---

## Task Validation

### Request Validation

```javascript
async function requestTaskValidation(
  validationRegistry,
  taskId,
  serverAgent,
  resultData
) {
  // Compute result hash
  const dataHash = ethers.keccak256(
    ethers.toUtf8Bytes(JSON.stringify(resultData))
  );

  // Set validation parameters
  const validationType = 0; // STAKE validation
  const deadline = Math.floor(Date.now() / 1000) + 86400; // 24 hours
  const requesterStake = ethers.parseEther("0.01"); // 0.01 ETH

  // Request validation
  const tx = await validationRegistry.requestValidation(
    taskId,
    serverAgent,
    dataHash,
    validationType,
    deadline,
    { value: requesterStake }
  );

  const receipt = await tx.wait();

  // Extract requestId from event
  const event = receipt.logs.find(
    log => log.fragment && log.fragment.name === "ValidationRequested"
  );
  const requestId = event.args.requestId;

  console.log("Validation requested");
  console.log("Request ID:", requestId);

  return requestId;
}
```

### Submit Validation (Validator)

```javascript
async function submitValidation(
  validationRegistry,
  requestId,
  taskData,
  validatorWallet
) {
  // Re-execute task
  const myResult = await executeTask(taskData);

  // Compute hash of my result
  const computedHash = ethers.keccak256(
    ethers.toUtf8Bytes(JSON.stringify(myResult))
  );

  // Submit validation with stake
  const validatorStake = ethers.parseEther("0.1"); // 0.1 ETH

  const tx = await validationRegistry
    .connect(validatorWallet)
    .submitStakeValidation(requestId, computedHash, {
      value: validatorStake,
    });

  await tx.wait();

  console.log("Validation submitted");
}
```

### Listen for Validation Events

```javascript
async function monitorValidationRequests(validationRegistry) {
  // Listen for new validation requests
  validationRegistry.on("ValidationRequested", async (
    requestId,
    taskId,
    serverAgent,
    dataHash,
    validationType,
    stake
  ) => {
    console.log("\n New validation request:");
    console.log("  Request ID:", requestId);
    console.log("  Task ID:", taskId);
    console.log("  Server Agent:", serverAgent);
    console.log("  Data Hash:", dataHash);
    console.log("  Stake:", ethers.formatEther(stake), "ETH");

    // Optionally: Auto-participate in validation
    // await submitValidation(validationRegistry, requestId, taskData, wallet);
  });

  // Listen for validation completion
  validationRegistry.on("ValidationFinalized", (
    requestId,
    result,
    consensusReached
  ) => {
    console.log("\nValidation finalized:");
    console.log("  Request ID:", requestId);
    console.log("  Result:", result ? "SUCCESS" : "FAIL");
    console.log("  Consensus:", consensusReached ? "YES" : "NO");
  });
}
```

### Withdraw Rewards

```javascript
async function withdrawValidationRewards(validationRegistry, wallet) {
  // Check pending withdrawals
  const pending = await validationRegistry.pendingWithdrawals(
    wallet.address
  );

  if (pending > 0) {
    console.log("Pending rewards:", ethers.formatEther(pending), "ETH");

    // Withdraw
    const tx = await validationRegistry.withdraw();
    await tx.wait();

    console.log("Rewards withdrawn");
  } else {
    console.log("No pending rewards");
  }
}
```

---

## Reputation Management

### Commit Task Authorization

```javascript
async function commitTaskAuthorization(
  reputationRegistry,
  taskId,
  serverAgent,
  deadline,
  wallet
) {
  // Generate salt
  const salt = ethers.randomBytes(32);

  // Get chainId
  const network = await wallet.provider.getNetwork();
  const chainId = network.chainId;

  // Compute commit hash
  const commitHash = ethers.keccak256(
    ethers.solidityPacked(
      ["bytes32", "address", "uint256", "bytes32", "uint256"],
      [taskId, serverAgent, deadline, salt, chainId]
    )
  );

  // Submit commitment
  const tx = await reputationRegistry.commitTaskAuthorization(commitHash);
  await tx.wait();

  console.log("Task authorization committed");

  return { salt, commitHash };
}
```

### Reveal Task Authorization

```javascript
async function revealTaskAuthorization(
  reputationRegistry,
  taskId,
  serverAgent,
  deadline,
  salt,
  wallet
) {
  // Wait minimum delay (30 seconds)
  await new Promise(resolve => setTimeout(resolve, 31000));

  // Reveal authorization
  const tx = await reputationRegistry.authorizeTaskWithReveal(
    taskId,
    serverAgent,
    deadline,
    salt
  );

  await tx.wait();

  console.log("Task authorization revealed");
}
```

### Query Agent Reputation

```javascript
async function getAgentReputation(reputationRegistry, agentAddress) {
  const reputation = await reputationRegistry.getAgentReputation(
    agentAddress
  );

  console.log("Agent Reputation:");
  console.log("  Score:", reputation.score.toString());
  console.log("  Total Feedbacks:", reputation.totalFeedbacks.toString());
  console.log("  Last Updated:", new Date(
    reputation.lastUpdated.toNumber() * 1000
  ).toISOString());

  return reputation;
}
```

### Query Task Feedback

```javascript
async function getTaskFeedback(reputationRegistry, taskId) {
  const feedbacks = await reputationRegistry.queryFeedback(taskId, 0, 100);

  console.log(`Found ${feedbacks.length} feedbacks for task ${taskId}`);

  feedbacks.forEach((feedback, index) => {
    console.log(`\nFeedback ${index + 1}:`);
    console.log("  Rating:", feedback.rating.toString());
    console.log("  Success:", feedback.success);
    console.log("  Validator:", feedback.validator);
    console.log("  Timestamp:", new Date(
      feedback.timestamp.toNumber() * 1000
    ).toISOString());
  });

  return feedbacks;
}
```

---

## TEE Key Governance

### Propose TEE Key

```javascript
async function proposeTEEKey(
  teeRegistry,
  teePublicKey,
  attestationURL,
  teeType,
  wallet
) {
  // Compute key hash
  const keyHash = ethers.keccak256(teePublicKey);

  // Proposal stake (1 ETH)
  const proposalStake = ethers.parseEther("1.0");

  // Submit proposal
  const tx = await teeRegistry.proposeTEEKey(
    keyHash,
    attestationURL,
    teeType,
    { value: proposalStake }
  );

  const receipt = await tx.wait();

  // Extract proposalId from event
  const event = receipt.logs.find(
    log => log.fragment && log.fragment.name === "TEEKeyProposed"
  );
  const proposalId = event.args.proposalId;

  console.log("TEE key proposed");
  console.log("Proposal ID:", proposalId);
  console.log("Voting period: 7 days");

  return proposalId;
}
```

### Vote on Proposal

```javascript
async function voteOnProposal(teeRegistry, proposalId, support, wallet) {
  // Check if already voted
  const voteInfo = await teeRegistry.getVoteInfo(proposalId, wallet.address);

  if (voteInfo.hasVoted) {
    console.log("You have already voted on this proposal");
    return;
  }

  // Cast vote
  const tx = await teeRegistry.vote(proposalId, support);
  await tx.wait();

  console.log("Vote cast");
  console.log("  Support:", support ? "FOR" : "AGAINST");
}
```

### Execute Proposal

```javascript
async function executeProposal(teeRegistry, proposalId) {
  // Check proposal status
  const status = await teeRegistry.getProposalStatus(proposalId);

  console.log("Proposal Status:");
  console.log("  Votes For:", status.votesFor.toString());
  console.log("  Votes Against:", status.votesAgainst.toString());
  console.log("  Participation:", status.participationRate.toString(), "%");
  console.log("  Approval:", status.approvalRate.toString(), "%");
  console.log("  Can Execute:", status.canExecute);

  if (!status.canExecute) {
    console.log("Cannot execute yet. Voting period not ended.");
    return;
  }

  // Execute proposal
  const tx = await teeRegistry.executeProposal(proposalId);
  const receipt = await tx.wait();

  // Check result
  const event = receipt.logs.find(
    log => log.fragment && log.fragment.name === "ProposalExecuted"
  );
  const approved = event.args.approved;

  if (approved) {
    console.log("Proposal APPROVED - TEE key is now trusted");
  } else {
    console.log("Proposal REJECTED - Stake slashed");
  }

  return approved;
}
```

---

## Code Examples

### Complete Client Flow

```javascript
// complete-client-flow.js

const { ethers } = require("ethers");

async function main() {
  // 1. Setup
  const provider = new ethers.JsonRpcProvider(process.env.SEPOLIA_RPC_URL);
  const wallet = new ethers.Wallet(process.env.PRIVATE_KEY, provider);

  // Load contracts
  const sageRegistry = new ethers.Contract(
    SAGE_REGISTRY_ADDRESS,
    SAGE_REGISTRY_ABI,
    wallet
  );
  const validationRegistry = new ethers.Contract(
    VALIDATION_REGISTRY_ADDRESS,
    VALIDATION_REGISTRY_ABI,
    wallet
  );

  // 2. Register Agent (if not already registered)
  console.log("Step 1: Registering agent...");
  const { agentId, agentWallet } = await registerAgent();

  // 3. Execute Task
  console.log("\nStep 2: Executing task...");
  const taskId = ethers.randomBytes(32);
  const taskResult = await executeMyTask(taskId);

  // 4. Request Validation
  console.log("\nStep 3: Requesting validation...");
  const requestId = await requestTaskValidation(
    validationRegistry,
    taskId,
    agentWallet.address,
    taskResult
  );

  // 5. Wait for Validators
  console.log("\nStep 4: Waiting for validators...");
  await monitorValidationRequests(validationRegistry);

  // 6. Check Result (after finalization)
  console.log("\nStep 5: Checking validation result...");
  // Event listeners will notify when finalized

  console.log("\nComplete flow executed successfully!");
}

main().catch(console.error);
```

### Complete Validator Flow

```javascript
// complete-validator-flow.js

async function validatorMain() {
  // 1. Setup
  const provider = new ethers.JsonRpcProvider(process.env.SEPOLIA_RPC_URL);
  const validatorWallet = new ethers.Wallet(
    process.env.VALIDATOR_PRIVATE_KEY,
    provider
  );

  const validationRegistry = new ethers.Contract(
    VALIDATION_REGISTRY_ADDRESS,
    VALIDATION_REGISTRY_ABI,
    validatorWallet
  );

  // 2. Register as agent (validator must be registered)
  console.log("Registering validator agent...");
  await registerAgent();

  // 3. Listen for validation requests
  console.log("Listening for validation requests...");

  validationRegistry.on("ValidationRequested", async (
    requestId,
    taskId,
    serverAgent,
    dataHash
  ) => {
    try {
      console.log(`\n New validation request: ${requestId}`);

      // 4. Fetch task parameters (from off-chain source)
      const taskParams = await fetchTaskParameters(taskId);

      // 5. Re-execute task
      console.log("Re-executing task...");
      const myResult = await executeTask(taskParams);

      // 6. Submit validation
      console.log("Submitting validation...");
      await submitValidation(
        validationRegistry,
        requestId,
        myResult,
        validatorWallet
      );

      console.log("Validation submitted successfully");

    } catch (error) {
      console.error("Error processing validation:", error);
    }
  });

  // 7. Periodically withdraw rewards
  setInterval(async () => {
    await withdrawValidationRewards(validationRegistry, validatorWallet);
  }, 3600000); // Every hour

  console.log("Validator is now active and listening...");
}

validatorMain().catch(console.error);
```

---

## Best Practices

### Security

1. **Never expose private keys**
   ```javascript
   // Bad
   const PRIVATE_KEY = "0x1234...";

   // Good
   const PRIVATE_KEY = process.env.PRIVATE_KEY;
   ```

2. **Always use commit-reveal for sensitive operations**
   ```javascript
   // Register agents with commit-reveal
   await commitRegistration(hash);
   await sleep(61000); // Wait minimum delay
   await registerWithReveal(params, salt);
   ```

3. **Validate all inputs before submitting transactions**
   ```javascript
   // Validate before submission
   if (!ethers.isAddress(serverAgent)) {
     throw new Error("Invalid server agent address");
   }
   if (deadline <= Date.now() / 1000) {
     throw new Error("Deadline must be in the future");
   }
   ```

4. **Handle transaction failures gracefully**
   ```javascript
   try {
     const tx = await contract.someFunction();
     await tx.wait();
   } catch (error) {
     if (error.code === 'INSUFFICIENT_FUNDS') {
       console.error("Not enough ETH for gas");
     } else {
       console.error("Transaction failed:", error.message);
     }
   }
   ```

### Gas Optimization

1. **Batch read operations**
   ```javascript
   // Multiple calls
   const agent1 = await registry.getAgent(id1);
   const agent2 = await registry.getAgent(id2);

   // Batch with multicall
   const [agent1, agent2] = await Promise.all([
     registry.getAgent(id1),
     registry.getAgent(id2),
   ]);
   ```

2. **Use appropriate gas limits**
   ```javascript
   const tx = await contract.someFunction({
     gasLimit: 300000, // Set reasonable limit
   });
   ```

   Set none for `registerAgentWithParams`. A limit turns off the gas estimate, which stops a registration that would
   fail before it is sent; see "When a registration did not happen" in step 2.

3. **Monitor gas prices**
   ```javascript
   const feeData = await provider.getFeeData();
   console.log("Current gas price:", ethers.formatUnits(feeData.gasPrice, "gwei"), "gwei");
   ```

### Error Handling

1. **Check for custom errors**
   ```javascript
   try {
     await registry.commitRegistration(hash);
   } catch (error) {
     if (error.message.includes("AlreadyCommitted")) {
       console.log("You have an active commitment");
     } else if (error.message.includes("InvalidCommitHash")) {
       console.log("Invalid commit hash");
     } else {
       throw error;
     }
   }
   ```

2. **Wait for confirmations on critical operations**
   ```javascript
   const tx = await registry.registerAgent(...);
   const receipt = await tx.wait(2); // Wait for 2 confirmations
   ```

### Testing

1. **Test on testnet first**
   ```javascript
   // Always test on Sepolia before mainnet
   const NETWORK = process.env.NETWORK || "sepolia";
   ```

2. **Use realistic test data**
   ```javascript
   const testAgent = {
     did: "did:sage:ethereum:test-agent-" + Date.now(),
     name: "Test Agent",
     description: "For testing only",
     endpoint: "https://test.example.com",
   };
   ```

---

## Troubleshooting

### Common Issues

#### Issue: "Request not found"

**Cause**: Trying to submit validation for non-existent request

**Solution**:
```javascript
// Check if request exists
const request = await validationRegistry.getValidationRequest(requestId);
if (request.timestamp === 0) {
  console.error("Request does not exist");
}
```

#### Issue: "RevealTooSoon" or "RevealTooLate"

**Cause**: Not waiting minimum delay or exceeding maximum delay

**Solution**:
```javascript
// Check commitment timing
const commitment = await registry.registrationCommitments(wallet.address);
const now = Math.floor(Date.now() / 1000);
const minTime = Number(commitment.timestamp) + 60; // MIN_DELAY
const maxTime = Number(commitment.timestamp) + 3600; // MAX_DELAY

if (now < minTime) {
  console.log(`Wait ${minTime - now} more seconds`);
} else if (now > maxTime) {
  console.error("Commitment expired; commit again, the deposit still counts");
}
```

#### Issue: "Maximum validators reached"

**Cause**: Too many validators already submitted

**Solution**:
```javascript
// Check validator count before submitting
const responses = await validationRegistry.getValidationResponses(requestId);
if (responses.length >= 100) {
  console.log("Maximum validators reached for this request");
}
```

#### Issue: Transaction reverts with no reason

**Cause**: Gas estimation failure or contract logic error

**Solution**:
```javascript
// Use try-catch and check contract state
try {
  const tx = await contract.someFunction({
    gasLimit: 500000, // Manual gas limit
  });
  await tx.wait();
} catch (error) {
  console.error("Full error:", error);

  // Check if agent is active
  const isActive = await registry.isAgentActive(agentId);
  console.log("Agent active:", isActive);
}
```

### Getting Help

1. **Check documentation**: Review NatSpec comments in contract code
2. **View on Etherscan**: Inspect transactions and events
3. **GitHub Issues**: https://github.com/sage-x-project/sage/issues
4. **Discord**: Join our developer community

---

## Summary

This integration guide covers:

**Environment Setup**: Tools and configuration
**Agent Registration**: Complete commit-reveal flow
**Task Validation**: Request, submit, and monitor
**Reputation Management**: Authorization and queries
**Governance**: TEE key proposals and voting
**Code Examples**: Complete client and validator flows
**Best Practices**: Security, gas optimization, testing
**Troubleshooting**: Common issues and solutions

**Next Steps**:
1. Set up your development environment
2. Generate multi-key pairs (ECDSA, Ed25519, X25519)
3. Register a test agent on Sepolia with KEM public key
4. Wait for 1-hour activation time-lock
5. Activate your agent and start accepting tasks
6. Submit validation requests and monitor events

For detailed API documentation, see the NatSpec comments in the contract source code.

---

## Key Changes in v2.0 (AgentCard Architecture)

### Major Updates
- **Multi-Key Support**: Register agents with ECDSA, Ed25519, and X25519 keys
- **KEM Integration**: X25519 public key storage for HPKE encryption
- **RegistrationParams Struct**: Simplified registration API
- **Native ERC-8004**: Direct interface implementation, no adapter needed
- **Time-Locked Activation**: 1-hour delay for community review
- **Stake Requirement**: 0.01 ETH stake for registration, returned to the owner when the agent is closed
- **Rate Limiting**: 24 registrations per day per address

### Migration from SageRegistryV3
If migrating from V3, note these changes:
1. Contract name: `SageRegistryV3` -> `AgentCardRegistry`
2. Registration: Single-key -> Multi-key (array of keys)
3. Activation: Immediate -> Time-locked (1 hour)
4. Stake: Optional -> Required (0.01 ETH)
5. API: Direct function calls -> RegistrationParams struct

---

**Document Version**: 2.0 (AgentCard Architecture)
**Last Updated**: 2026-12-25
**Status**: Current
**Solidity Version**: 0.8.20
