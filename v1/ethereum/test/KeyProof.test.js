/**
 * Key proofs, revocation and KEM key rotation of AgentCardRegistry
 * (SAGE 0.9.0-draft.1.1: E06-09, E01-03, E01-05, E04-02).
 */
import { expect } from "chai";
import fs from "node:fs";
import { AbiCoder, concat, getBytes, hexlify, keccak256, parseEther, randomBytes, toBeHex, toUtf8Bytes, Wallet } from "ethers";
import hre, { network } from "hardhat";
import { deployRegistry, KeyType, keyId, newEd25519Key, newSecp256k1Key, newX25519Key, proofDigest } from "./helpers/keyProof.js";

const { ethers } = await network.connect();
const spec = JSON.parse(fs.readFileSync(new URL("./vectors/spec-key-proofs.json", import.meta.url), "utf8"));
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const TX_GAS_CAP = 16_777_216; // EIP-7825
const CODE_SIZE_CAP = 24_576; // EIP-170

describe("AgentCardRegistry key proofs", function () {
  let registry, verifier, hook, owner, user1, user2, chainId, registryAddress;
  const DID1 = "did:sage:ethereum:0x1111111111111111111111111111111111111111";
  const DID2 = "did:sage:ethereum:0x2222222222222222222222222222222222222222";

  beforeEach(async function () {
    [owner, user1, user2] = await ethers.getSigners();
    ({ registry, verifier, hook } = await deployRegistry(ethers));
    chainId = (await ethers.provider.getNetwork()).chainId;
    registryAddress = await registry.getAddress();
  });

  /** entries: [{ type, publicKey, proof }]. Returns the registration transaction promise. */
  async function register(user, did, entries) {
    const salt = randomBytes(32);
    const keys = entries.map((e) => e.publicKey);
    const commitment = keccak256(
      AbiCoder.defaultAbiCoder().encode(
        ["string", "bytes[]", "address", "bytes32", "uint256"],
        [did, keys, user.address, salt, chainId]
      )
    );
    await registry.connect(user).commitRegistration(commitment, { value: parseEther("0.01") });
    await ethers.provider.send("evm_increaseTime", [61]);
    await ethers.provider.send("evm_mine");
    return registry.connect(user).registerAgentWithParams({
      did, name: "Agent", description: "", endpoint: "https://example.com", capabilities: "{}",
      keys, keyTypes: entries.map((e) => e.type), signatures: entries.map((e) => e.proof), salt,
    });
  }
  const entry = (key, did) => ({ type: key.type, publicKey: key.publicKey, proof: key.prove(did) });
  const idOf = (agentId, key) => keyId(agentId, key.type, key.publicKey);
  const registered = async (user, did, entries) => {
    await register(user, did, entries);
    return registry.didToAgentId(did);
  };
  /** Tries a key through registration and through addKey, which must apply the same rules, then restores the state. */
  async function expectRefused(bad, reason) {
    const snapshot = await ethers.provider.send("evm_snapshot");
    await expect(register(user1, DID1, [bad])).to.be.revertedWith(reason);
    const agentId = await registered(user2, DID2, [entry(newSecp256k1Key(), DID2)]);
    await expect(registry.connect(user2).addKey(agentId, bad.publicKey, bad.type, bad.forDid(DID2))).to.be.revertedWith(reason);
    expect((await registry.getAgent(agentId)).keyHashes.length).to.equal(1);
    expect((await registry.getKey(keccak256(bad.publicKey))).verified).to.equal(false);
    await ethers.provider.send("evm_revert", [snapshot]);
  }
  /** `forDid` builds the proof for the DID of the agent that lists the key. */
  const refusedEntry = (type, publicKey, forDid) => ({ type, publicKey, proof: forDid(DID1), forDid });

  describe("proof format", function () {
    it("accepts the proofs of the specification vectors", async function () {
      const entries = [["pop-ed25519", KeyType.Ed25519], ["pop-secp256k1", KeyType.ECDSA]].map(([name, type]) => {
        const v = spec[name];
        expect(proofDigest(v.did, `0x${v.key_data}`)).to.equal(ethers.sha256(toUtf8Bytes(v.challenge)));
        return { type, publicKey: `0x${v.key_data}`, proof: `0x${v.proof}` };
      });
      const agentId = await registered(user1, spec["pop-ed25519"].did, entries);
      const agent = await registry.getAgent(agentId);
      expect(agent.keyHashes).to.deep.equal(entries.map((e) => keccak256(e.publicKey)));
      for (const e of entries) {
        const stored = await registry.getKey(keccak256(e.publicKey));
        expect(stored.verified).to.equal(true);
        expect(stored.signature).to.equal(e.proof);
      }
    });

    it("binds the proof to the DID exactly as registered", async function () {
      for (const key of [newSecp256k1Key(), newEd25519Key()]) {
        const reason = key.type === KeyType.ECDSA ? "Invalid ECDSA key proof" : "Invalid Ed25519 key proof";
        await expectRefused(refusedEntry(key.type, key.publicKey, (did) => key.prove(did.replace("0x", "0X"))), reason);
      }
    });

    it("refuses the raw challenge and the upper-case hex challenge", async function () {
      const key = newEd25519Key();
      const challenge = (did, hex) => toUtf8Bytes(`SAGE-PoP:${did}:${hex}`);
      const hex = key.publicKey.slice(2);
      await expectRefused(refusedEntry(key.type, key.publicKey, (did) => key.signDigest(challenge(did, hex))), "Invalid Ed25519 key proof");
      await expectRefused(
        refusedEntry(key.type, key.publicKey, (did) => key.signDigest(ethers.sha256(challenge(did, hex.toUpperCase())))),
        "Invalid Ed25519 key proof"
      );
    });
  });

  describe("secp256k1", function () {
    const reason = "Invalid ECDSA key proof";

    it("refuses an EIP-191 registration signature as the proof", async function () {
      // What the contract accepted before: the account signs a message that names no key.
      const wallet = Wallet.createRandom();
      const message = ethers.solidityPackedKeccak256(
        ["string", "uint256", "address", "address"],
        ["SAGE Agent Registration:", chainId, registryAddress, user1.address]
      );
      const legacy = await wallet.signMessage(getBytes(message));
      // The same signature with v in {0, 1} is a valid signature of this very key, over the wrong message.
      const { r, s, yParity } = ethers.Signature.from(legacy);
      for (const proof of [legacy, concat([r, s, toBeHex(yParity, 1)])]) {
        await expectRefused(refusedEntry(KeyType.ECDSA, wallet.signingKey.publicKey, () => proof), reason);
      }
    });

    it("refuses a proof made with another key", async function () {
      const [key, other] = [newSecp256k1Key(), newSecp256k1Key()];
      await expectRefused(refusedEntry(key.type, key.publicKey, (did) => other.signDigest(proofDigest(did, key.publicKey))), reason);
    });

    it("refuses v = 27 or 28 and any other v", async function () {
      const key = newSecp256k1Key();
      const withV = (map) => (did) => {
        const proof = getBytes(key.prove(did));
        proof[64] = map(proof[64]);
        return hexlify(proof);
      };
      for (const map of [(v) => v + 27, (v) => 1 - v, () => 2, () => 255]) {
        await expectRefused(refusedEntry(key.type, key.publicKey, withV(map)), reason);
      }
    });

    it("refuses the high-S twin of a valid proof", async function () {
      const key = newSecp256k1Key();
      const highS = (did) => {
        const proof = key.prove(did);
        const s = BigInt(`0x${proof.slice(66, 130)}`);
        const v = Number(`0x${proof.slice(130)}`);
        const twin = concat([proof.slice(0, 66), toBeHex(N - s, 32), toBeHex(1 - v, 1)]);
        // The twin is a mathematically valid signature of the same key.
        expect(ethers.recoverAddress(proofDigest(did, key.publicKey), ethers.Signature.from({ r: proof.slice(0, 66), s: toBeHex(s, 32), v: v + 27 })))
          .to.equal(ethers.computeAddress(key.publicKey));
        return twin;
      };
      await expectRefused(refusedEntry(key.type, key.publicKey, highS), reason);
    });

    it("refuses zero and wrong-length proofs", async function () {
      const key = newSecp256k1Key();
      for (const proof of [`0x${"00".repeat(65)}`, "0x", `0x${"11".repeat(64)}`, `0x${"11".repeat(66)}`]) {
        await expectRefused(refusedEntry(key.type, key.publicKey, () => proof), reason);
      }
    });

    it("lists only the 65-byte encoding of a key", async function () {
      const key = newSecp256k1Key();
      const compressed = ethers.SigningKey.computePublicKey(key.publicKey, true);
      const bare = `0x${key.publicKey.slice(4)}`;
      const wrongPrefix = `0x05${key.publicKey.slice(4)}`;
      for (const alias of [compressed, bare, wrongPrefix, "0x"]) {
        await expectRefused(
          refusedEntry(key.type, alias, (did) => key.signDigest(proofDigest(did, alias))),
          "Invalid ECDSA key encoding"
        );
      }
      await register(user1, DID1, [entry(key, DID1)]);
      await expect(register(user2, DID2, [entry(key, DID2)])).to.be.revertedWith("Public key already used");
    });
  });

  describe("Ed25519", function () {
    const reason = "Invalid Ed25519 key proof";

    it("refuses 64 arbitrary bytes, a changed proof and a proof of another key", async function () {
      const [key, other] = [newEd25519Key(), newEd25519Key()];
      const flipped = (index) => (did) => {
        const proof = getBytes(key.prove(did));
        proof[index] ^= 1;
        return hexlify(proof);
      };
      const proofs = [
        () => hexlify(randomBytes(64)), flipped(0), flipped(33),
        (did) => other.signDigest(proofDigest(did, key.publicKey)),
      ];
      for (const forDid of proofs) {
        await expectRefused(refusedEntry(key.type, key.publicKey, forDid), reason);
      }
    });

    it("refuses wrong lengths", async function () {
      const key = newEd25519Key();
      await expectRefused(refusedEntry(key.type, key.publicKey, (did) => key.prove(did).slice(0, -2)), reason);
      await expect(register(user1, DID1, [{ type: 1, publicKey: `${key.publicKey}00`, proof: key.prove(DID1) }]))
        .to.be.revertedWith("Invalid Ed25519 key length");
    });

    it("refuses a small-order key", async function () {
      const neutral = `0x01${"00".repeat(31)}`;
      await expectRefused(refusedEntry(1, neutral, () => concat([neutral, `0x${"00".repeat(32)}`])), reason);
    });
  });

  describe("limits", function () {
    // Coverage instrumentation makes the code larger and more expensive, so the two limits do not apply to it.
    const itWithoutCoverage = hre.globalOptions.coverage ? it.skip : it;

    itWithoutCoverage("registers the maximum of ten Ed25519 keys within the transaction gas cap", async function () {
      const entries = Array.from({ length: 10 }, () => entry(newEd25519Key(), DID1));
      const receipt = await (await register(user1, DID1, entries)).wait();
      expect(Number(receipt.gasUsed)).to.be.lessThan(TX_GAS_CAP * 0.6);
    });

    itWithoutCoverage("keeps both contracts under the code size cap", async function () {
      for (const contract of [registry, verifier]) {
        const code = await ethers.provider.getCode(await contract.getAddress());
        expect((code.length - 2) / 2).to.be.lessThan(CODE_SIZE_CAP);
      }
    });

    it("requires a verifier contract and exposes its address", async function () {
      const factory = await ethers.getContractFactory("AgentCardRegistry");
      const hookAddress = await hook.getAddress();
      await expect(factory.deploy(hookAddress, ethers.ZeroAddress)).to.be.revertedWith("Invalid verifier address");
      await expect(factory.deploy(hookAddress, owner.address)).to.be.revertedWith("Invalid verifier address");
      expect(await registry.ed25519Verifier()).to.equal(await verifier.getAddress());
    });
  });

  describe("revokeKey", function () {
    it("refuses a key of another agent and leaves that key untouched", async function () {
      const [foreign, a, b] = [newEd25519Key(), newSecp256k1Key(), newSecp256k1Key()];
      const otherId = await registered(user1, DID1, [entry(foreign, DID1)]);
      const agentId = await registered(user2, DID2, [entry(a, DID2), entry(b, DID2)]);
      const foreignHash = keccak256(foreign.publicKey);

      await expect(registry.connect(user2).revokeKey(agentId, foreignHash)).to.be.revertedWith("Key not listed by agent");
      expect((await registry.getKey(foreignHash)).verified).to.equal(true);
      expect((await registry.getAgent(otherId)).keyHashes).to.deep.equal([foreignHash]);
      expect((await registry.getAgent(agentId)).keyHashes.length).to.equal(2);
    });

    it("refuses an unknown key and a key that was already revoked", async function () {
      const [a, b, c] = [newSecp256k1Key(), newSecp256k1Key(), newSecp256k1Key()];
      const agentId = await registered(user1, DID1, [a, b, c].map((k) => entry(k, DID1)));
      await expect(registry.connect(user1).revokeKey(agentId, hexlify(randomBytes(32)))).to.be.revertedWith("Key not listed by agent");
      await registry.connect(user1).revokeKey(agentId, keccak256(a.publicKey));
      await expect(registry.connect(user1).revokeKey(agentId, keccak256(a.publicKey))).to.be.revertedWith("Key not listed by agent");
      const left = (await registry.getAgent(agentId)).keyHashes;
      expect([...left].sort()).to.deep.equal([b, c].map((k) => keccak256(k.publicKey)).sort());
    });

    it("clears kemPublicKey only when the KEM key itself is revoked", async function () {
      const kem = newX25519Key();
      const [a, b] = [newSecp256k1Key(), newEd25519Key()];
      const agentId = await registered(user1, DID1, [entry(a, DID1), entry(b, DID1), kem]);

      await registry.connect(user1).revokeKey(agentId, keccak256(b.publicKey));
      expect(await registry.getKEMKey(agentId)).to.equal(kem.publicKey);
      await registry.connect(user1).revokeKey(agentId, idOf(agentId, kem));
      expect(await registry.getKEMKey(agentId)).to.equal("0x");
      expect((await registry.getAgent(agentId)).keyHashes).to.deep.equal([keccak256(a.publicKey)]);
    });
  });

  describe("key order", function () {
    // Verifiers select the first eligible key in registry order (chapter 06 section 3.1), so removing one key
    // must not reorder the others.
    const listed = async (agentId) => [...(await registry.getAgent(agentId)).keyHashes];
    const hashesOf = (agentId, keys) => keys.map((k) => idOf(agentId, k));

    it("survives a KEM key rotation", async function () {
      const [kem, next] = [newX25519Key(), newX25519Key()];
      const [first, second] = [newSecp256k1Key(), newSecp256k1Key()];
      const agentId = await registered(user1, DID1, [kem, entry(first, DID1), entry(second, DID1)]);
      await registry.connect(user1).updateKEMKey(agentId, next.publicKey, next.proof);
      expect(await listed(agentId)).to.deep.equal(hashesOf(agentId, [first, second, next]));
    });

    it("survives the revocation of any key", async function () {
      const keys = Array.from({ length: 4 }, () => newEd25519Key());
      const agentId = await registered(user1, DID1, keys.map((k) => entry(k, DID1)));
      for (let removed = 0; removed < keys.length; removed++) {
        const snapshot = await ethers.provider.send("evm_snapshot");
        await registry.connect(user1).revokeKey(agentId, keccak256(keys[removed].publicKey));
        expect(await listed(agentId)).to.deep.equal(hashesOf(agentId, keys.filter((_, i) => i !== removed)));
        await ethers.provider.send("evm_revert", [snapshot]);
      }
    });
  });

  describe("access and events", function () {
    it("names the agent and the key in every key event", async function () {
      const [a, b, kem, next] = [newSecp256k1Key(), newEd25519Key(), newX25519Key(), newX25519Key()];
      const agentId = await registered(user1, DID1, [entry(a, DID1), kem]);
      const [aHash, bHash, kemHash, nextHash] = [a, b, kem, next].map((k) => idOf(agentId, k));
      const anyTime = () => true;
      await expect(registry.connect(user1).addKey(agentId, b.publicKey, b.type, b.prove(DID1)))
        .to.emit(registry, "KeyAdded").withArgs(agentId, bHash, KeyType.Ed25519, anyTime);
      const rotation = registry.connect(user1).updateKEMKey(agentId, next.publicKey, next.proof);
      await expect(rotation).to.emit(registry, "KeyRevoked").withArgs(agentId, kemHash, anyTime);
      await expect(rotation).to.emit(registry, "KeyAdded").withArgs(agentId, nextHash, KeyType.X25519, anyTime);
      await expect(rotation).to.emit(registry, "KEMKeyUpdated").withArgs(agentId, nextHash, anyTime);
      await expect(registry.connect(user1).revokeKey(agentId, aHash))
        .to.emit(registry, "KeyRevoked").withArgs(agentId, aHash, anyTime);
    });

    it("refuses key changes by strangers, allows an approved operator, and while paused allows revokeKey only", async function () {
      const [a, b] = [newSecp256k1Key(), newEd25519Key()];
      const agentId = await registered(user1, DID1, [entry(a, DID1)]);
      const kem = newX25519Key();
      const changes = [
        () => registry.connect(user2).addKey(agentId, b.publicKey, b.type, b.prove(DID1)),
        () => registry.connect(user2).updateKEMKey(agentId, kem.publicKey, kem.proof),
        () => registry.connect(user2).revokeKey(agentId, keccak256(a.publicKey)),
      ];
      for (const change of changes) await expect(change()).to.be.revertedWith("Not agent owner");

      await registry.connect(user1).setApprovalForAgent(agentId, user2.address, true);
      await registry.connect(owner).pause();
      const [add, replaceKem, revoke] = changes;
      for (const change of [add, replaceKem]) await expect(change()).to.be.revertedWithCustomError(registry, "EnforcedPause");
      await expect(revoke()).to.be.revertedWith("Cannot revoke last key");

      await registry.connect(owner).unpause();
      for (const change of changes) await change();
      expect(await registry.getKEMKey(agentId)).to.equal(kem.publicKey);
      expect((await registry.getAgent(agentId)).keyHashes).to.deep.equal([b, kem].map((k) => idOf(agentId, k)));
    });

    it("refuses one 32-byte value as two key types", async function () {
      const key = newEd25519Key();
      const asKem = newX25519Key(key.publicKey);
      await expect(register(user1, DID1, [entry(key, DID1), asKem])).to.be.revertedWith("Public key already used");
      await expect(register(user1, DID1, [asKem, entry(key, DID1)])).to.be.revertedWith("Public key already used");
    });
  });

  it("registers a DID in its canonical form only", async function () {
    for (const did of [DID1.replace("ethereum", "eth"), DID1.replace("ethereum", "ETHEREUM"), "did:sage:solana:abc"]) {
      await expect(register(user2, did, [entry(newSecp256k1Key(), did)])).to.be.revertedWith("Invalid DID prefix");
      expect(await registry.didToAgentId(did)).to.equal("0x" + "0".repeat(64));
    }
    await expect(register(user2, "did:sage:ethereum:", [newX25519Key()])).to.be.revertedWith("DID too short");
    await expect(register(user2, DID1.padEnd(257, "0"), [newX25519Key()])).to.be.revertedWith("DID too long");
    for (const did of [`${DID1}#key-1`, `${DID1}:`, `${DID1} `]) {
      await expect(register(user2, did, [entry(newSecp256k1Key(), did)])).to.be.revertedWith("Invalid DID identifier");
    }
    const agentId = await registered(user1, DID1, [entry(newSecp256k1Key(), DID1)]);
    expect((await registry.getAgent(agentId)).owner).to.equal(user1.address);
  });

  describe("X25519", function () {
    const kemEntry = async (agentId, key) => registry.getKey(idOf(agentId, key));

    it("is listed without a proof by registration, addKey and updateKEMKey", async function () {
      const [first, second, third] = [newX25519Key(), newX25519Key(), newX25519Key()];
      const agentId = await registered(user1, DID1, [entry(newSecp256k1Key(), DID1), first]);
      await registry.connect(user1).addKey(agentId, second.publicKey, second.type, "0x");
      await registry.connect(user1).updateKEMKey(agentId, third.publicKey, "0x");
      expect(await registry.getKEMKey(agentId)).to.equal(third.publicKey);
      for (const key of [first, second, third]) {
        const listed = await kemEntry(agentId, key);
        expect([listed.keyData, listed.signature, listed.keyType]).to.deep.equal([key.publicKey, "0x", BigInt(KeyType.X25519)]);
      }
    });

    it("is refused with any bytes in the place of a proof", async function () {
      const kem = newX25519Key();
      const eip191 = await user1.signMessage(getBytes(kem.publicKey));
      const agentId = await registered(user1, DID1, [entry(newSecp256k1Key(), DID1)]);
      for (const proof of [eip191, "0x00", hexlify(randomBytes(64)), newEd25519Key().prove(DID1)]) {
        await expect(register(user2, DID2, [{ ...kem, proof }])).to.be.revertedWith("X25519 key takes no proof");
        await expect(registry.connect(user1).addKey(agentId, kem.publicKey, kem.type, proof)).to.be.revertedWith("X25519 key takes no proof");
        await expect(registry.connect(user1).updateKEMKey(agentId, kem.publicKey, proof)).to.be.revertedWith("X25519 key takes no proof");
      }
      expect(await registry.getKEMKey(agentId)).to.equal("0x");
    });
  });

  describe("updateKEMKey", function () {
    const update = (user, agentId, key) => registry.connect(user).updateKEMKey(agentId, key.publicKey, key.proof);
    const hashes = async (agentId) => [...(await registry.getAgent(agentId)).keyHashes];

    it("lists the new key and removes the key it replaces", async function () {
      const [sign, first, second] = [newSecp256k1Key(), newX25519Key(), newX25519Key()];
      const agentId = await registered(user1, DID1, [entry(sign, DID1), first]);
      await expect(update(user1, agentId, second)).to.emit(registry, "KeyRevoked");

      expect(await registry.getKEMKey(agentId)).to.equal(second.publicKey);
      expect(await hashes(agentId)).to.deep.equal([sign, second].map((k) => idOf(agentId, k)));
      expect((await registry.getKey(idOf(agentId, second))).verified).to.equal(true);
      expect((await registry.getKey(idOf(agentId, first))).verified).to.equal(false);

      // Revoking the new key must not bring the replaced key back.
      await registry.connect(user1).revokeKey(agentId, idOf(agentId, second));
      expect(await registry.getKEMKey(agentId)).to.equal("0x");
      expect(await hashes(agentId)).to.deep.equal([keccak256(sign.publicKey)]);
      await expect(update(user1, agentId, first)).to.be.revertedWith("Key already used");
    });

    it("refuses a key that does not have 32 bytes", async function () {
      const kem = newX25519Key();
      const agentId = await registered(user1, DID1, [entry(newSecp256k1Key(), DID1), kem]);
      for (const size of [0, 31, 33]) {
        await expect(update(user1, agentId, newX25519Key(hexlify(randomBytes(size))))).to.be.revertedWith("Invalid X25519 key length");
      }
      expect(await registry.getKEMKey(agentId)).to.equal(kem.publicKey);
    });

    it("rotates the only key of an agent", async function () {
      const [kem, next] = [newX25519Key(), newX25519Key()];
      const agentId = await registered(user1, DID1, [kem]);
      await update(user1, agentId, next);
      expect(await registry.getKEMKey(agentId)).to.equal(next.publicKey);
      expect(await hashes(agentId)).to.deep.equal([idOf(agentId, next)]);
    });

    it("sets the first KEM key of an agent that has none", async function () {
      const [sign, kem] = [newSecp256k1Key(), newX25519Key()];
      const agentId = await registered(user1, DID1, [entry(sign, DID1)]);
      await update(user1, agentId, kem);
      expect(await registry.getKEMKey(agentId)).to.equal(kem.publicKey);
      expect(await hashes(agentId)).to.deep.equal([sign, kem].map((k) => idOf(agentId, k)));
    });

    it("selects an X25519 key that the agent already lists", async function () {
      const [sign, first, second] = [newSecp256k1Key(), newX25519Key(), newX25519Key()];
      const agentId = await registered(user1, DID1, [entry(sign, DID1), first]);
      await registry.connect(user1).addKey(agentId, second.publicKey, 2, second.proof);
      expect(await registry.getKEMKey(agentId)).to.equal(first.publicKey);
      await update(user1, agentId, second);
      await update(user1, agentId, second); // repeating the current key does not change the list
      expect(await registry.getKEMKey(agentId)).to.equal(second.publicKey);
      expect(await hashes(agentId)).to.deep.equal([sign, second].map((k) => idOf(agentId, k)));
    });

    it("refuses a signing key of this or of another agent", async function () {
      const [ed, otherEd, kem1] = [newEd25519Key(), newEd25519Key(), newX25519Key()];
      const agentId = await registered(user1, DID1, [entry(ed, DID1), kem1]);
      await registered(user2, DID2, [entry(otherEd, DID2)]);
      await expect(update(user1, agentId, newX25519Key(ed.publicKey))).to.be.revertedWith("Key already used");
      await expect(update(user1, agentId, newX25519Key(otherEd.publicKey))).to.be.revertedWith("Key already used");
      expect(await registry.getKEMKey(agentId)).to.equal(kem1.publicKey);
      expect((await hashes(agentId)).length).to.equal(2);
    });

    it("rotates at the key limit but does not exceed it", async function () {
      const full = async (did, user, withKem) => {
        const keys = Array.from({ length: withKem ? 9 : 10 }, () => entry(newSecp256k1Key(), did));
        return registered(user, did, withKem ? [...keys, newX25519Key()] : keys);
      };
      const withKem = await full(DID1, user1, true);
      const next = newX25519Key();
      await update(user1, withKem, next);
      expect((await hashes(withKem)).length).to.equal(10);
      expect(await registry.getKEMKey(withKem)).to.equal(next.publicKey);

      const withoutKem = await full(DID2, user2, false);
      await expect(update(user2, withoutKem, newX25519Key())).to.be.revertedWith("Max keys reached");
    });
  });
});
