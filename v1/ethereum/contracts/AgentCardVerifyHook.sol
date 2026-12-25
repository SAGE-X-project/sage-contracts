// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "@openzeppelin/contracts/access/Ownable2Step.sol";

/**
 * @title AgentCardVerifyHook
 * @notice External verification hook for agent registration validation
 * @dev AgentCardRegistry calls beforeRegister, which refuses a registration when
 * - the DID is not did:sage:ethereum:{identifier} in the grammar of chapter 06, at most 256 bytes
 * - the address is on the blacklist
 * - the records of this contract hold a key for another owner, or 24 registrations of the address today
 *
 * The owner of this contract keeps the lists and the records. The registry writes nothing here, so without an
 * entry of the owner the last check refuses nobody. The registry itself refuses used keys and limits the
 * commitments of an address per day. The owner of the registry can replace this contract with setVerifyHook.
 *
 * @custom:security-contact https://github.com/SAGE-X-project/sage/security/advisories/new
 */
contract AgentCardVerifyHook is Ownable2Step {
    // ============ State Variables ============

    /**
     * @notice Registrations that markKeyUsed has recorded for an address on its last recorded day, and that day
     */
    mapping(address => uint256) public dailyRegistrationCount;
    mapping(address => uint256) public lastRegistrationDay;

    /**
     * @notice Maximum registrations per address per day
     * @dev Aligned with AgentCardStorage.MAX_DAILY_REGISTRATIONS
     */
    uint256 public constant MAX_REGISTRATIONS_PER_DAY = 24;

    /**
     * @notice Blacklist mapping
     * @dev Blacklisted addresses cannot register agents
     */
    mapping(address => bool) public blacklisted;

    /**
     * @notice Whitelist mapping
     * @dev Whitelisted addresses bypass rate limiting
     */
    mapping(address => bool) public whitelisted;

    /**
     * @notice Public key ownership tracking
     * @dev Maps key hash → owner address, as recorded with markKeyUsed
     */
    mapping(bytes32 => address) public keyToOwner;

    // ============ Events ============

    /**
     * @notice Emitted when an address is added to blacklist
     * @param addr The blacklisted address
     */
    event AddressBlacklisted(address indexed addr);

    /**
     * @notice Emitted when an address is added to whitelist
     * @param addr The whitelisted address
     */
    event AddressWhitelisted(address indexed addr);

    /**
     * @notice Emitted when rate limit is exceeded
     * @param addr The address that exceeded the limit
     * @param count Current registration count
     */
    event RateLimitExceeded(address indexed addr, uint256 count);

    // ============ Constructor ============

    constructor() Ownable(msg.sender) {
    }

    // ============ Main Validation Function ============

    /**
     * @notice Pre-registration validation hook
     * @dev Called by AgentCardRegistry before registration
     *
     * Validation Steps:
     * 1. Check blacklist
     * 2. Validate DID format
     * 3. Check the recorded registrations of today (unless whitelisted)
     * 4. Check that no key is recorded for another owner
     *
     * @param did DID identifier (e.g., "did:sage:ethereum:0x...")
     * @param owner Registration owner address
     * @param keys Array of public keys
     */
    function beforeRegister(
        string calldata did,
        address owner,
        bytes[] calldata keys
    ) external view {
        // 1. Check blacklist
        require(!blacklisted[owner], "Address blacklisted");

        // 2. Validate DID format
        _validateDIDFormat(did);

        // 3. Check rate limiting (unless whitelisted)
        if (!whitelisted[owner]) {
            _checkRateLimit(owner);
        }

        // 4. Validate keys (no reuse across different owners)
        for (uint256 i = 0; i < keys.length; i++) {
            bytes32 keyHash = keccak256(keys[i]);
            address keyOwner = keyToOwner[keyHash];

            // Allow if key is new or belongs to same owner
            require(
                keyOwner == address(0) || keyOwner == owner,
                "Key already used by another agent"
            );
        }
    }

    // ============ Internal Validation Functions ============

    /**
     * @notice Require a DID in its canonical form, did:sage:ethereum:{identifier}
     * @dev SAGE 0.9.0-draft.1.1, chapter 06 sections 1 and 2. Verifiers look up this form only, so another
     *      spelling of the chain, such as an alias, would name an agent that nobody can resolve.
     *
     *      identifier = segment *( ":" segment )
     *      segment    = 1*( ALPHA / DIGIT / "-" / "." / "_" / "~" )
     *
     * @param did DID identifier
     */
    function _validateDIDFormat(string calldata did) internal pure {
        bytes calldata didBytes = bytes(did);
        require(
            didBytes.length >= 18 && bytes18(didBytes[:18]) == bytes18("did:sage:ethereum:"),
            "Invalid DID prefix"
        );
        require(didBytes.length > 18, "DID too short");
        require(didBytes.length <= 256, "DID too long");

        bytes1 previous = ":"; // the prefix ends with a colon, and no segment is empty
        for (uint256 i = 18; i < didBytes.length; i++) {
            bytes1 c = didBytes[i];
            require(c == ":" ? previous != ":" : _isSegmentCharacter(c), "Invalid DID identifier");
            previous = c;
        }
        require(previous != ":", "Invalid DID identifier");
    }

    /// @dev ALPHA / DIGIT / "-" / "." / "_" / "~"
    function _isSegmentCharacter(bytes1 c) internal pure returns (bool) {
        return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9")
            || c == "-" || c == "." || c == "_" || c == "~";
    }

    /**
     * @notice Check rate limiting
     * @dev Enforces MAX_REGISTRATIONS_PER_DAY limit
     *
     * Rate Limit Logic:
     * - Day is calculated as: block.timestamp / 1 days
     * - Count resets when day changes
     * - Each address tracked independently
     *
     * @param owner Address to check
     */
    function _checkRateLimit(address owner) internal view {
        uint256 currentDay = block.timestamp / 1 days;
        uint256 lastDay = lastRegistrationDay[owner];

        // If same day, check count
        if (currentDay == lastDay) {
            uint256 count = dailyRegistrationCount[owner];
            require(
                count < MAX_REGISTRATIONS_PER_DAY,
                "Rate limit exceeded"
            );
        }
        // If different day, count resets automatically
    }

    // ============ Admin Functions ============

    /**
     * @notice Add address to blacklist
     * @dev Only owner can call
     * @param addr Address to blacklist
     */
    function addToBlacklist(address addr) external onlyOwner {
        blacklisted[addr] = true;
        emit AddressBlacklisted(addr);
    }

    /**
     * @notice Remove address from blacklist
     * @dev Only owner can call
     * @param addr Address to remove
     */
    function removeFromBlacklist(address addr) external onlyOwner {
        blacklisted[addr] = false;
    }

    /**
     * @notice Add address to whitelist
     * @dev Only owner can call
     *      Whitelisted addresses bypass rate limiting
     * @param addr Address to whitelist
     */
    function addToWhitelist(address addr) external onlyOwner {
        whitelisted[addr] = true;
        emit AddressWhitelisted(addr);
    }

    /**
     * @notice Remove address from whitelist
     * @dev Only owner can call
     * @param addr Address to remove
     */
    function removeFromWhitelist(address addr) external onlyOwner {
        whitelisted[addr] = false;
    }

    // ============ Key Records ============

    /**
     * @notice Record a key as used by an owner, and count one registration of today for that owner
     * @dev Only the owner of this contract can call. AgentCardRegistry keeps its own records of used keys and of
     *      daily commitments and does not call this function.
     *
     * @param keyHash keccak256 of the public key
     * @param owner Owner address
     */
    function markKeyUsed(bytes32 keyHash, address owner) external onlyOwner {
        keyToOwner[keyHash] = owner;

        // Update rate limiting
        uint256 currentDay = block.timestamp / 1 days;
        uint256 lastDay = lastRegistrationDay[owner];

        if (currentDay == lastDay) {
            // Same day - increment count
            dailyRegistrationCount[owner]++;
        } else {
            // New day - reset count
            dailyRegistrationCount[owner] = 1;
            lastRegistrationDay[owner] = currentDay;
        }
    }
}
