// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

/**
 * @title IEd25519Verifier
 * @notice Strict Ed25519 verification of a signature over a 32-byte message
 */
interface IEd25519Verifier {
    /**
     * @param publicKey The 32-byte public key A, as encoded in RFC 8032
     * @param r First half of the signature (the encoded point R)
     * @param s Second half of the signature (the scalar S, little-endian)
     * @param message The signed 32 bytes
     * @return True only if the signature is valid; malformed input returns false
     */
    function verify(bytes32 publicKey, bytes32 r, bytes32 s, bytes32 message) external view returns (bool);
}
