# v1 deployment history (0.9.0-draft.1)

Facts come only from this repository: the root README, `ethereum/README.md`,
`ethereum/deployments/` and the git history. Cells that the repository does
not record say "unknown". No transaction hash below is guessed.

## Deployments

| Date | Network | Chain ID | Contract | Address | Source commit | Tx / receipt | Verified where | Status |
|---|---|---|---|---|---|---|---|---|
| 2025-11-03 | Ethereum Sepolia | 11155111 | AgentCardRegistry | `0xC7eCF7Ad6ee71CB0d94f0eb00F46f1DDf432a808` | `749c077` (commit that records the deployment) | unknown | Etherscan and Blockscout (commit `749c077` message) | superseded; must not be used with SAGE 0.9.0 (see below) |
| 2025-11-03 | Ethereum Sepolia | 11155111 | AgentCardVerifyHook | `0xf3be150cd4EC0819bef95890DeeE0B71d9C94F6b` | `749c077` | unknown | Etherscan and Blockscout | superseded, with its registry |
| 2025-11-03 | Ethereum Sepolia | 11155111 | ERC8004IdentityRegistry | `0x5B0763c3649eee889966dF478a73e53Df0420C84` | `749c077` | unknown | Etherscan and Blockscout | active |
| 2025-11-03 | Ethereum Sepolia | 11155111 | ERC8004ReputationRegistry | `0xE953B278fd2378BA4987FE07f71575dd3353C9a8` | `749c077` | unknown | Etherscan and Blockscout | active |
| 2025-11-03 | Ethereum Sepolia | 11155111 | ERC8004ValidationRegistry | `0x97291e2D3023d166878ed45BBD176F92E5Fda098` | `749c077` | unknown | Etherscan and Blockscout | superseded; to be redeployed before any mainnet or public demo use |
| 2025-10-26 | Hardhat (local) | 31337 | AgentCardVerifyHook, AgentCardRegistry | see `ethereum/deployments/hardhat-latest.json` | unknown | recorded in `hardhat-latest.json` (local chain only) | none | local test record, not a public deployment |

The deployment commit `749c077` states the ERC8004ValidationRegistry
configuration at deployment: minimum stake 0.01 ETH, minimum validators 3,
consensus threshold 66%. The Go core's `chain.Presets` table in `sage` is the
runtime source of these addresses.

## Superseded contracts

The `AgentCardRegistry` and `AgentCardVerifyHook` of 2025-11-03 are superseded
and must not be used with SAGE 0.9.0. Their sources are at commit `d59fafd`. The
next section describes the current sources, which **no network runs yet**. Their
deployment gets its own rows above.

## Sources ahead of the deployment

The sources implement the contract half of SAGE 0.9.0-draft.1.1 (errata
E06-09, E01-03, E01-04, E01-05 and E04-02).

The registry is not upgradeable. A new deployment starts empty: agents, used
DIDs and keys, operator approvals, deposits and stakes of an earlier registry do
not count in it, and every owner registers again. A DID, its keys and its proofs
that stand in an earlier registry are public, and nothing reserves them in a new
one, so register there with a new DID and new keys.

- **Key proofs.** `registerAgentWithParams` and `addKey` verify the proof of
  possession of chapter 06 section 4 for secp256k1 and Ed25519 keys. The
  `signature` of an X25519 key must be empty, because the specification defines
  no proof for it. An agent can have X25519 keys only, and such an agent has no
  key with a proof. A proof binds the key to the DID, not to a chain or a
  registry.
- **DID form.** `AgentCardVerifyHook` accepts a DID only in its canonical form
  (chapter 06 section 2), `did:sage:ethereum:` followed by an identifier in the
  grammar of section 1, with at most 256 bytes. The owner of the registry can
  replace the hook, so another grammar needs no new registry.
- **One encoding.** A secp256k1 key must be the 65 bytes `0x04 || X || Y`.
- **`revokeKey`** accepts a key that the agent lists, and clears `kemPublicKey`
  when it revokes that key. The remaining keys keep their order, because
  verifiers select the first eligible key of the list. Only the last key in the
  list cannot be revoked. It can be an X25519 key, so an agent can be left without
  a signing key, and during a pause none can be added.
- **`updateKEMKey`** lists the new key, and removes and revokes the key it
  replaces.
- **Activation.** Anyone may call `activateAgent` for the first activation
  after the delay. Once the owner or an approved operator has deactivated the
  agent, also during the delay, only they may activate it. The delay is the
  `activationDelay` at the registration, not at the commitment, and a later
  change does not move it. `setActivationDelay` accepts at most 7 days.
- **Deposit.** The ether sent with `commitRegistration` is the deposit of the
  account; `commitmentDeposits(account)` returns it. It counts towards the later
  commitments of the account, also after one has expired, and
  `registerAgentWithParams` makes all of it the stake of the agent. A change of
  `registrationStake` applies to later commitments only: a commitment made
  before stays valid with its deposit. `withdrawDeposit()` ends the commitment
  and returns the deposit to the account; it emits `CommitmentRecorded` with a
  zero hash. It also ends a commitment without a deposit, and reverts when there
  is neither. Ether goes back only to the account that paid it, so an account
  that cannot receive ether loses its deposit and its stake for good.
- **Deactivation.** `deactivateAgentByHash` and `deactivateAgent` only set the
  agent inactive. They move no ether, can be repeated by the owner and the
  operators, and `activateAgent` undoes them.
