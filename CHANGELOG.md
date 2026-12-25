# Changelog

## Unreleased

- **Breaking (v1):** `AgentCardRegistry` verifies the key proofs of SAGE
  0.9.0-draft.1.1 (chapter 06 section 4) for secp256k1 and Ed25519 keys in
  `registerAgentWithParams` and `addKey`, and no longer accepts the EIP-191
  registration signature. secp256k1 keys must be 65 bytes (`0x04 || X || Y`).
  The constructor takes the address of the new `Ed25519Verifier` as its second
  argument. `revokeKey` reverts for a key that the agent does not list and
  clears a revoked KEM key; the other keys keep their order. `updateKEMKey`
  lists the new key and revokes the one it replaces. Not deployed yet; see
  `v1/docs/DEPLOYMENTS.md`.
- **Breaking (v1):** after a deactivation only the owner of an agent or an
  approved operator may activate it, and `activateAgent` stops while the
  registry is paused. `setActivationDelay` accepts at most 7 days. Not deployed
  yet.
- **Breaking (v1):** the ether sent with `commitRegistration` is the deposit of
  the account. It counts towards its later commitments, and all of it becomes
  the stake of the agent, whatever `registrationStake` is by then. The new
  `withdrawDeposit()` ends the commitment and returns the deposit, and
  `commitmentDeposits(address)` returns the amount. Not deployed yet.
- **Breaking (v1):** a deactivation no longer returns the stake. It only sets the
  agent inactive, can be repeated and can be undone. The new
  `closeAgent(bytes32)` ends an inactive agent for good and returns the stake to
  the owner, 30 days or more after the registration; it emits `AgentClosed`, and
  `agentClosed(bytes32)` tells whether an agent is closed. `closeAgent`,
  `withdrawDeposit` and deactivations work while the registry is paused. Not
  deployed yet.
- **Breaking (v1):** X25519 keys take no proof, as chapter 06 section 4 defines:
  `registerAgentWithParams`, `addKey` and `updateKEMKey` accept only an empty
  `signature` for them. The identifier (`keyHash`) of an X25519 key includes the
  agent, so several agents can list the same key. Not deployed yet.
- **Breaking (v1):** `AgentCardVerifyHook` accepts a DID in its canonical form
  only, `did:sage:ethereum:` and an identifier in the grammar of chapter 06
  section 1, with at most 256 bytes. Only the owner of the hook can call
  `markKeyUsed`; the registry does not call it. The ABI of the hook does not
  change. Not deployed yet.
- **Breaking (v1):** a closed agent is final: `addKey`, `revokeKey`,
  `updateKEMKey`, `updateAgent` and `updateAgentEndpoint` refuse it with "Agent
  already closed". `updatedAt` and `agentNonce` now change with every change of
  an agent: keys, updates, activation, deactivation and closing. `revokeKey`
  works while the registry is paused. `withdrawDeposit` also ends a commitment
  without a deposit. The constructor and `setVerifyHook` accept only a contract
  as the hook. Not deployed yet.
- **v1:** `AgentCardRegistry` emits the new events `RegistrationStakeUpdated`,
  `ActivationDelayUpdated` and `VerifyHookUpdated`, each with the old and the new
  value.
- **v1 scripts:** `deploy-agentcard.js`, `deploy-all-contracts.js`,
  `deploy-erc8004.js` and `verify-agentcard.js` run with Hardhat 3 and share one
  implementation. They compare the chain ID of the node, need the RPC URL and the
  key in the environment, and do not print them. The deployment tries the Ed25519
  verifier before it deploys the registry and offers registry and hook to
  `NEW_OWNER_ADDRESS`. On a public network it compiles all contracts again and
  needs a commit that a remote-tracking branch contains.
- **v1 records:** a run writes each address before it sends the transaction and
  marks the record as complete at the end. A new deployment stops while the
  record of an unfinished one exists. A record holds the commit, the owners and,
  for each contract, the compiler settings and the hash of the complete compiler
  input; `verify-agentcard.js` refuses an incomplete record and another input.
  `deploy-all-contracts.js` writes one record each for AgentCard, ERC-8004 and
  governance instead of `<network>-complete-latest.json`. A run on the simulated
  network of Hardhat saves nothing, and `npm run clean:deployments` removes only
  the records of the local node.
- **v1 configuration:** `VIA_IR`, `OPTIMIZER_RUNS` and `COVERAGE` do not change
  the compiler settings any more, both build profiles have the same settings, and
  the Kaia mainnets need `MAINNET_PRIVATE_KEY` like the other mainnets.
  `ETHERSCAN_API_KEY` is the key for all explorers of Etherscan. `npm run
  coverage` works again.
- Added `v1/abi/Ed25519Verifier.json`, and vendored the Ed25519 part of Smooth
  CryptoLib at `d714e98` in `v1/ethereum/contracts/vendor/scl`.
- Reorganised the repository by spec version. `v1/` (0.9.0-draft.1) holds the
  AgentCard, ERC-8004 and governance Hardhat project, the Solana programs,
  `abi/` and `examples/`; `v2/` (0.9.0-draft.2) and `v3/` (0.10.0) have no
  contracts; `v4/` (0.11.0 draft) holds the chain Registry, its component
  tests, scripts, Sepolia record and research. Each folder has a `README.md`
  and `docs/DEPLOYMENTS.md`. The Go bindings now read `v1/abi/`.
- Split CI into `v1-*` and `v4-*` workflows. The Slither triage of the chain
  Registry runs on its own Hardhat project in `v4/ethereum`; v1 has a plain
  Slither job.
- Re-pinned the v4 runtime tool hashes after the runtime checkers learnt to
  read `.github/workflows/v4-*.yml` from the git top level. Contract sources,
  the compiler and source unit names are unchanged, so the compiled bytecode
  still matches the 2026-10-23 Sepolia deployment.

- Imported `contracts/` from the `sage` repository with history (git subtree
  split, 80 commits).
- Added `abi/` with the exported ABI of the ten deployable contracts and
  `scripts/export-abi.sh`; CI fails when the sources and `abi/` drift.
- Added workflows: Hardhat lint/compile/test, Slither (blocking on High),
  npm licence check, Solana formatting check, and an ABI archive release on
  `v*` tags. Dependabot covers npm, cargo and GitHub Actions.
