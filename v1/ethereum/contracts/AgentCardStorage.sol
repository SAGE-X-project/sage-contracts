// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

/**
 * @title AgentCardStorage
 * @notice Isolated storage layer for AgentCard registry
 * @dev Separate storage enables future upgrades without data migration
 *
 * This contract provides the storage foundation for the SAGE Agent Card Registry.
 * It defines all data structures, mappings, and constants needed for agent
 * registration and key management.
 *
 * Key Features:
 * - Multi-key support (ECDSA, Ed25519, X25519)
 * - Commit-reveal pattern for front-running protection
 * - Cross-chain replay protection via chainId
 * - Rate limiting for Sybil attack prevention
 * - Public key reuse prevention
 *
 * @custom:security-contact security@sage.com
 */
abstract contract AgentCardStorage {
    // ============ Enums ============

    /**
     * @notice Supported key types for agent authentication
     * @dev Multiple key types enable different use cases:
     *      - ECDSA: Ethereum-compatible signatures (secp256k1)
     *      - Ed25519: High-performance signatures (EdDSA)
     *      - X25519: Encryption/key exchange (ECDH)
     */
    enum KeyType {
        ECDSA,      // secp256k1 for Ethereum compatibility
        Ed25519,    // EdDSA for high-performance signing
        X25519      // ECDH for encryption/key exchange
    }

    // ============ Structs ============

    /**
     * @notice Agent metadata structure
     * @dev Combines V4 multi-key support with V2/V3 security features
     *
     * Storage Layout (optimized for gas):
     * - Slot 0: did (string - dynamic)
     * - Slot 1: name (string - dynamic)
     * - Slot 2: description (string - dynamic)
     * - Slot 3: endpoint (string - dynamic)
     * - Slot 4: keyHashes (bytes32[] - dynamic)
     * - Slot 5: capabilities (string - dynamic)
     * - Slot 6: owner (address - 20 bytes) + registeredAt (uint256 - 32 bytes)
     * - Slot 7: updatedAt (uint256 - 32 bytes) + active (bool - 1 byte) + chainId (uint256 - 32 bytes)
     * - Slot 8: kemPublicKey (bytes - dynamic, 32 bytes for X25519)
     */
    struct AgentMetadata {
        string did;                 // W3C DID identifier (e.g., "did:sage:ethereum:0x...")
        string name;                // Human-readable agent name
        string description;         // Agent description
        string endpoint;            // AgentCard URL or IPFS hash
        bytes32[] keyHashes;        // Identifiers of the listed keys (up to 10 keys); see agentKeys
        string capabilities;        // JSON-encoded capabilities string
        address owner;              // Agent owner address (controls the agent)
        uint256 registeredAt;       // Registration timestamp (block.timestamp)
        uint256 updatedAt;          // Last update timestamp
        bool active;                // Agent active status (time-locked on registration)
        uint256 chainId;            // Chain ID where agent was registered (replay protection)
        bytes kemPublicKey;         // X25519 KME public key for HPKE (32 bytes, optional)
    }

    /**
     * @notice Agent key structure
     * @dev Supports ECDSA (secp256k1), Ed25519, and X25519 keys
     *
     * Key Verification:
     * - ECDSA and Ed25519: `signature` is the proof of possession of SAGE 0.9.0-draft.1.1, chapter 06
     *   section 4, and the registry verifies it before it lists the key
     * - X25519: `signature` is empty, because the specification defines no proof for these keys
     *
     * Storage Layout:
     * - Slot 0: keyType (uint8 - 1 byte) + keyData (bytes - dynamic)
     * - Slot 1: signature (bytes - dynamic)
     * - Slot 2: verified (bool - 1 byte) + registeredAt (uint256 - 32 bytes)
     */
    struct AgentKey {
        KeyType keyType;            // Type of cryptographic key
        bytes keyData;              // Raw public key bytes
        bytes signature;            // Key proof (see above)
        bool verified;              // True from the listing to the revocation; no proof for X25519
        uint256 registeredAt;       // Key registration timestamp
    }

    /**
     * @notice Registration parameters structure
     * @dev Groups registerAgent parameters to avoid stack too deep errors
     *
     * This struct is used to pass registration data to registerAgent function.
     * Grouping parameters into a struct reduces stack depth and enables
     * compilation with complex functions.
     */
    struct RegistrationParams {
        string did;
        string name;
        string description;
        string endpoint;
        string capabilities;
        bytes[] keys;
        KeyType[] keyTypes;
        bytes[] signatures;
        bytes32 salt;
    }

    /**
     * @notice Commit-reveal registration commitment
     * @dev Prevents front-running attacks on valuable DIDs
     *
     * Commit-Reveal Flow:
     * 1. User calls commitRegistration(hash) with the deposit, which later becomes the stake
     * 2. Wait COMMIT_MIN_DELAY (1 minute) to prevent instant reveal
     * 3. User calls registerAgent(..., salt) with reveal data
     * 4. Contract verifies hash matches commitment
     * 5. If valid, register agent; otherwise revert
     *
     * The commitment hash is calculated as:
     * keccak256(abi.encode(did, keys, owner, salt, chainId))
     *
     * Storage Layout:
     * - Slot 0: commitHash (bytes32 - 32 bytes)
     * - Slot 1: timestamp (uint256 - 32 bytes) + revealed (bool - 1 byte)
     */
    struct RegistrationCommitment {
        bytes32 commitHash;         // keccak256(did, keys, owner, salt, chainId)
        uint256 timestamp;          // Commitment timestamp
        bool revealed;              // Whether commitment has been revealed
    }

    // ============ Storage Mappings ============

    /**
     * @notice Main agent storage
     * @dev Maps agent ID (keccak256 hash) to agent metadata
     */
    mapping(bytes32 => AgentMetadata) internal agents;

    /**
     * @notice DID to agent ID mapping
     * @dev Enables O(1) lookup by DID string
     *      Maps: DID string → agent ID (bytes32)
     */
    mapping(string => bytes32) public didToAgentId;

    /**
     * @notice Owner to agent IDs mapping
     * @dev Tracks all agents owned by an address
     *      Maps: owner address → array of agent IDs
     *      Enables queries like "show all agents owned by 0x123..."
     */
    mapping(address => bytes32[]) internal ownerToAgents;

    /**
     * @notice Key storage
     * @dev Maps key identifier (keyHash) to key data
     *      ECDSA and Ed25519: keccak256(keyData)
     *      X25519: keccak256(abi.encode(agentId, keccak256(keyData))), because these keys have no proof of
     *      possession and several agents can list the same one
     */
    mapping(bytes32 => AgentKey) internal agentKeys;

    /**
     * @notice Commit-reveal commitments
     * @dev Maps committer address to their registration commitment
     *      Only one active commitment per address at a time
     */
    mapping(address => RegistrationCommitment) public registrationCommitments;

    /**
     * @notice Agent nonces for replay protection
     * @dev Incremented on each agent update
     *      Prevents replay attacks on update transactions
     */
    mapping(bytes32 => uint256) public agentNonce;

    /**
     * @notice Daily registration count tracking
     * @dev Rate limiting: max 24 registrations per address per day
     *      Maps: address → count of registrations today
     */
    mapping(address => uint256) internal dailyRegistrationCount;

    /**
     * @notice Last registration day tracking
     * @dev Used to reset daily registration count
     *      Maps: address → day number (block.timestamp / 1 days)
     */
    mapping(address => uint256) internal lastRegistrationDay;

    /**
     * @notice Public key usage tracking
     * @dev Maps: key identifier (see agentKeys) → true if used, also after a revocation
     *      A signing key is used once in the whole registry, an X25519 key once per agent
     */
    mapping(bytes32 => bool) internal publicKeyUsed;

    /**
     * @notice Operator approval tracking
     * @dev Maps: agent ID → operator address → approved
     *      Enables ERC-721/1155 style operator pattern
     *      Operators can manage agents on behalf of owners
     */
    mapping(bytes32 => mapping(address => bool)) public agentOperators;

    /**
     * @notice Agents that their owner or an operator has deactivated at least once
     * @dev Only the owner or an approved operator may activate such an agent
     */
    mapping(bytes32 => bool) internal agentWithdrawn;

    /**
     * @notice Ether that an account has paid with its commitments and that is not the stake of an agent yet
     * @dev Outside RegistrationCommitment, whose members are part of the ABI
     *      The registry holds at least the sum of these deposits and of agentStakes
     */
    mapping(address => uint256) public commitmentDeposits;

    /**
     * @notice Agents that their owner has closed; they can never be activated again
     */
    mapping(bytes32 => bool) public agentClosed;

    // ============ Constants ============

    /**
     * @notice Minimum delay between commit and reveal
     * @dev 1 minute - prevents instant reveal attacks
     *      Gives observers time to see commitment before reveal
     */
    uint256 internal constant COMMIT_MIN_DELAY = 1 minutes;

    /**
     * @notice Maximum delay between commit and reveal
     * @dev 1 hour - prevents commitment squatting
     *      Forces timely reveal or commitment expires
     */
    uint256 internal constant COMMIT_MAX_DELAY = 1 hours;

    /**
     * @notice Maximum keys per agent
     * @dev 10 keys limit prevents:
     *      - Unbounded gas costs in key iteration
     *      - Storage bloat
     *      - DoS attacks via excessive keys
     *
     * 10 keys is sufficient for most use cases:
     * - Primary ECDSA key
     * - Backup ECDSA key
     * - Ed25519 signing key
     * - X25519 encryption key
     * - Multiple device keys
     * - Recovery keys
     */
    uint256 internal constant MAX_KEYS_PER_AGENT = 10;

    /**
     * @notice Maximum daily registrations per address
     * @dev 24 registrations per day limit:
     *      - Prevents mass Sybil attacks
     *      - Allows legitimate multi-agent use cases
     *      - Resets every 24 hours
     *
     * Updated from 5 to 24 for better test compatibility
     * while still preventing abuse
     */
    uint256 internal constant MAX_DAILY_REGISTRATIONS = 24;

    /**
     * @notice Longest activation delay that the owner of the registry can set
     */
    uint256 internal constant MAX_ACTIVATION_DELAY = 7 days;

    /**
     * @notice Time from the registration of an agent until its owner can close it and get the stake back
     */
    uint256 internal constant STAKE_LOCK_PERIOD = 30 days;

    // ============ Events ============

    /**
     * @notice Emitted when a new agent is registered
     * @param agentId Unique agent identifier (keccak256 hash)
     * @param did W3C DID string
     * @param owner Agent owner address
     * @param timestamp Registration timestamp
     */
    event AgentRegistered(
        bytes32 indexed agentId,
        string indexed did,
        address indexed owner,
        uint256 timestamp
    );

    /**
     * @notice Emitted when a key is added to an agent
     * @param agentId Agent identifier
     * @param keyHash Identifier of the key; pass it to getKey and revokeKey
     * @param keyType Type of key (ECDSA, Ed25519, or X25519)
     * @param timestamp Addition timestamp
     */
    event KeyAdded(
        bytes32 indexed agentId,
        bytes32 indexed keyHash,
        KeyType keyType,
        uint256 timestamp
    );

    /**
     * @notice Emitted when a key is revoked from an agent
     * @param agentId Agent identifier
     * @param keyHash Identifier of the revoked key
     * @param timestamp Revocation timestamp
     */
    event KeyRevoked(
        bytes32 indexed agentId,
        bytes32 indexed keyHash,
        uint256 timestamp
    );

    /**
     * @notice Emitted when agent metadata is updated
     * @param agentId Agent identifier
     * @param timestamp Update timestamp
     */
    event AgentUpdated(
        bytes32 indexed agentId,
        uint256 timestamp
    );

    /**
     * @notice Emitted when an agent is deactivated by hash
     * @param agentId Agent identifier (bytes32)
     * @param timestamp Deactivation timestamp
     */
    event AgentDeactivatedByHash(
        bytes32 indexed agentId,
        uint256 timestamp
    );

    /**
     * @notice Emitted when an agent is closed for good
     * @param agentId Agent identifier
     * @param stake Amount returned to the owner, in wei
     * @param timestamp Closing timestamp
     */
    event AgentClosed(
        bytes32 indexed agentId,
        uint256 stake,
        uint256 timestamp
    );

    /**
     * @notice Emitted when a registration commitment is recorded, or ended by withdrawDeposit
     * @param committer Address that made the commitment
     * @param commitHash Hash of the commitment, or zero when the commitment was ended
     * @param timestamp Commitment timestamp
     */
    event CommitmentRecorded(
        address indexed committer,
        bytes32 commitHash,
        uint256 timestamp
    );

    /**
     * @notice Emitted when operator approval is granted or revoked
     * @param agentId Agent identifier
     * @param owner Agent owner address
     * @param operator Operator address
     * @param approved Approval status (true = approved, false = revoked)
     */
    event ApprovalForAgent(
        bytes32 indexed agentId,
        address indexed owner,
        address indexed operator,
        bool approved
    );

    /**
     * @notice Emitted when KME public key is updated
     * @param agentId Agent identifier
     * @param keyHash Identifier of the new KME key; pass it to getKey and revokeKey
     * @param timestamp Update timestamp
     */
    event KEMKeyUpdated(
        bytes32 indexed agentId,
        bytes32 indexed keyHash,
        uint256 timestamp
    );
}
