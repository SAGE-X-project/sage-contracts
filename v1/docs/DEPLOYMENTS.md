# v1 deployment history (0.9.0-draft.1)

Facts come only from this repository: the root README, `ethereum/README.md`,
`ethereum/deployments/` and the git history. Cells that the repository does
not record say "unknown". No transaction hash below is guessed.

## Deployments

| Date | Network | Chain ID | Contract | Address | Source commit | Tx / receipt | Verified where | Status |
|---|---|---|---|---|---|---|---|---|
| 2025-11-03 | Ethereum Sepolia | 11155111 | AgentCardRegistry | `0xC7eCF7Ad6ee71CB0d94f0eb00F46f1DDf432a808` | `749c077` (commit that records the deployment) | unknown | Etherscan and Blockscout (commit `749c077` message) | active, known defects (see below); to become superseded |
| 2025-11-03 | Ethereum Sepolia | 11155111 | AgentCardVerifyHook | `0xf3be150cd4EC0819bef95890DeeE0B71d9C94F6b` | `749c077` | unknown | Etherscan and Blockscout | active |
| 2025-11-03 | Ethereum Sepolia | 11155111 | ERC8004IdentityRegistry | `0x5B0763c3649eee889966dF478a73e53Df0420C84` | `749c077` | unknown | Etherscan and Blockscout | active |
| 2025-11-03 | Ethereum Sepolia | 11155111 | ERC8004ReputationRegistry | `0xE953B278fd2378BA4987FE07f71575dd3353C9a8` | `749c077` | unknown | Etherscan and Blockscout | active |
| 2025-11-03 | Ethereum Sepolia | 11155111 | ERC8004ValidationRegistry | `0x97291e2D3023d166878ed45BBD176F92E5Fda098` | `749c077` | unknown | Etherscan and Blockscout | known defect: runs the code from before the access-control fix (sage BACKLOG C-01, fixed later in `c9a6181`); to be redeployed before any mainnet or public demo use |
| 2025-10-26 | Hardhat (local) | 31337 | AgentCardVerifyHook, AgentCardRegistry | see `ethereum/deployments/hardhat-latest.json` | unknown | recorded in `hardhat-latest.json` (local chain only) | none | local test record, not a public deployment |

The deployment commit `749c077` states the ERC8004ValidationRegistry
configuration at deployment: minimum stake 0.01 ETH, minimum validators 3,
consensus threshold 66%. The Go core's `chain.Presets` table in `sage` is the
runtime source of these addresses.

## Known defects

These defects are in the deployed `AgentCardRegistry`. The line numbers refer
to `v1/ethereum/contracts/AgentCardRegistry.sol` at commit `d59fafd`, the last
commit before the fix. The sources now fix all three (see the next section),
but the fixed contract is **not deployed yet**. That deployment gets its own
row above, and the 2025-11-03 AgentCardRegistry row then becomes "superseded".

1. `revokeKey` (lines 307-330) does not check that `keyHash` belongs to the
   caller's agent. The loop removes the hash only if it finds it, but
   `agentKeys[keyHash].verified = false` runs for any hash, so the owner of
   any agent can mark another agent's key unverified.
2. `_verifyKeyOwnership` does not check the SAGE proof of possession that
   spec section 4 requires. For Ed25519 it only checks that the signature is
   64 bytes long.
3. The ECDSA proof (lines 424-438) signs a message built from the chain ID,
   the registry address and the owner address only. It proves control of the
   owner account, not possession of the key being registered.

## Sources ahead of the deployment

The sources implement the contract half of SAGE 0.9.0-draft.1.1 (errata
E06-09, E01-03, E01-04, E01-05 and E04-02). No network runs them yet.

- **Key proofs.** `registerAgentWithParams` and `addKey` verify the proof of
  possession of chapter 06 section 4 for secp256k1 and Ed25519 keys. The
  EIP-191 registration signature is no longer accepted. X25519 keys keep the
  EIP-191 signature of the owner account, because the specification defines no
  proof for them.
- **One encoding.** A secp256k1 key must be the 65 bytes `0x04 || X || Y`.
- **`revokeKey`** reverts for a key that the agent does not list, and clears
  `kemPublicKey` when it revokes that key. The remaining keys keep their order,
  because verifiers select the first eligible key of the list.
- **`updateKEMKey`** lists the new key, and removes and revokes the key it
  replaces.
- **Constructor.** `AgentCardRegistry(hook, ed25519Verifier)`. Deploy
  `Ed25519Verifier` first. The verifier address is immutable.

Measured with Hardhat (solc 0.8.20, shanghai, 200 optimizer runs):

| Item | Value | Limit |
|---|---|---|
| `AgentCardRegistry` runtime size | 22,858 bytes | 24,576 (EIP-170) |
| `Ed25519Verifier` runtime size | 9,247 bytes | 24,576 (EIP-170) |
| Deployment, registry / verifier | about 5.12M / 2.05M gas | 16,777,216 (EIP-7825) |
| Registration with 1 secp256k1 key | about 0.82M gas | same |
| Registration with 1 Ed25519 key | about 1.27M gas | same |
| Registration with 10 Ed25519 keys (the maximum) | about 8.35M gas | same |
| `addKey`, secp256k1 / Ed25519 | about 0.36M / 0.83M gas | same |
| `updateKEMKey` that replaces a key | about 0.32M gas | same |

**Keys that the contract refuses and the Go core accepts.** `Ed25519Verifier`
gives the same verdict as the Go core except for 20 public keys, which it
always refuses: `c*B` for `c` = ±1, ±2, ±3, ±1/2, ±3/2, ±1/3, ±2/3, and
`c*B + T` for `c` = ±1, ±1/2, ±3/2, where `B` is the base point and `T` the
point of order 2. Their private scalars are public knowledge, so no agent can
own such a key. The vendored library computes 14 of the 20 wrongly; the other
six are their negatives, refused together with them by y coordinate.
