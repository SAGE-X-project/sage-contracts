// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

/**
 * @title AgentCardStorage
 * @notice State, types, constants and events of AgentCardRegistry
 * @dev Kept apart from the logic to make both easier to read. The registry is not upgradeable: another
 *      deployment starts with empty storage and takes nothing over from this one.
 *
 * Key Features:
 * - Multi-key support (ECDSA, Ed25519, X25519)
 * - Commit-reveal pattern for front-running protection
 * - Commitments that are bound to one chain
 * - Daily limit of commitments per account
 * - Public key reuse prevention
 *
 * @custom:security-contact https://github.com/SAGE-X-project/sage/security/advisories/new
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
     * @dev updatedAt starts as registeredAt. Every later call that changes the entry sets it: activation,
     *      deactivation, closing, and every change of the keys, the endpoint or the capabilities.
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
        uint256 updatedAt;          // Time of the last change (see above)
        bool active;                // Agent active status (time-locked on registration)
        uint256 chainId;            // Chain ID where agent was registered
        bytes kemPublicKey;         // X25519 KEM public key for HPKE (32 bytes, or empty)
    }

    /**
     * @notice Agent key structure
     * @dev Supports ECDSA (secp256k1), Ed25519, and X25519 keys
     *
     * Key Verification:
     * - ECDSA and Ed25519: `signature` is the proof of possession of SAGE 0.9.0-draft.1.1, chapter 06
     *   section 4, and the registry verifies it before it lists the key
     * - X25519: `signature` is empty, because the specification defines no proof for these keys
     */
    struct AgentKey {
        KeyType keyType;            // Type of cryptographic key
        bytes keyData;              // Raw public key bytes
        bytes signature;            // Key proof (see above)
        bool verified;              // True from the listing to the revocation; no proof for X25519
        uint256 registeredAt;       // Key registration timestamp
    }

    /**
     * @notice Parameters of registerAgentWithParams
     * @dev One struct keeps the function within the stack limit. keys, keyTypes and signatures have the same
     *      length, and equal positions belong together.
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
     * @dev Hides the DID and the keys until the registration
     *
     * Commit-Reveal Flow:
     * 1. The account calls commitRegistration(hash) with the deposit, which later becomes the stake
     * 2. It waits COMMIT_MIN_DELAY (1 minute) or longer, but at most COMMIT_MAX_DELAY (1 hour)
     * 3. It calls registerAgentWithParams with the DID, the keys and the salt
     * 4. The registry compares them with the hash, and registers the agent or reverts
     *
     * The commitment hash is calculated as:
     * keccak256(abi.encode(did, keys, owner, salt, chainId))
     */
    struct RegistrationCommitment {
        bytes32 commitHash;         // See above
        uint256 timestamp;          // Commitment timestamp
        bool revealed;              // True after the registration, which uses the commitment up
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
     * @notice Number of changes of an agent's entry since its registration
     * @dev Grows by one whenever updatedAt is set, so clients can also tell two changes in one block apart. The
     *      registry never reads it. It has nothing to do with the replay of transactions, which the nonce of the
     *      sending account rules out.
     */
    mapping(bytes32 => uint256) public agentNonce;

    /**
     * @notice Commitments of an account on its last day with a commitment
     * @dev Counts calls of commitRegistration, whether a registration follows or not; see
     *      MAX_DAILY_REGISTRATIONS
     */
    mapping(address => uint256) internal dailyRegistrationCount;

    /**
     * @notice The last day on which an account made a commitment
     * @dev Maps: address → day number (block.timestamp / 1 days). dailyRegistrationCount starts again on
     *      another day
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
     *      See AgentCardRegistry.setApprovalForAgent for what an operator can do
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
     * @notice Agents that their owner has closed
     * @dev Final: nobody can activate such an agent or change its keys and data
     */
    mapping(bytes32 => bool) public agentClosed;

    // ============ Constants ============

    /**
     * @notice Minimum delay between commit and reveal
     * @dev 1 minute. The commitment is in an earlier block than the registration that shows the DID and the keys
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
     * @notice Maximum commitments of an account per day
     * @dev Commitments count, not registrations: one that expires or is withdrawn counts as well. The count
     *      starts again at 00:00 UTC. The limit holds for one account, not for one person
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
     * @notice Emitted when the KEM public key is updated
     * @param agentId Agent identifier
     * @param keyHash Identifier of the new KEM key; pass it to getKey and revokeKey
     * @param timestamp Update timestamp
     */
    event KEMKeyUpdated(
        bytes32 indexed agentId,
        bytes32 indexed keyHash,
        uint256 timestamp
    );
}
