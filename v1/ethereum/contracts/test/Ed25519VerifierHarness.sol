// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import {Ed25519Verifier} from "../crypto/Ed25519Verifier.sol";

/// @dev Test only: exposes the key decoding, which a signature test cannot observe on its own.
contract Ed25519VerifierHarness is Ed25519Verifier {
    function decodeKey(bytes32 publicKey) external view returns (bool valid, uint256 x, uint256 y) {
        return _decodeKey(publicKey);
    }
}
