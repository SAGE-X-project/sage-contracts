/**
 * Key proofs of possession of SAGE 0.9.0-draft.1.1, chapter 06 section 4:
 *   digest = SHA-256("SAGE-PoP:" || DID || ":" || lower-case hex(key_data))
 * secp256k1 signs the digest as r || s || v with v in {0, 1}; Ed25519 signs it as a 32-byte message.
 */
import crypto from "node:crypto";
import { Wallet, concat, getBytes, hexlify, sha256, solidityPackedKeccak256, toBeHex, toUtf8Bytes } from "ethers";

export const KeyType = { ECDSA: 0, Ed25519: 1, X25519: 2 };

export function proofDigest(did, keyData) {
  return sha256(toUtf8Bytes(`SAGE-PoP:${did}:${hexlify(keyData).slice(2)}`));
}

/** A secp256k1 agent key. `publicKey` is the 65-byte form 0x04 || X || Y. */
export function newSecp256k1Key(wallet = Wallet.createRandom()) {
  const publicKey = wallet.signingKey.publicKey;
  const signDigest = (digest) => {
    const sig = wallet.signingKey.sign(digest);
    return concat([sig.r, sig.s, toBeHex(sig.yParity, 1)]);
  };
  return { type: KeyType.ECDSA, publicKey, signDigest, prove: (did) => signDigest(proofDigest(did, publicKey)) };
}

/** An Ed25519 agent key. */
export function newEd25519Key() {
  const pair = crypto.generateKeyPairSync("ed25519");
  const publicKey = hexlify(pair.publicKey.export({ type: "spki", format: "der" }).subarray(-32));
  const signDigest = (digest) => hexlify(crypto.sign(null, getBytes(digest), pair.privateKey));
  return { type: KeyType.Ed25519, publicKey, signDigest, prove: (did) => signDigest(proofDigest(did, publicKey)) };
}

/** The EIP-191 signature that binds an X25519 key to the account that lists it. */
export async function signX25519Ownership(signer, x25519Key, chainId, registryAddress) {
  const message = solidityPackedKeccak256(
    ["string", "bytes", "uint256", "address", "address"],
    ["SAGE X25519 Ownership:", x25519Key, chainId, registryAddress, signer.address]
  );
  return signer.signMessage(getBytes(message));
}

/** Deploys the hook, the Ed25519 verifier and the registry. */
export async function deployRegistry(ethers) {
  const deploy = async (name, ...args) => {
    const contract = await (await ethers.getContractFactory(name)).deploy(...args);
    await contract.waitForDeployment();
    return contract;
  };
  const hook = await deploy("AgentCardVerifyHook");
  const verifier = await deploy("Ed25519Verifier");
  const registry = await deploy("AgentCardRegistry", await hook.getAddress(), await verifier.getAddress());
  return { hook, verifier, registry };
}
