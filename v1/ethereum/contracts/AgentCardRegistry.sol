// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "./AgentCardStorage.sol";
import "./AgentCardVerifyHook.sol";
import "./erc-8004/interfaces/IERC8004IdentityRegistry.sol";
import "./interfaces/IEd25519Verifier.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";

/**
 * @title AgentCardRegistry
 * @notice Production SAGE registry with multi-key + commit-reveal + ERC-8004 compliance
 * @dev Combines best features from V2, V3, V4 + native ERC-8004 support
 *
 * Features:
 * - Multi-key support (ECDSA, Ed25519, X25519)
 * - Proof of possession for every signing key (SAGE 0.9.0-draft.1.1, chapter 06 section 4)
 * - Commit-reveal pattern (prevents front-running)
 * - Cross-chain replay protection for commitments (key proofs bind the DID only)
 * - Daily limit of commitments per account
 * - Emergency pause mechanism
 * - Stake requirement
 * - Time-locked activation
 * - ERC-8004 compliant interface (native implementation)
 *
 * @custom:security-contact https://github.com/SAGE-X-project/sage/security/advisories/new
 */
contract AgentCardRegistry is
    AgentCardStorage,
    IERC8004IdentityRegistry,
    Pausable,
    ReentrancyGuard,
    Ownable2Step
{
    // ============ State Variables ============

    /// @notice Checks a registration before it happens. The registry only asks it and records nothing in it.
    AgentCardVerifyHook public verifyHook;

    /// @notice Verifies Ed25519 key proofs. It is immutable, so the owner cannot replace the check.
    IEd25519Verifier public immutable ed25519Verifier;

    /// @dev Half of the secp256k1 group order; a signature with a larger s is refused (low-S rule).
    uint256 private constant SECP256K1_HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    // Security parameters
    /// @notice The deposit that a new commitment needs. A commitment made before a change stays valid with the
    ///         deposit it was made with, and the registration does not ask for more.
    uint256 public registrationStake = 0.01 ether;
    /// @notice The time from a registration to the first activation. The value at the registration applies, not
    ///         the one at the commitment, and a later change leaves agentActivationTime as it is.
    uint256 public activationDelay = 1 hours;
    mapping(bytes32 => uint256) public agentActivationTime;
    mapping(bytes32 => uint256) public agentStakes;

    // Reputation system
    mapping(address => AgentReputation) public agentReputations;

    struct AgentReputation {
        uint256 successfulInteractions;
        uint256 failedInteractions;
        uint256 reputationScore;
        bool verified;
    }

    // ============ Modifiers ============

    modifier onlyAgentOwner(bytes32 agentId) {
        require(_isOwnerOrOperator(agentId), "Not agent owner");
        _;
    }

    modifier validDID(string calldata did) {
        require(bytes(did).length > 0, "Empty DID");
        require(didToAgentId[did] == bytes32(0), "DID already registered");
        _;
    }

    // ============ Constructor ============

    constructor(address _verifyHook, address _ed25519Verifier) Ownable(msg.sender) {
        require(_verifyHook.code.length > 0, "Invalid hook address");
        require(_ed25519Verifier.code.length > 0, "Invalid verifier address");
        ed25519Verifier = IEd25519Verifier(_ed25519Verifier);
        verifyHook = AgentCardVerifyHook(_verifyHook);
    }

    // ============ Registration Functions ============

    /**
     * @notice Commit to agent registration (Phase 1)
     * @dev Hides the DID and the keys until the registration. The first registration of a DID or of a signing key
     *      counts, and the sender of a commitment is public. A DID that others can guess, such as one made from
     *      the address of the sender, can therefore be taken before the registration. Use signing keys that were
     *      never published.
     *
     *      The ether sent is the deposit of the caller. It counts towards every later commitment of the caller,
     *      also when the earlier one has expired, and the registration makes all of it the stake of the agent.
     *      Until then withdrawDeposit returns it.
     *
     *      Deposit and stake go back to the account that paid them and to no other. An account that cannot
     *      receive ether, such as a contract without a payable receive function, loses both for good.
     *
     *      An account can make MAX_DAILY_REGISTRATIONS commitments a day.
     * @param commitHash keccak256(abi.encode(did, keys, owner, salt, chainId))
     */
    function commitRegistration(bytes32 commitHash)
        external
        payable
        whenNotPaused
        nonReentrant
    {
        require(commitHash != bytes32(0), "Invalid commit hash");

        uint256 deposit = commitmentDeposits[msg.sender] + msg.value;
        require(deposit >= registrationStake, "Insufficient stake");
        commitmentDeposits[msg.sender] = deposit;

        // Check rate limiting
        uint256 currentDay = block.timestamp / 1 days;
        if (lastRegistrationDay[msg.sender] != currentDay) {
            lastRegistrationDay[msg.sender] = currentDay;
            dailyRegistrationCount[msg.sender] = 0;
        }
        require(
            dailyRegistrationCount[msg.sender] < MAX_DAILY_REGISTRATIONS,
            "Daily registration limit exceeded"
        );
        dailyRegistrationCount[msg.sender]++;

        // Store commitment
        registrationCommitments[msg.sender] = RegistrationCommitment({
            commitHash: commitHash,
            timestamp: block.timestamp,
            revealed: false
        });

        emit CommitmentRecorded(msg.sender, commitHash, block.timestamp);
    }

    /**
     * @notice End the commitment of the caller and get the deposit back
     * @dev Works at any time before the registration, also after the commitment has expired and while the
     *      registry is paused. A commitment without a deposit, which is possible while registrationStake is 0,
     *      ends without a payment.
     */
    function withdrawDeposit() external nonReentrant {
        RegistrationCommitment storage commitment = registrationCommitments[msg.sender];
        uint256 deposit = commitmentDeposits[msg.sender];
        require(deposit > 0 || (commitment.timestamp > 0 && !commitment.revealed), "No deposit");

        delete commitmentDeposits[msg.sender];
        delete registrationCommitments[msg.sender];
        emit CommitmentRecorded(msg.sender, bytes32(0), block.timestamp);

        if (deposit > 0) _payCaller(deposit);
    }

    /**
     * @notice Reveal and register agent (Phase 2) - Secure commit-reveal flow
     * @dev Verifies commitment and registers agent with full security
     * @param params RegistrationParams struct containing all registration data
     */
    function registerAgentWithParams(RegistrationParams calldata params)
        external
        whenNotPaused
        nonReentrant
        validDID(params.did)
        returns (bytes32 agentId)
    {
        // 1. Verify commit-reveal
        RegistrationCommitment storage commitment = registrationCommitments[msg.sender];
        require(commitment.timestamp > 0, "No commitment found");
        require(!commitment.revealed, "Already revealed");
        require(
            block.timestamp >= commitment.timestamp + COMMIT_MIN_DELAY,
            "Reveal too soon"
        );
        require(
            block.timestamp <= commitment.timestamp + COMMIT_MAX_DELAY,
            "Commitment expired"
        );

        // Verify commitment hash
        bytes32 expectedHash = keccak256(abi.encode(
            params.did,
            params.keys,
            msg.sender,
            params.salt,
            block.chainid
        ));
        require(commitment.commitHash == expectedHash, "Invalid reveal");

        // Mark as revealed
        commitment.revealed = true;

        // 2. Validate input
        require(params.keys.length > 0 && params.keys.length <= MAX_KEYS_PER_AGENT, "Invalid key count");
        require(params.keys.length == params.keyTypes.length, "Key type mismatch");
        require(params.keys.length == params.signatures.length, "Signature mismatch");

        // 3. Call verify hook (external validation)
        verifyHook.beforeRegister(params.did, msg.sender, params.keys);

        // 4. Generate agent ID
        agentId = keccak256(abi.encodePacked(params.did, msg.sender, block.timestamp));

        // 5. Store keys and extract X25519 KEM key
        bytes32[] memory keyHashes = new bytes32[](params.keys.length);
        bytes memory kemKey = new bytes(0);  // X25519 KEM public key; stays empty when none is supplied

        for (uint256 i = 0; i < params.keys.length; i++) {
            // Check key reuse
            require(_isUnusedKey(agentId, keccak256(params.keys[i])), "Public key already used");

            // Verify key ownership
            _verifyRegistrationKey(params, i);

            // Extract X25519 key for KEM (only one X25519 key allowed)
            if (params.keyTypes[i] == KeyType.X25519) {
                require(kemKey.length == 0, "Multiple X25519 keys not allowed");
                kemKey = params.keys[i];
            }

            keyHashes[i] = _storeKey(agentId, params.keyTypes[i], params.keys[i], params.signatures[i]);
        }

        // 6. Store agent metadata
        agents[agentId] = AgentMetadata({
            did: params.did,
            name: params.name,
            description: params.description,
            endpoint: params.endpoint,
            keyHashes: keyHashes,
            capabilities: params.capabilities,
            owner: msg.sender,
            registeredAt: block.timestamp,
            updatedAt: block.timestamp,
            active: false,  // Not active yet (time-locked)
            chainId: block.chainid,
            kemPublicKey: kemKey  // X25519 KEM key (empty when none is supplied)
        });

        didToAgentId[params.did] = agentId;
        ownerToAgents[msg.sender].push(agentId);

        // 7. Move the deposit to the agent and set activation time
        agentStakes[agentId] = commitmentDeposits[msg.sender];
        delete commitmentDeposits[msg.sender];
        agentActivationTime[agentId] = block.timestamp + activationDelay;

        // 8. Initialize reputation
        agentReputations[msg.sender] = AgentReputation({
            successfulInteractions: 0,
            failedInteractions: 0,
            reputationScore: 50,  // Start at 50/100
            verified: false
        });

        emit AgentRegistered(agentId, params.did, msg.sender, block.timestamp);

        // Emit KEM key update if X25519 key was provided
        if (kemKey.length > 0) {
            emit KEMKeyUpdated(agentId, _keyHash(agentId, KeyType.X25519, keccak256(kemKey)), block.timestamp);
        }

        return agentId;
    }

    /**
     * @notice Activate agent after time lock expires
     * @dev Anyone can call this for the first activation, which only completes the registration. Once the owner
     *      or an approved operator has deactivated the agent, even during the delay, only they can activate it,
     *      because an inactive agent must not be trusted (chapter 06 section 3). Nobody can activate a closed
     *      agent; see closeAgent.
     * @param agentId The agent identifier
     */
    function activateAgent(bytes32 agentId) external whenNotPaused nonReentrant {
        require(agents[agentId].owner != address(0), "Agent not found");
        require(!agents[agentId].active, "Already active");
        _changeEntry(agentId);
        require(!agentWithdrawn[agentId] || _isOwnerOrOperator(agentId), "Not agent owner");
        require(
            block.timestamp >= agentActivationTime[agentId],
            "Activation delay not passed"
        );

        agents[agentId].active = true;

        emit AgentActivated(agentId, block.timestamp);
    }

    /**
     * @notice Add new key to existing agent
     * @param agentId Agent identifier
     * @param keyData Public key bytes
     * @param keyType Key type (ECDSA, Ed25519, X25519)
     * @param signature Proof for the key; see _verifyKeyOwnership
     */
    function addKey(
        bytes32 agentId,
        bytes calldata keyData,
        KeyType keyType,
        bytes calldata signature
    )
        external
        onlyAgentOwner(agentId)
        whenNotPaused
        nonReentrant
    {
        _changeEntry(agentId);
        _verifyKeyOwnership(keyType, keyData, signature, agents[agentId].did);
        _listKey(agentId, keyType, keyData, signature);
    }

    /**
     * @notice Revoke key from agent
     * @dev Reverts when the key is not listed by this agent. Revoking the current KEM key also clears
     *      kemPublicKey, so that a revoked key is never offered for encryption.
     *
     *      Works while the registry is paused, because a key that has leaked must go at any time. Only the last
     *      key in the list cannot be revoked. That key can be an X25519 key, so a call can leave the agent
     *      without a signing key, and during a pause no key can be added. Add another signing key first, or
     *      deactivate the agent, which also works during a pause.
     * @param agentId Agent identifier
     * @param keyHash Identifier of the key to revoke, as in the agent's keyHashes
     */
    function revokeKey(bytes32 agentId, bytes32 keyHash)
        external
        onlyAgentOwner(agentId)
        nonReentrant
    {
        _changeEntry(agentId);
        require(agents[agentId].keyHashes.length > 1, "Cannot revoke last key");

        _unlistKey(agentId, keyHash);

        bytes memory kemKey = agents[agentId].kemPublicKey;
        if (kemKey.length > 0 && _keyHash(agentId, KeyType.X25519, keccak256(kemKey)) == keyHash) {
            delete agents[agentId].kemPublicKey;
        }
    }

    /**
     * @notice Update agent metadata
     * @param agentId Agent identifier
     * @param endpoint New endpoint
     * @param capabilities New capabilities
     */
    function updateAgent(
        bytes32 agentId,
        string calldata endpoint,
        string calldata capabilities
    )
        external
        onlyAgentOwner(agentId)
        whenNotPaused
        nonReentrant
    {
        _changeEntry(agentId);
        AgentMetadata storage agent = agents[agentId];
        agent.endpoint = endpoint;
        agent.capabilities = capabilities;

        emit AgentUpdated(agentId, block.timestamp);
    }

    /**
     * @notice Deactivate agent by hash
     * @dev See _deactivate. Works while the registry is paused.
     * @param agentId Agent identifier (bytes32 hash)
     */
    function deactivateAgentByHash(bytes32 agentId)
        external
        onlyAgentOwner(agentId)
        nonReentrant
    {
        _deactivate(agentId);
    }

    /**
     * @notice Close an inactive agent for good and get its stake back
     * @dev This cannot be undone: nobody can activate the agent again or change its keys and data, and its DID
     *      and signing keys stay used, so they cannot be registered again. Only the owner can call, not an
     *      operator, 30 days or more after the registration. Deactivate the agent first: until then anyone may
     *      complete its first activation. Works while the registry is paused. The stake goes to the caller; see
     *      commitRegistration for an account that cannot receive ether.
     * @param agentId Agent identifier (bytes32 hash)
     */
    function closeAgent(bytes32 agentId) external nonReentrant {
        AgentMetadata storage agent = agents[agentId];
        require(agent.owner == msg.sender, "Not agent owner");
        require(!agent.active, "Agent is active");
        _changeEntry(agentId);
        require(block.timestamp >= agent.registeredAt + STAKE_LOCK_PERIOD, "Stake still locked");

        uint256 stake = agentStakes[agentId];
        agentClosed[agentId] = true;
        delete agentStakes[agentId];
        emit AgentClosed(agentId, stake, block.timestamp);

        // An owner that is a contract may refuse calls, and without a stake there is nothing to pay
        if (stake > 0) _payCaller(stake);
    }

    // ============ View Functions ============

    function getAgent(bytes32 agentId)
        public
        view
        returns (AgentMetadata memory)
    {
        return agents[agentId];
    }

    function getAgentByDID(string calldata did)
        public
        view
        returns (AgentMetadata memory)
    {
        bytes32 agentId = didToAgentId[did];
        return agents[agentId];
    }

    function getKey(bytes32 keyHash)
        public
        view
        returns (AgentKey memory)
    {
        return agentKeys[keyHash];
    }

    function getAgentsByOwner(address owner)
        public
        view
        returns (bytes32[] memory)
    {
        return ownerToAgents[owner];
    }

    // ============ Internal Functions ============

    function _isOwnerOrOperator(bytes32 agentId) internal view returns (bool) {
        return agents[agentId].owner == msg.sender || agentOperators[agentId][msg.sender];
    }

    /// @dev Part of every call that changes an agent's entry. The entry of a closed agent is final.
    function _changeEntry(bytes32 agentId) internal {
        require(!agentClosed[agentId], "Agent already closed");
        agents[agentId].updatedAt = block.timestamp;
        agentNonce[agentId]++;
    }

    /**
     * @dev Deactivates an agent for its owner or an approved operator, whom the caller has checked.
     *
     * It moves no ether and can be repeated. However often it is called, and by whom, activateAgent undoes it.
     * Only closeAgent ends an agent for good. A closed agent can be deactivated too, which leaves its entry as
     * it is.
     */
    function _deactivate(bytes32 agentId) internal {
        if (!agentClosed[agentId]) _changeEntry(agentId);
        agents[agentId].active = false;
        agentWithdrawn[agentId] = true;
        emit AgentDeactivatedByHash(agentId, block.timestamp);
    }

    /// @dev Ether leaves the registry only here, and only to the account that paid it. Clear what is owed first.
    function _payCaller(uint256 amount) internal {
        (bool success, ) = msg.sender.call{value: amount}("");
        require(success, "Stake return failed");
    }

    /// @dev Exists to keep registerAgentWithParams within the stack limit.
    function _verifyRegistrationKey(RegistrationParams calldata params, uint256 i) internal view {
        _verifyKeyOwnership(params.keyTypes[i], params.keys[i], params.signatures[i], params.did);
    }

    /**
     * @dev Reverts unless key and `signature` have the form of the key type and the proof of a signing key is valid.
     *
     * - ECDSA (secp256k1): the 65-byte key 0x04 || X || Y, and a signature r || s || v over the proof digest
     *   with v in {0, 1} and a low s. The one accepted key encoding also keeps the aliases of one key (33 and
     *   64 bytes) from being listed separately.
     * - Ed25519: the 32-byte key and a 64-byte signature over the proof digest, verified on chain.
     * - X25519: the 32-byte key and an empty signature. The specification defines no proof for a key that only
     *   agrees on keys, so the registry takes none, and nobody can mistake other bytes for one.
     *
     * The consent of the owner to every key is the transaction itself: a registration is bound to msg.sender by
     * the commitment, and later changes need the owner or an approved operator.
     */
    function _verifyKeyOwnership(
        KeyType keyType,
        bytes calldata keyData,
        bytes calldata signature,
        string memory did
    ) internal view {
        if (keyType == KeyType.ECDSA) {
            require(keyData.length == 65 && keyData[0] == 0x04, "Invalid ECDSA key encoding");
            require(signature.length == 65, "Invalid ECDSA key proof");

            bytes32 s = bytes32(signature[32:64]);
            uint8 v = uint8(signature[64]);
            require(v < 2 && uint256(s) <= SECP256K1_HALF_N, "Invalid ECDSA key proof");

            address keyAddress = address(uint160(uint256(keccak256(keyData[1:]))));
            address recovered = ecrecover(_proofDigest(did, keyData), v + 27, bytes32(signature[:32]), s);
            require(recovered != address(0) && recovered == keyAddress, "Invalid ECDSA key proof");
        } else if (keyType == KeyType.Ed25519) {
            require(keyData.length == 32, "Invalid Ed25519 key length");
            require(
                signature.length == 64 &&
                    ed25519Verifier.verify(
                        bytes32(keyData),
                        bytes32(signature[:32]),
                        bytes32(signature[32:]),
                        _proofDigest(did, keyData)
                    ),
                "Invalid Ed25519 key proof"
            );
        } else {
            require(keyData.length == 32, "Invalid X25519 key length");
            require(signature.length == 0, "X25519 key takes no proof");
        }
    }

    /// @dev SHA-256("SAGE-PoP:" || DID || ":" || lower-case hex of the key), chapter 06 section 4.
    function _proofDigest(string memory did, bytes calldata keyData) internal pure returns (bytes32) {
        bytes16 digits = "0123456789abcdef";
        bytes memory hexKey = new bytes(keyData.length * 2);
        for (uint256 i = 0; i < keyData.length; i++) {
            uint8 b = uint8(keyData[i]);
            hexKey[2 * i] = digits[b >> 4];
            hexKey[2 * i + 1] = digits[b & 0x0f];
        }
        return sha256(abi.encodePacked("SAGE-PoP:", did, ":", hexKey));
    }

    /**
     * @dev Identifier of a key in keyHashes, agentKeys and publicKeyUsed; `dataHash` is keccak256(keyData).
     *
     * A signing key has a proof of possession, so it gets one entry in the whole registry. For an X25519 key the
     * specification defines no proof: anyone can list the public key of somebody else. The identifier therefore
     * includes the agent, so that such an entry neither blocks nor changes an entry of another agent. The two
     * forms cannot meet, because they hash inputs of different lengths (65 or 32 bytes, and 64 bytes).
     */
    function _keyHash(bytes32 agentId, KeyType keyType, bytes32 dataHash) internal pure returns (bytes32) {
        return keyType == KeyType.X25519 ? keccak256(abi.encode(agentId, dataHash)) : dataHash;
    }

    /**
     * @dev True when the key is neither a signing key of any agent nor an X25519 key of this agent, listed or
     *      revoked. One 32-byte value thus never has two key types in one agent.
     */
    function _isUnusedKey(bytes32 agentId, bytes32 dataHash) internal view returns (bool) {
        return !publicKeyUsed[dataHash] && !publicKeyUsed[_keyHash(agentId, KeyType.X25519, dataHash)];
    }

    /// @dev Appends a verified key to the agent's list.
    function _listKey(bytes32 agentId, KeyType keyType, bytes calldata keyData, bytes calldata signature) internal {
        bytes32[] storage keys = agents[agentId].keyHashes;
        require(keys.length < MAX_KEYS_PER_AGENT, "Max keys reached");

        require(_isUnusedKey(agentId, keccak256(keyData)), "Key already used");

        keys.push(_storeKey(agentId, keyType, keyData, signature));
    }

    /// @dev Records a key that the caller has verified and lists, and returns its identifier.
    function _storeKey(
        bytes32 agentId,
        KeyType keyType,
        bytes calldata keyData,
        bytes calldata signature
    ) internal returns (bytes32 keyHash) {
        keyHash = _keyHash(agentId, keyType, keccak256(keyData));
        publicKeyUsed[keyHash] = true;
        agentKeys[keyHash] = AgentKey({
            keyType: keyType,
            keyData: keyData,
            signature: signature,
            verified: true,
            registeredAt: block.timestamp
        });

        emit KeyAdded(agentId, keyHash, keyType, block.timestamp);
    }

    /**
     * @dev Removes a key from the agent's list; reverts when this agent does not list it. The other keys keep
     *      their order, because verifiers select the first eligible key of the list (chapter 06 section 3.1).
     */
    function _unlistKey(bytes32 agentId, bytes32 keyHash) internal {
        bytes32[] storage keys = agents[agentId].keyHashes;
        uint256 index = _indexOfKey(keys, keyHash);
        require(index < keys.length, "Key not listed by agent");

        for (; index + 1 < keys.length; index++) keys[index] = keys[index + 1];
        keys.pop();

        // Mark key as revoked (don't delete for audit trail)
        agentKeys[keyHash].verified = false;

        emit KeyRevoked(agentId, keyHash, block.timestamp);
    }

    /// @dev Position of the key in the list, or the length of the list when it is absent.
    function _indexOfKey(bytes32[] storage keys, bytes32 keyHash) internal view returns (uint256 index) {
        uint256 length = keys.length;
        while (index < length && keys[index] != keyHash) index++;
    }

    // ============ Operator Management ============

    /**
     * @notice Set or revoke operator approval for an agent
     * @dev An operator can add and revoke keys, replace the KEM key, change the endpoint and the capabilities, and
     *      deactivate and activate the agent, also after the owner has deactivated it. An operator can thus
     *      replace all keys of the agent, and what it has changed stays after the approval is withdrawn.
     *
     *      An operator cannot approve operators, close the agent or receive ether.
     *
     *      Only the owner can call, at any time: also while the registry is paused and for a closed agent.
     *
     * @param agentId Agent identifier
     * @param operator Address to grant/revoke approval
     * @param approved True to approve, false to revoke
     */
    function setApprovalForAgent(
        bytes32 agentId,
        address operator,
        bool approved
    ) external {
        require(agents[agentId].owner == msg.sender, "Not agent owner");
        require(operator != address(0), "Invalid operator");
        require(operator != msg.sender, "Cannot approve self");

        agentOperators[agentId][operator] = approved;

        emit ApprovalForAgent(agentId, msg.sender, operator, approved);
    }

    /**
     * @notice Check if an address is approved operator for an agent
     * @param agentId Agent identifier
     * @param operator Address to check
     * @return True if operator is approved
     */
    function isApprovedOperator(bytes32 agentId, address operator)
        external
        view
        returns (bool)
    {
        return agentOperators[agentId][operator];
    }

    // ============ KEM Key Management ============

    /**
     * @notice Get KEM public key for an agent
     * @dev Returns the X25519 public key used for HPKE encryption
     * @param agentId Agent identifier
     * @return KEM public key (32 bytes X25519 key, or empty if not set)
     */
    function getKEMKey(bytes32 agentId)
        external
        view
        returns (bytes memory)
    {
        require(agents[agentId].owner != address(0), "Agent not found");
        return agents[agentId].kemPublicKey;
    }

    /**
     * @notice Update agent's KEM public key
     * @dev Allows key rotation for HPKE encryption
     *      Takes no proof for the new key; see _verifyKeyOwnership
     *
     *      kemPublicKey always names a key that the agent lists: a key that is not listed yet is added to the
     *      list, and the key that kemPublicKey named before is removed from the list and marked as revoked.
     *      Keeping it listed would let a later revocation of the new key bring it back into use. Other X25519
     *      keys that were listed with addKey stay listed; revoke them separately.
     * @param agentId Agent identifier
     * @param newKEMKey New X25519 public key (32 bytes)
     * @param signature Must be empty
     */
    function updateKEMKey(
        bytes32 agentId,
        bytes calldata newKEMKey,
        bytes calldata signature
    )
        external
        onlyAgentOwner(agentId)
        whenNotPaused
        nonReentrant
    {
        _changeEntry(agentId);

        // Check the encoding; there is no proof to verify
        _verifyKeyOwnership(KeyType.X25519, newKEMKey, signature, "");

        bytes32 newHash = _keyHash(agentId, KeyType.X25519, keccak256(newKEMKey));
        bytes memory oldKey = agents[agentId].kemPublicKey;
        bytes32 oldHash = _keyHash(agentId, KeyType.X25519, keccak256(oldKey));
        if (oldKey.length > 0 && oldHash != newHash) {
            _unlistKey(agentId, oldHash);
        }

        bytes32[] storage keys = agents[agentId].keyHashes;
        if (_indexOfKey(keys, newHash) == keys.length) {
            _listKey(agentId, KeyType.X25519, newKEMKey, signature);
        }

        // Update KEM key
        agents[agentId].kemPublicKey = newKEMKey;

        emit KEMKeyUpdated(agentId, newHash, block.timestamp);
    }

    // ============ Admin Functions ============

    /**
     * @notice Set the deposit that later commitments need
     * @param newStake Amount in wei; 0 is allowed
     */
    function setRegistrationStake(uint256 newStake) external onlyOwner {
        emit RegistrationStakeUpdated(registrationStake, newStake);
        registrationStake = newStake;
    }

    /**
     * @notice Set the activation delay of later registrations, at most 7 days
     * @param newDelay Delay in seconds
     */
    function setActivationDelay(uint256 newDelay) external onlyOwner {
        require(newDelay <= MAX_ACTIVATION_DELAY, "Activation delay too long");
        emit ActivationDelayUpdated(activationDelay, newDelay);
        activationDelay = newDelay;
    }

    /**
     * @notice Set the contract that checks later registrations
     * @param newHook Address of the new hook; it must have code
     */
    function setVerifyHook(address newHook) external onlyOwner {
        require(newHook.code.length > 0, "Invalid hook address");
        emit VerifyHookUpdated(address(verifyHook), newHook);
        verifyHook = AgentCardVerifyHook(newHook);
    }

    /**
     * @notice Pause commitments, registrations, activations, agent updates, new keys and changes of the KEM key
     * @dev What makes an agent safer or returns ether goes on: revokeKey, deactivations, setApprovalForAgent,
     *      closeAgent and withdrawDeposit.
     */
    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ============ ERC-8004 Interface Implementation ============

    /**
     * @notice Always reverts; register with commitRegistration and registerAgentWithParams
     * @dev Part of the ERC-8004 interface, which passes neither keys nor proofs. The registry takes no signing key
     *      without a proof (chapter 06 section 4).
     *
     * @param agentId Not used
     * @param endpoint Not used
     * @return success Never returned
     */
    function registerAgent(
        string calldata agentId,
        string calldata endpoint
    ) external override returns (bool success) {
        // Suppress unused variable warnings
        agentId;
        endpoint;

        revert("Use commitRegistration() for secure registration");
    }

    /**
     * @notice Resolve agent information by DID (ERC-8004 compliant)
     * @dev Returns ERC-8004 compliant AgentInfo struct
     *
     * @param agentId The DID to look up
     * @return info Agent information including DID, address, endpoint, status
     */
    function resolveAgent(string calldata agentId)
        external
        view
        override
        returns (AgentInfo memory info)
    {
        AgentMetadata memory metadata = getAgentByDID(agentId);

        // Check if agent exists
        require(metadata.owner != address(0), "Agent not found");

        // Convert AgentMetadata to ERC-8004 AgentInfo
        info = AgentInfo({
            agentId: metadata.did,
            agentAddress: metadata.owner,
            endpoint: metadata.endpoint,
            isActive: metadata.active,
            registeredAt: metadata.registeredAt
        });
    }

    /**
     * @notice Resolve agent information by owner address (ERC-8004 compliant)
     * @dev Returns first agent owned by the address
     *
     * @param agentAddress The owner address to look up
     * @return info Agent information for first agent owned by address
     */
    function resolveAgentByAddress(address agentAddress)
        external
        view
        override
        returns (AgentInfo memory info)
    {
        bytes32[] memory agentIds = getAgentsByOwner(agentAddress);
        require(agentIds.length > 0, "No agent found");

        // Get first agent
        AgentMetadata memory metadata = getAgent(agentIds[0]);

        info = AgentInfo({
            agentId: metadata.did,
            agentAddress: metadata.owner,
            endpoint: metadata.endpoint,
            isActive: metadata.active,
            registeredAt: metadata.registeredAt
        });
    }

    /**
     * @notice Check if an agent is active (ERC-8004 compliant)
     * @dev Queries agent active status
     *
     * @param agentId The DID to check
     * @return isActive True if agent is active, false otherwise
     */
    function isAgentActive(string calldata agentId)
        external
        view
        override
        returns (bool)
    {
        AgentMetadata memory metadata = getAgentByDID(agentId);

        // Check if agent exists
        require(metadata.owner != address(0), "Agent not found");

        return metadata.active;
    }

    /**
     * @notice Update agent's endpoint (ERC-8004 compliant)
     * @dev Only callable by agent owner or approved operator
     *
     * @param agentId The DID of the agent to update
     * @param newEndpoint New AgentCard URL or IPFS hash
     * @return success True if update successful
     */
    function updateAgentEndpoint(
        string calldata agentId,
        string calldata newEndpoint
    ) external override whenNotPaused nonReentrant returns (bool success) {
        // Get agent ID hash
        bytes32 agentIdHash = didToAgentId[agentId];
        require(agentIdHash != bytes32(0), "Agent not found");

        AgentMetadata storage agent = agents[agentIdHash];
        require(agent.owner != address(0), "Agent not found");

        // Check authorization (owner or operator)
        require(
            agent.owner == msg.sender || agentOperators[agentIdHash][msg.sender],
            "Not authorized"
        );
        _changeEntry(agentIdHash);

        // Store old endpoint for event
        string memory oldEndpoint = agent.endpoint;

        // Update endpoint
        agent.endpoint = newEndpoint;

        emit AgentEndpointUpdated(agentId, oldEndpoint, newEndpoint);
        emit AgentUpdated(agentIdHash, block.timestamp);

        return true;
    }

    /**
     * @notice Deactivate an agent (ERC-8004 compliant)
     * @dev Only callable by agent owner or approved operator; see _deactivate. Works while the registry is paused.
     *
     * @param agentId The DID of the agent to deactivate
     * @return success True if deactivation successful
     */
    function deactivateAgent(string calldata agentId)
        external
        override
        nonReentrant
        returns (bool success)
    {
        // Get agent ID hash
        bytes32 agentIdHash = didToAgentId[agentId];
        require(agentIdHash != bytes32(0), "Agent not found");

        AgentMetadata storage agent = agents[agentIdHash];
        require(agent.owner != address(0), "Agent not found");

        // Check authorization (owner or operator)
        require(
            agent.owner == msg.sender || agentOperators[agentIdHash][msg.sender],
            "Not authorized"
        );

        _deactivate(agentIdHash);
        emit AgentDeactivated(agentId, msg.sender);

        return true;
    }

    // ============ Additional Events ============

    event AgentActivated(bytes32 indexed agentId, uint256 timestamp);

    /// @notice Emitted when the owner of the registry sets the deposit of later commitments, in wei
    event RegistrationStakeUpdated(uint256 oldStake, uint256 newStake);

    /// @notice Emitted when the owner of the registry sets the activation delay of later registrations, in seconds
    event ActivationDelayUpdated(uint256 oldDelay, uint256 newDelay);

    /// @notice Emitted when the owner of the registry sets the contract that checks later registrations
    event VerifyHookUpdated(address indexed oldHook, address indexed newHook);
}
