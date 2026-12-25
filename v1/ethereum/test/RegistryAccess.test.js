/**
 * Who may change what in AgentCardRegistry and AgentCardVerifyHook: activation, settings, operators, records of
 * key use, and X25519 entries, for which the specification defines no proof of possession
 * (SAGE 0.9.0-draft.1.1, chapter 06 sections 3, 3.1 and 4).
 */
import { expect } from "chai";
import { AbiCoder, hexlify, keccak256, MaxUint256, parseEther, randomBytes, ZeroAddress, ZeroHash } from "ethers";
import { network } from "hardhat";
import {
  deployRegistry, KeyType, keyId, newEd25519Key, newSecp256k1Key, newX25519Key,
} from "./helpers/keyProof.js";

const { ethers } = await network.connect();
const DELAY = 3600;

describe("Registry access", function () {
  let registry, hook, admin, alice, bob, operator, chainId;
  const DID1 = "did:sage:ethereum:0x1111111111111111111111111111111111111111";
  const DID2 = "did:sage:ethereum:0x2222222222222222222222222222222222222222";

  beforeEach(async function () {
    [admin, alice, bob, operator] = await ethers.getSigners();
    ({ registry, hook } = await deployRegistry(ethers));
    chainId = (await ethers.provider.getNetwork()).chainId;
  });

  async function advance(seconds) {
    await ethers.provider.send("evm_increaseTime", [seconds]);
    await ethers.provider.send("evm_mine");
  }
  /** Commits, waits and reveals; returns the promise of the registration transaction. */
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
    await advance(61);
    return registry.connect(user).registerAgentWithParams({
      did, name: "Agent", description: "", endpoint: "https://example.com", capabilities: "{}",
      keys, keyTypes: entries.map((e) => e.type), signatures: entries.map((e) => e.proof), salt,
    });
  }
  const registered = async (user, did, entries) => {
    await register(user, did, entries);
    return registry.didToAgentId(did);
  };
  const signing = (key, did) => ({ type: key.type, publicKey: key.publicKey, proof: key.prove(did) });
  const kemId = (agentId, publicKey) => keyId(agentId, KeyType.X25519, publicKey);

  describe("activateAgent", function () {
    let agentId;
    const isActive = () => registry.isAgentActive(DID1);

    beforeEach(async function () {
      agentId = await registered(alice, DID1, [signing(newSecp256k1Key(), DID1)]);
    });

    for (const [name, deactivate] of [
      ["deactivateAgentByHash", (user) => registry.connect(user).deactivateAgentByHash(agentId)],
      ["deactivateAgent", (user) => registry.connect(user).deactivateAgent(DID1)],
    ]) {
      it(`only the owner or an operator can activate after the owner called ${name}`, async function () {
        await advance(DELAY);
        await registry.connect(bob).activateAgent(agentId); // the first activation is open to anyone
        await deactivate(alice);
        await expect(registry.connect(bob).activateAgent(agentId)).to.be.revertedWith("Not agent owner");
        expect(await isActive()).to.equal(false);
      });

      it(`only the owner or an operator can activate after the owner called ${name} during the delay`, async function () {
        await deactivate(alice);
        await advance(DELAY);
        await expect(registry.connect(bob).activateAgent(agentId)).to.be.revertedWith("Not agent owner");
        expect(await isActive()).to.equal(false);
      });

      it(`only the owner or an operator can activate after an operator called ${name}`, async function () {
        await registry.connect(alice).setApprovalForAgent(agentId, operator.address, true);
        await advance(DELAY);
        await registry.connect(alice).activateAgent(agentId);
        await deactivate(operator);
        await expect(registry.connect(bob).activateAgent(agentId)).to.be.revertedWith("Not agent owner");
        expect(await isActive()).to.equal(false);
      });
    }

    it("lets the owner activate again, and the next deactivation holds as well", async function () {
      await advance(DELAY);
      await registry.connect(alice).activateAgent(agentId);
      for (let round = 0; round < 2; round++) {
        await registry.connect(alice).deactivateAgentByHash(agentId);
        await expect(registry.connect(bob).activateAgent(agentId)).to.be.revertedWith("Not agent owner");
        await registry.connect(alice).activateAgent(agentId);
        expect(await isActive()).to.equal(true);
      }
    });

    it("lets an operator activate again only while the approval holds and only for that agent", async function () {
      const otherId = await registered(bob, DID2, [signing(newSecp256k1Key(), DID2)]);
      await registry.connect(alice).setApprovalForAgent(agentId, operator.address, true);
      await advance(DELAY);
      await registry.connect(alice).deactivateAgentByHash(agentId);
      await registry.connect(bob).deactivateAgentByHash(otherId);

      await expect(registry.connect(operator).activateAgent(otherId)).to.be.revertedWith("Not agent owner");
      await registry.connect(operator).activateAgent(agentId);
      expect(await isActive()).to.equal(true);

      await registry.connect(alice).deactivateAgentByHash(agentId);
      await registry.connect(alice).setApprovalForAgent(agentId, operator.address, false);
      await expect(registry.connect(operator).activateAgent(agentId)).to.be.revertedWith("Not agent owner");
    });

    it("does not let a deactivation shorten the delay", async function () {
      await registry.connect(alice).deactivateAgentByHash(agentId);
      await expect(registry.connect(alice).activateAgent(agentId)).to.be.revertedWith("Activation delay not passed");
      await advance(DELAY);
      await registry.connect(alice).activateAgent(agentId);
      expect(await isActive()).to.equal(true);
    });

    it("keeps the first activation of one agent open when another agent is deactivated", async function () {
      const otherId = await registered(bob, DID2, [signing(newSecp256k1Key(), DID2)]);
      await advance(DELAY);
      await registry.connect(alice).deactivateAgentByHash(agentId);
      await registry.connect(operator).activateAgent(otherId);
      expect(await registry.isAgentActive(DID2)).to.equal(true);
    });
  });

  describe("settings of the registry", function () {
    const settings = [
      ["setRegistrationStake", (user) => registry.connect(user).setRegistrationStake(5n), "registrationStake", 5n],
      ["setActivationDelay", (user) => registry.connect(user).setActivationDelay(5n), "activationDelay", 5n],
    ];
    for (const [name, set, getter, value] of settings) {
      it(`only the owner of the registry can call ${name}`, async function () {
        const before = await registry[getter]();
        for (const user of [alice, bob]) {
          await expect(set(user)).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount").withArgs(user.address);
        }
        expect(await registry[getter]()).to.equal(before);
        await set(admin);
        expect(await registry[getter]()).to.equal(value);
      });
    }

    it("only the owner of the registry can replace the hook", async function () {
      const next = await (await ethers.deployContract("AgentCardVerifyHook")).getAddress();
      await expect(registry.connect(bob).setVerifyHook(next)).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount");
      await registry.connect(admin).setVerifyHook(next);
      expect(await registry.verifyHook()).to.equal(next);
    });

    it("the activation delay is at most 7 days", async function () {
      const longest = BigInt(7 * 86400);
      for (const delay of [longest + 1n, MaxUint256]) {
        await expect(registry.connect(admin).setActivationDelay(delay)).to.be.revertedWith("Activation delay too long");
      }
      expect(await registry.activationDelay()).to.equal(BigInt(DELAY));
      for (const delay of [0n, longest]) {
        await registry.connect(admin).setActivationDelay(delay);
        expect(await registry.activationDelay()).to.equal(delay);
      }
    });
  });

  describe("setApprovalForAgent", function () {
    let agentId;
    beforeEach(async function () {
      agentId = await registered(alice, DID1, [signing(newSecp256k1Key(), DID1)]);
    });

    it("only the owner of the agent can approve an operator, not the registry owner or another account", async function () {
      const otherId = await registered(bob, DID2, [signing(newSecp256k1Key(), DID2)]);
      for (const [user, id] of [[bob, agentId], [admin, agentId], [alice, otherId], [alice, ZeroHash]]) {
        await expect(registry.connect(user).setApprovalForAgent(id, operator.address, true)).to.be.revertedWith("Not agent owner");
        expect(await registry.isApprovedOperator(id, operator.address)).to.equal(false);
      }
    });

    it("an operator can neither approve another operator nor withdraw an approval", async function () {
      await registry.connect(alice).setApprovalForAgent(agentId, operator.address, true);
      await registry.connect(alice).setApprovalForAgent(agentId, admin.address, true);
      for (const [account, approved] of [[bob, true], [admin, false]]) {
        await expect(registry.connect(operator).setApprovalForAgent(agentId, account.address, approved)).to.be.revertedWith("Not agent owner");
      }
      expect(await registry.isApprovedOperator(agentId, bob.address)).to.equal(false);
      expect(await registry.isApprovedOperator(agentId, admin.address)).to.equal(true);
    });

    it("the owner cannot approve the zero address or itself", async function () {
      await expect(registry.connect(alice).setApprovalForAgent(agentId, ZeroAddress, true)).to.be.revertedWith("Invalid operator");
      await expect(registry.connect(alice).setApprovalForAgent(agentId, alice.address, true)).to.be.revertedWith("Cannot approve self");
    });

    it("an operator can replace the keys while the approval holds, and the keys stay replaced after it", async function () {
      const [first] = (await registry.getAgent(agentId)).keyHashes;
      const next = newSecp256k1Key();
      await registry.connect(alice).setApprovalForAgent(agentId, operator.address, true);
      await registry.connect(operator).addKey(agentId, next.publicKey, next.type, next.prove(DID1));
      await registry.connect(operator).revokeKey(agentId, first);
      await registry.connect(alice).setApprovalForAgent(agentId, operator.address, false);

      const nextHash = keccak256(next.publicKey);
      expect([...(await registry.getAgent(agentId)).keyHashes]).to.deep.equal([nextHash]);
      await expect(registry.connect(operator).revokeKey(agentId, nextHash)).to.be.revertedWith("Not agent owner");
    });
  });

  describe("records of key use in the hook", function () {
    it("only the owner of the hook can mark a key as used", async function () {
      const hash = hexlify(randomBytes(32));
      for (const user of [alice, bob]) {
        await expect(hook.connect(user).markKeyUsed(hash, user.address)).to.be.revertedWithCustomError(hook, "OwnableUnauthorizedAccount");
      }
      expect(await hook.keyToOwner(hash)).to.equal(ZeroAddress);
      await hook.connect(admin).markKeyUsed(hash, alice.address);
      expect(await hook.keyToOwner(hash)).to.equal(alice.address);
      expect(await hook.dailyRegistrationCount(alice.address)).to.equal(1n);
    });

    it("the registry reads the records and writes none", async function () {
      const [listed, recorded] = [newSecp256k1Key(), newSecp256k1Key()];
      await register(alice, DID1, [signing(listed, DID1)]);
      expect(await hook.keyToOwner(keccak256(listed.publicKey))).to.equal(ZeroAddress);
      expect(await hook.dailyRegistrationCount(alice.address)).to.equal(0n);

      await hook.connect(admin).markKeyUsed(keccak256(recorded.publicKey), bob.address);
      await expect(register(alice, DID2, [signing(recorded, DID2)])).to.be.revertedWith("Key already used by another agent");
      await register(bob, DID2, [signing(recorded, DID2)]);
    });
  });

  describe("X25519 entries", function () {
    let ed25519, kem25519, otherId;

    /** Another agent (otherId) lists the same two values as X25519 keys. */
    beforeEach(async function () {
      [ed25519, kem25519] = [newEd25519Key(), hexlify(randomBytes(32))];
      otherId = await registered(bob, DID2, [signing(newSecp256k1Key(), DID2), newX25519Key(kem25519)]);
      const edAsKem = newX25519Key(ed25519.publicKey);
      await registry.connect(bob).addKey(otherId, edAsKem.publicKey, edAsKem.type, edAsKem.proof);
    });

    /** The keys that a verifier uses, chapter 06 section 3.1. The registry has checked the proofs. */
    async function select(did) {
      const record = await registry.getAgentByDID(did);
      const keys = await Promise.all(record.keyHashes.map((hash) => registry.getKey(hash)));
      const first = (type) => keys.find((k) => Number(k.keyType) === type)?.keyData;
      const kem = keys.filter((k) => Number(k.keyType) === KeyType.X25519).map((k) => k.keyData);
      return {
        signing: first(KeyType.ECDSA) ?? first(KeyType.Ed25519),
        kem: record.kemPublicKey === "0x" ? kem[0] : kem.find((k) => k === record.kemPublicKey),
      };
    }

    it("belong to one agent, so that another agent can register the same keys", async function () {
      await register(alice, DID1, [signing(ed25519, DID1), newX25519Key(kem25519)]);
      expect(await select(DID1)).to.deep.equal({ signing: ed25519.publicKey, kem: kem25519 });
    });

    it("belong to one agent, so that another agent can use the same keys in addKey and updateKEMKey", async function () {
      const agentId = await registered(alice, DID1, [signing(newSecp256k1Key(), DID1)]);
      await registry.connect(alice).addKey(agentId, ed25519.publicKey, ed25519.type, ed25519.prove(DID1));
      const kem = newX25519Key(kem25519);
      const snapshot = await ethers.provider.send("evm_snapshot");
      await registry.connect(alice).addKey(agentId, kem.publicKey, kem.type, kem.proof);
      expect((await select(DID1)).kem).to.equal(kem25519);
      await ethers.provider.send("evm_revert", [snapshot]);
      await registry.connect(alice).updateKEMKey(agentId, kem.publicKey, kem.proof);
      expect((await select(DID1)).kem).to.equal(kem25519);
    });

    it("are separate for each agent, and name their own type", async function () {
      const kem = newX25519Key(kem25519);
      const agentId = await registered(alice, DID1, [signing(ed25519, DID1), kem]);
      const edHash = keccak256(ed25519.publicKey);
      expect([...(await registry.getAgent(agentId)).keyHashes]).to.deep.equal([edHash, kemId(agentId, kem25519)]);

      const [ed, own, foreign, foreignEd] = await Promise.all(
        [edHash, kemId(agentId, kem25519), kemId(otherId, kem25519), kemId(otherId, ed25519.publicKey)].map((id) => registry.getKey(id))
      );
      expect([ed, own, foreign, foreignEd].map((k) => Number(k.keyType))).to.deep.equal([KeyType.Ed25519, 2, 2, 2]);
      expect(ed.signature).to.equal(ed25519.prove(DID1));
      expect([own, foreign].map((k) => k.signature)).to.deep.equal(["0x", "0x"]);
      expect([own, foreign].map((k) => k.keyData)).to.deep.equal([kem25519, kem25519]);
      // No X25519 entry stands under the hash of the key alone, where a reader could not tell the agents apart.
      expect((await registry.getKey(keccak256(kem25519))).registeredAt).to.equal(0n);
    });

    it("are revoked by their own agent only, and only for that agent", async function () {
      const agentId = await registered(alice, DID1, [signing(ed25519, DID1), newX25519Key(kem25519)]);
      const [ownId, foreignId] = [kemId(agentId, kem25519), kemId(otherId, kem25519)];
      const state = async () => Promise.all([ownId, foreignId].map(async (id) => (await registry.getKey(id)).verified));

      for (const id of [ownId, keccak256(kem25519), keccak256(ed25519.publicKey)]) {
        await expect(registry.connect(bob).revokeKey(otherId, id)).to.be.revertedWith("Key not listed by agent");
      }
      await registry.connect(bob).revokeKey(otherId, foreignId);
      expect(await state()).to.deep.equal([true, false]);
      expect(await registry.getKEMKey(otherId)).to.equal("0x");
      expect(await select(DID1)).to.deep.equal({ signing: ed25519.publicKey, kem: kem25519 });

      await registry.connect(alice).revokeKey(agentId, ownId);
      expect(await state()).to.deep.equal([false, false]);
      expect((await select(DID1)).kem).to.equal(undefined);
    });

    it("stay revoked for the agent that revoked them, and rotation in one agent leaves the other alone", async function () {
      const kem = newX25519Key(kem25519);
      const agentId = await registered(alice, DID1, [signing(ed25519, DID1), kem]);
      const next = newX25519Key();
      await registry.connect(bob).updateKEMKey(otherId, next.publicKey, next.proof);
      expect((await registry.getKey(kemId(otherId, kem25519))).verified).to.equal(false);
      expect((await registry.getKey(kemId(agentId, kem25519))).verified).to.equal(true);

      await registry.connect(alice).revokeKey(agentId, kemId(agentId, kem25519));
      await expect(registry.connect(alice).addKey(agentId, kem25519, 2, kem.proof)).to.be.revertedWith("Key already used");
      await expect(registry.connect(alice).updateKEMKey(agentId, kem25519, kem.proof)).to.be.revertedWith("Key already used");
    });

    it("are refused for a proven signing key of any agent, listed or revoked, and leave its entry unchanged", async function () {
      const agentId = await registered(alice, DID1, [signing(newSecp256k1Key(), DID1), signing(ed25519, DID1)]);
      const edHash = keccak256(ed25519.publicKey);
      const other = newEd25519Key();
      await registry.connect(alice).addKey(agentId, other.publicKey, other.type, other.prove(DID1));
      const asKem = newX25519Key(other.publicKey);
      const refused = () => expect(registry.connect(bob).addKey(otherId, asKem.publicKey, 2, asKem.proof)).to.be.revertedWith("Key already used");

      await refused();
      expect((await registry.getKey(keccak256(other.publicKey))).signature).to.equal(other.prove(DID1));
      await registry.connect(alice).revokeKey(agentId, keccak256(other.publicKey));
      await refused();
      expect((await registry.getKey(keccak256(other.publicKey))).verified).to.equal(false);

      // Revoking the X25519 entry of the same bytes does not touch the signing key either.
      await registry.connect(bob).revokeKey(otherId, kemId(otherId, ed25519.publicKey));
      expect((await registry.getKey(edHash)).verified).to.equal(true);
    });

    it("never let one agent list one 32-byte value under two key types", async function () {
      const agentId = await registered(alice, DID1, [signing(newSecp256k1Key(), DID1), newX25519Key(ed25519.publicKey)]);
      await expect(registry.connect(alice).addKey(agentId, ed25519.publicKey, ed25519.type, ed25519.prove(DID1)))
        .to.be.revertedWith("Key already used");
    });
  });
});
