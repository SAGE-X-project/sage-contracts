// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

/**
 * @title RegistryAccount
 * @notice A contract account for the tests of AgentCardRegistry: it can refuse ether or call back when it gets some
 */
contract RegistryAccount {
    address public immutable REGISTRY;

    /// @notice Whether the account refuses ether
    bool public refuses;

    /// @notice Calls that the account makes to the registry while it receives ether
    bytes[] public callbacks;

    /// @notice How many callbacks were made, and how many of them the registry accepted
    uint256 public attempts;
    uint256 public accepted;

    constructor(address registry) {
        REGISTRY = registry;
    }

    receive() external payable {
        require(!refuses, "Ether refused");
        for (uint256 i = 0; i < callbacks.length; i++) {
            attempts++;
            // solhint-disable-next-line avoid-low-level-calls
            (bool success, ) = REGISTRY.call(callbacks[i]);
            if (success) accepted++;
        }
    }

    function setRefuses(bool value) external {
        refuses = value;
    }

    function setCallbacks(bytes[] calldata calls) external {
        delete callbacks;
        for (uint256 i = 0; i < calls.length; i++) callbacks.push(calls[i]);
    }

    /// @notice Calls the registry as this account and passes a revert on
    function execute(bytes calldata data) external payable {
        // solhint-disable-next-line avoid-low-level-calls
        (bool success, bytes memory result) = REGISTRY.call{value: msg.value}(data);
        if (!success) {
            // solhint-disable-next-line no-inline-assembly
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
    }
}