- **Closing.** `closeAgent(agentId)` ends an inactive agent for good and returns
  its stake, which is exactly what its registration paid, to the owner. Only the
  owner can call it, 30 days or more after the registration. An agent without a
  stake can be closed as well. The entry of a closed agent does not change any
  more: `activateAgent`, `addKey`, `revokeKey`, `updateKEMKey`, `updateAgent` and
  `updateAgentEndpoint` refuse it with "Agent already closed". Its DID and its
  signing keys cannot be registered again. `agentClosed(agentId)` returns whether
  an agent is closed, and `AgentClosed` reports it.
- **Changes of an agent.** `updatedAt` is the time of the last change of an
  agent, and `agentNonce(agentId)` counts its changes since the registration: a
  key added, revoked or replaced, an update, an activation, a deactivation, also
  a repeated one, and the closing. Operator approvals do not count.
- **Pause.** While the registry is paused, commitments, registrations,
  activations, agent updates, `addKey` and `updateKEMKey` stop. `revokeKey`,
  deactivations, operator approvals, `closeAgent` and `withdrawDeposit` go on.
- **Settings.** `setRegistrationStake`, `setActivationDelay` and `setVerifyHook`
  report the old and the new value with `RegistrationStakeUpdated`,
  `ActivationDelayUpdated` and `VerifyHookUpdated`. The hook must be a contract.
- **Key identifiers.** The identifier of a key, `keyHash`, is
  `keccak256(keyData)` for secp256k1 and Ed25519, and
  `keccak256(abi.encode(agentId, keccak256(keyData)))` for X25519. A signing
  key has one entry in the registry; an X25519 key, which has no proof, has one
  entry for each agent that lists it. Read identifiers from `keyHashes` or from
  the events instead of computing them from the key.
- **Records in the hook.** The registry asks the hook before a registration and
  writes nothing to it. The owner of the hook can record keys and registrations
  with `markKeyUsed`, and the hook then refuses a recorded key for another owner.
  The registry itself keeps the used keys and the daily limit of commitments.
- **Constructor and order.** Deploy `AgentCardVerifyHook()` and
  `Ed25519Verifier()`, then `AgentCardRegistry(hook, ed25519Verifier)`. The
  verifier address is immutable. `ethereum/scripts/deploy-agentcard.js` and
  `deploy-all-contracts.js` follow this order and try a valid and an invalid
  signature on the verifier before they deploy the registry. The deployer owns
  the registry and the hook. With `NEW_OWNER_ADDRESS` the scripts offer both to
  another address, which has to call `acceptOwnership()` on each of them.
- **Where to deploy from.** Deploy and verify from a clean clone after `npm ci`,
  at a commit that is pushed. The record of a deployment names the commit and the
  hash of the complete compiler input, which includes the dependencies, and the
  verification refuses another input. See
  [`ethereum/README.md`](../ethereum/README.md#deployment).

Runtime sizes (solc 0.8.20, shanghai, 200 optimizer runs):

| Contract | Size | Limit |
|---|---|---|
| `AgentCardRegistry` / `AgentCardVerifyHook` | 23,041 / 3,776 bytes | 24,576 (EIP-170) |
| `Ed25519Verifier` | 9,247 bytes | 24,576 (EIP-170) |

Gas depends on the rules of the network. Amsterdam, in force on Sepolia since
2026-10-06, charges much more for new state (EIP-8037):

| Transaction | Before Amsterdam | Amsterdam |
|---|---|---|
| Deployment, registry / verifier / hook | about 5.17M / 2.05M / 0.90M | about 36.4M / 14.5M / 6.2M |
| `commitRegistration`, first of an account / `withdrawDeposit` | about 144,000 / 42,000 | about 584,000 / 62,000 |
| Registration with 1 secp256k1 key, DID of 60 / 256 bytes | about 0.85M / 1.09M | about 3.6M / 4.4M |
| Registration with 1 Ed25519 key | about 1.31M | about 3.9M |
| Registration with 10 Ed25519 keys (the maximum) | about 8.42M | about 18.9M |
| `addKey`, secp256k1 / Ed25519 | about 0.39M / 0.84M | about 1.4M / 1.7M |
| `updateKEMKey` that replaces a key | about 0.22M | about 0.77M |
| `activateAgent` / first `deactivateAgentByHash` / `closeAgent` | about 70,000 / 63,000 / 73,000 | about 166,000 / 160,000 / 172,000 |

Measured with anvil 1.11.0 (`--hardfork osaka` and `--hardfork amsterdam`) for an
agent with a short name and description and without capabilities. Longer texts
add to a registration. Nodes of Sepolia estimated 57.5M gas for the three
deployments on 2026-12-31, anvil used 57.1M.

Before Amsterdam a transaction can use at most 16,777,216 gas (EIP-7825). Since
Amsterdam this limit does not count the gas for new state, so the deployment of
the registry and a registration with 10 keys fit into one transaction.

**Keys that the contract refuses and the Go core accepts.** `Ed25519Verifier`
gives the same verdict as the Go core except for 20 public keys, which it
always refuses: `c*B` for `c` = ±1, ±2, ±3, ±1/2, ±3/2, ±1/3, ±2/3, and
`c*B + T` for `c` = ±1, ±1/2, ±3/2, where `B` is the base point and `T` the
point of order 2. Their private scalars are public knowledge, so no agent can
own such a key. The vendored library computes 14 of the 20 wrongly; the other
six are their negatives, refused together with them by y coordinate.
