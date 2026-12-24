# Vendored: Smooth CryptoLib (SCL), Ed25519 part

| | |
|---|---|
| Source | https://github.com/get-smooth/crypto-lib |
| Commit | `d714e9824e2e2e44be3c8fd498e0de651ddc9425` |
| Files | `src/lib/libSCL_EIP6565.sol`, the 12 files that it imports directly or indirectly, and `LICENSE` |
| Licence | MIT (`LICENSE`); `external/sha512/LibBytes.sol` carries an Apache-2.0 notice in its header (Copyright 2018 ZeroEx Intl.) |
| Used by | `contracts/crypto/Ed25519Verifier.sol` only |

`SHA256SUMS` lists the hash of every file; `test/Ed25519Verifier.test.js` compares it with the folder.

## Local change

One line differs from upstream. `src/include/SCL_field.h.sol` line 17 imports
`"../fields/SCL_secp256r1.sol"` instead of `"@solidity/fields/SCL_secp256r1.sol"`, because this project has
no `@solidity` remapping.

## Why this commit

It is the last commit before the optimised multiplication engines of version 0.2.1. Verification costs about
0.53M gas instead of about 0.23M, and the arithmetic is the simpler, older code.

## Rules for callers

Do not call the library's own `Verify` functions, and do not call the library from a contract that keeps other
data in memory. `Ed25519Verifier` explains both reasons in its contract notes and handles the inputs for which
the library gives a wrong answer.

## Updating

Replace the files, repeat the local change, rebuild the list from this folder with
`find . -name '*.sol' -o -name LICENSE | sed 's#^\./##' | LC_ALL=C sort | xargs shasum -a 256 > SHA256SUMS`,
and rerun the tests. The keys in `_isUnsupported` follow from the multiplication table of this version, so
derive them again when that code changes.
