// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import {IEd25519Verifier} from "../interfaces/IEd25519Verifier.sol";
import {SCL_EIP6565, ecGenMulmuladdB4W} from "../vendor/scl/src/lib/libSCL_EIP6565.sol";
import {SCL_sha512} from "../vendor/scl/src/hash/SCL_sha512.sol";
import {p, a, n, d, gx, gy, sqrtm1} from "../vendor/scl/src/fields/SCL_wei25519.sol";

/**
 * @title Ed25519Verifier
 * @notice Ed25519 verification with the strict rules of SAGE 0.9.0-draft.1.1, chapter 01 section 2 (E01-04)
 * @dev The curve arithmetic and SHA-512 come from the vendored SCL library. Its own `Verify` functions are not
 *      used, for three reasons:
 *
 *      1. They compute [S]B + [n - k]A. For a key with a small-order component [n]A is not the neutral element,
 *         so the result differs from the cofactorless equation [S]B = R + [k]A that the spec requires. This
 *         contract negates the point instead of the scalar: [S]B + [k](-A).
 *      2. They do not decode the public key, so they cannot refuse a non-canonical or small-order key.
 *      3. They do not handle a neutral result, which the library reports as (0, 0).
 *
 *      The library's multi-scalar multiplication sets the free memory pointer to a fixed low address before it
 *      returns. Code after that call therefore keeps its values on the stack, and the verifier is a contract of
 *      its own so that no caller shares its memory.
 */
contract Ed25519Verifier is IEd25519Verifier {
    /// @dev y coordinate of four of the points of order 8; the other four have the y coordinate p - Y_ORDER_8.
    uint256 private constant Y_ORDER_8 = 0x7a03ac9277fdc74ec6cc392cfa53202a0f67100d760b3cba4fd84d3d706a17c7;

    /// @dev The RFC 8032 encoding of the neutral element (0, 1).
    bytes32 private constant NEUTRAL = 0x0100000000000000000000000000000000000000000000000000000000000000;

    /// @inheritdoc IEd25519Verifier
    function verify(bytes32 publicKey, bytes32 r, bytes32 s, bytes32 message) external view returns (bool) {
        uint256 sValue = SCL_sha512.Swap256(uint256(s));
        if (sValue >= n) return false;

        (bool valid, uint256 x, uint256 y) = _decodeKey(publicKey);
        if (!valid) return false;

        uint256 k = SCL_EIP6565.SHA512_modq(abi.encodePacked(r, publicKey, message));
        (x, y) = SCL_EIP6565.Edwards2WeierStrass(x, y);
        uint256[6] memory q = [x, p - y, p, a, gx, gy];
        (x, y) = ecGenMulmuladdB4W(q, sValue, k);

        // No memory value from before this line may be read below (see the contract notes).
        if (x == 0 && y == 0) return r == NEUTRAL;
        (x, y) = SCL_EIP6565.WeierStrass2Edwards(x, y);
        // Comparing encodings also refuses a non-canonical R, because the left side is always canonical.
        return SCL_sha512.Swap256(y | ((x & 1) << 255)) == uint256(r);
    }

    /**
     * @dev Decodes a public key as in RFC 8032 section 5.1.3. Refuses a non-canonical encoding, a value that is
     *      not on the curve, the eight small-order points, and the keys that the library cannot handle.
     */
    function _decodeKey(bytes32 publicKey) internal view returns (bool valid, uint256 x, uint256 y) {
        uint256 encoded = SCL_sha512.Swap256(uint256(publicKey));
        y = encoded & (type(uint256).max >> 1);
        // y = 1, p - 1 (order 1, 2), y = 0 (order 4) and the two values of order 8.
        if (y >= p || y <= 1 || y == p - 1 || y == Y_ORDER_8 || y == p - Y_ORDER_8) return (false, 0, 0);
        if (_isUnsupported(y)) return (false, 0, 0);

        // x^2 = u / v with u = y^2 - 1 and v = d*y^2 + 1; the candidate root is u * v^3 * (u * v^7)^((p - 5) / 8).
        uint256 y2 = mulmod(y, y, p);
        uint256 u = addmod(y2, p - 1, p);
        uint256 v = addmod(mulmod(d, y2, p), 1, p);
        uint256 v3 = mulmod(mulmod(v, v, p), v, p);
        uint256 v7 = mulmod(mulmod(v3, v3, p), v, p);
        x = mulmod(mulmod(u, v3, p), _pow(mulmod(u, v7, p), (p - 5) / 8), p);

        uint256 check = mulmod(v, mulmod(x, x, p), p);
        if (check != u) {
            if (check != p - u) return (false, 0, 0);
            x = mulmod(x, sqrtm1, p);
        }
        // x is not 0 here: that happens only for y = 1 and y = p - 1.
        if ((x & 1) != encoded >> 255) x = p - x;
        return (true, x, y);
    }

    /**
     * @dev The library builds a table of i*B + j*(-A) for i, j in 0..3 with incomplete additions. The table is
     *      wrong for A = c*B with c in {1, -1, 2, 3, 1/2, -1/2, 3/2, 1/3, -1/3, 2/3} and for A = c*B + T with
     *      c in {1, 1/2, -1/2, 3/2} and T of order 2. The private scalar of each of these keys is public
     *      knowledge, so no agent can own one. They are refused by y coordinate, that is together with -A.
     */
    function _isUnsupported(uint256 y) private pure returns (bool) {
        return
            y == 0x6666666666666666666666666666666666666666666666666666666666666658 || // 1
            y == 0x2260cdf3092329c21da25ee8c9a21f5697390f51643851560e5f46ae6af8a3c9 || // 2
            y == 0x1267b1d177ee69aba126a18e60269ef79f16ec176724030402c3684878f5b4d4 || // 3
            y == 0x70bc44e7a355558547bffef8b575aa3b8b9aa81ae3c89c30c6b22103079919ac || // 1/2
            y == 0x35df2ca103fd5ff96d00c0728b6a97b67e662a991a3dbd90fbfbc35ebd6942cb || // 3/2
            y == 0x03021ac35b081ef202d7325a0e6457386685873c265160866144939a446677a5 || // 1/3
            y == 0x56cf52c999159aa20b37a5f00b1bbd5f76dc03e0ce3e95a02187e12b2d884716 || // 2/3
            y == 0x1999999999999999999999999999999999999999999999999999999999999995 || // 1 + T
            y == 0x0f43bb185caaaa7ab84001074a8a55c4746557e51c3763cf394ddefcf866e641 || // 1/2 + T
            y == 0x4a20d35efc02a00692ff3f8d749568498199d566e5c2426f04043ca14296bd22; // 3/2 + T
    }

    /// @dev base ** exponent mod p with the modexp precompile (address 5).
    function _pow(uint256 base, uint256 exponent) private view returns (uint256 result) {
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, 0x20)
            mstore(add(m, 0x20), 0x20)
            mstore(add(m, 0x40), 0x20)
            mstore(add(m, 0x60), base)
            mstore(add(m, 0x80), exponent)
            mstore(add(m, 0xa0), p)
            if iszero(staticcall(gas(), 5, m, 0xc0, m, 0x20)) {
                revert(0, 0)
            }
            result := mload(m)
        }
    }
}
