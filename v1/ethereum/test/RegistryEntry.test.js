/**
 * What the entry of an agent says and when it changes: updatedAt and agentNonce, the end of all changes when the
 * agent is closed, the limits of time and number, and the settings that the owner of the registry changes.
 */
import { expect } from "chai";
import { AbiCoder, keccak256, parseEther, randomBytes, ZeroAddress } from "ethers";
import { network } from "hardhat";
import {
  deployRegistry, KeyType, keyId, newEd25519Key, newSecp256k1Key, newX25519Key,
} from "./helpers/keyProof.js";

const { ethers } = await network.connect();
const STAKE = parseEther("0.01");
const MINUTE = 60n;
const HOUR = 3600n;
const DAY = 86400n;

describe("Registry entry", function () {
  let registry, hook, verifier, admin, alice, bob, operator, chainId;
  let count = 0;

  beforeEach(async function () {
    [admin, alice, bob, operator] = await ethers.getSigners();
    ({ registry, hook, verifier } = await deployRegistry(ethers));
    chainId = (await ethers.provider.getNetwork()).chainId;
  });

  const now = async () => BigInt((await ethers.provider.getBlock("latest")).timestamp);
  /** Sets the time of the next block, in which the next transaction runs. */
  const at = (time) => ethers.provider.send("evm_setNextBlockTimestamp", [Number(time)]);
  const later = async (seconds) => at((await now()) + seconds);
  const newDID = () => `did:sage:ethereum:agent-${++count}`;
  function newRegistration(owner, keys = [newSecp256k1Key()], did = newDID()) {
    const params = {
      did, name: "Agent", description: "", endpoint: "https://example.com", capabilities: "{}",
      keys: keys.map((key) => key.publicKey), keyTypes: keys.map((key) => key.type),
      signatures: keys.map((key) => key.proof ?? key.prove(did)), salt: randomBytes(32),
    };
    const commitment = keccak256(
      AbiCoder.defaultAbiCoder().encode(
        ["string", "bytes[]", "address", "bytes32", "uint256"], [did, params.keys, owner.address, params.salt, chainId]
      )
    );
    return { did, params, commitment };
  }
  const commit = (user, registration, value = STAKE) =>
    registry.connect(user).commitRegistration(registration.commitment, { value });
  const reveal = (user, registration) => registry.connect(user).registerAgentWithParams(registration.params);
  async function registered(user, keys) {
    const registration = newRegistration(user, keys);
    await commit(user, registration);
    await later(MINUTE);
    await reveal(user, registration);
    return { did: registration.did, id: await registry.didToAgentId(registration.did) };
  }

  describe("updatedAt and agentNonce", function () {
    let agent, signingKey, kemKey;
    beforeEach(async function () {
      [signingKey, kemKey] = [newSecp256k1Key(), newX25519Key()];
      agent = await registered(alice, [signingKey, kemKey]);
      await registry.connect(alice).setApprovalForAgent(agent.id, operator.address, true);
    });
    const state = async () => [(await registry.getAgent(agent.id)).updatedAt, await registry.agentNonce(agent.id)];
    /** Runs the call at a known time and checks that the entry has this time and counts one more change. */
    async function expectChange(name, call, wait = HOUR) {
      const [, nonce] = await state();
      const { registeredAt } = await registry.getAgent(agent.id);
      const time = (await now()) + wait;
      await at(time);
      await call();
      expect(await state(), name).to.deep.equal([time, nonce + 1n]);
      expect((await registry.getAgent(agent.id)).registeredAt, name).to.equal(registeredAt);
    }

    it("start with the time of the registration and with zero", async function () {
      expect(await state()).to.deep.equal([(await registry.getAgent(agent.id)).registeredAt, 0n]);
    });

    it("change with every activation, deactivation and the closing", async function () {
      const as = (user) => registry.connect(user);
      await expectChange("first activation", () => as(bob).activateAgent(agent.id));
      await expectChange("deactivateAgentByHash", () => as(alice).deactivateAgentByHash(agent.id));
      await expectChange("activation", () => as(operator).activateAgent(agent.id));
      await expectChange("deactivateAgent", () => as(operator).deactivateAgent(agent.did));
      await expectChange("repeated deactivateAgent", () => as(alice).deactivateAgent(agent.did));
      await expectChange("repeated deactivateAgentByHash", () => as(alice).deactivateAgentByHash(agent.id));
      await expectChange("closeAgent", () => as(alice).closeAgent(agent.id), 30n * DAY);
    });

    for (const role of ["owner", "operator"]) {
      it(`change with every change of the keys and data by the ${role}`, async function () {
        const as = registry.connect(role === "owner" ? alice : operator);
        const [added, nextKem] = [newEd25519Key(), newX25519Key()];
        await expectChange("addKey", () => as.addKey(agent.id, added.publicKey, added.type, added.prove(agent.did)));
        await expectChange("revokeKey", () => as.revokeKey(agent.id, keccak256(added.publicKey)));
        await expectChange("updateKEMKey", () => as.updateKEMKey(agent.id, nextKem.publicKey, "0x"));
        await expectChange("updateKEMKey, same key", () => as.updateKEMKey(agent.id, nextKem.publicKey, "0x"));
        await expectChange("updateAgent", () => as.updateAgent(agent.id, "https://example.org/a", "{}"));
        await expectChange("updateAgentEndpoint", () => as.updateAgentEndpoint(agent.did, "https://example.org/b"));
        expect((await registry.getAgent(agent.id)).endpoint).to.equal("https://example.org/b");
      });
    }

    it("stay as they are when an approval changes, a call is refused, or another agent changes", async function () {
      const other = await registered(bob);
      const before = await state();
      await registry.connect(alice).setApprovalForAgent(agent.id, bob.address, true);
      await registry.connect(alice).setApprovalForAgent(agent.id, bob.address, false);
      await expect(registry.connect(bob).updateAgent(agent.id, "x", "{}")).to.be.revertedWith("Not agent owner");
      await expect(registry.connect(alice).addKey(agent.id, kemKey.publicKey, kemKey.type, "0x")).to.be.revertedWith("Key already used");
      await registry.connect(bob).updateAgentEndpoint(other.did, "https://example.org");
      expect(await state()).to.deep.equal(before);
      expect(await registry.agentNonce(other.id)).to.equal(1n);
    });

    it("count two changes in one block separately", async function () {
      await ethers.provider.send("evm_setAutomine", [false]);
      let sent;
      try {
        sent = [];
        for (const endpoint of ["https://example.org/1", "https://example.org/2"]) {
          sent.push(await registry.connect(alice).updateAgentEndpoint(agent.did, endpoint, { gasLimit: 200000n }));
        }
        await ethers.provider.send("evm_mine");
      } finally {
        await ethers.provider.send("evm_setAutomine", [true]);
      }
      const blocks = await Promise.all(sent.map(async (tx) => (await tx.wait()).blockNumber));
      expect(blocks[0]).to.equal(blocks[1]);
      expect(await state()).to.deep.equal([await now(), 2n]);
    });
  });

  describe("a closed agent", function () {
    let agent, keys;
    const entry = async () => [
      (await registry.getAgent(agent.id)).toArray(), await registry.agentNonce(agent.id),
      await registry.agentStakes(agent.id), await registry.agentClosed(agent.id),
    ];
    beforeEach(async function () {
      keys = [newSecp256k1Key(), newEd25519Key(), newX25519Key()];
      agent = await registered(alice, keys);
      await registry.connect(alice).setApprovalForAgent(agent.id, operator.address, true);
      await later(30n * DAY);
      await registry.connect(alice).closeAgent(agent.id);
    });

    const nextKey = newEd25519Key();
    const changes = [
      ["addKey", (as) => as.addKey(agent.id, nextKey.publicKey, nextKey.type, nextKey.prove(agent.did))],
      ["revokeKey", (as) => as.revokeKey(agent.id, keccak256(keys[1].publicKey))],
      ["updateKEMKey", (as) => as.updateKEMKey(agent.id, newX25519Key().publicKey, "0x")],
      ["updateAgent", (as) => as.updateAgent(agent.id, "https://example.org", "{}")],
      ["updateAgentEndpoint", (as) => as.updateAgentEndpoint(agent.did, "https://example.org")],
      ["activateAgent", (as) => as.activateAgent(agent.id)],
    ];
    for (const [name, change] of changes) {
      it(`refuses ${name} by the owner and an operator, and its entry stays as it is`, async function () {
        const before = await entry();
        for (const user of [alice, operator]) {
          await expect(change(registry.connect(user))).to.be.revertedWith("Agent already closed");
        }
        expect(await entry()).to.deep.equal(before);
      });
    }

    it("can be deactivated, which leaves its entry as it is", async function () {
      const before = await entry();
      for (const user of [alice, operator]) {
        await later(HOUR);
        await expect(registry.connect(user).deactivateAgentByHash(agent.id)).to.emit(registry, "AgentDeactivatedByHash");
        await expect(registry.connect(user).deactivateAgent(agent.did)).to.emit(registry, "AgentDeactivated");
      }
      expect(await entry()).to.deep.equal(before);
    });

    it("lets its owner withdraw the approval of an operator", async function () {
      await registry.connect(alice).setApprovalForAgent(agent.id, operator.address, false);
      expect(await registry.isApprovedOperator(agent.id, operator.address)).to.equal(false);
      await expect(registry.connect(operator).deactivateAgentByHash(agent.id)).to.be.revertedWith("Not agent owner");
    });

    it("tells a stranger that the call is not theirs", async function () {
      for (const [name, change] of changes.slice(0, 5)) {
        const reason = name === "updateAgentEndpoint" ? "Not authorized" : "Not agent owner";
        await expect(change(registry.connect(bob)), name).to.be.revertedWith(reason);
      }
      for (const user of [bob, operator]) {
        await expect(registry.connect(user).closeAgent(agent.id)).to.be.revertedWith("Not agent owner");
      }
    });

    it("does not stop changes of the other agents of its owner", async function () {
      const other = await registered(alice);
      await registry.connect(alice).updateAgent(other.id, "https://example.org", "{}");
      expect((await registry.getAgent(other.id)).endpoint).to.equal("https://example.org");
    });
  });

  describe("revokeKey while the registry is paused", function () {
    it("works for the owner and an operator, also for the KEM key, but not for the last key", async function () {
      const [first, second, kem] = [newSecp256k1Key(), newEd25519Key(), newX25519Key()];
      const agent = await registered(alice, [first, second, kem]);
      await registry.connect(alice).setApprovalForAgent(agent.id, operator.address, true);
      await registry.connect(admin).pause();

      await registry.connect(alice).revokeKey(agent.id, keccak256(first.publicKey));
      expect((await registry.getKey(keccak256(first.publicKey))).verified).to.equal(false);
      await registry.connect(operator).revokeKey(agent.id, keyId(agent.id, KeyType.X25519, kem.publicKey));
      expect(await registry.getKEMKey(agent.id)).to.equal("0x");
      const left = keccak256(second.publicKey);
      expect([...(await registry.getAgent(agent.id)).keyHashes]).to.deep.equal([left]);
      await expect(registry.connect(alice).revokeKey(agent.id, left)).to.be.revertedWith("Cannot revoke last key");
      await expect(registry.connect(bob).revokeKey(agent.id, left)).to.be.revertedWith("Not agent owner");
    });
  });

  describe("what a registration records", function () {
    it("the chain, the owner and one time for the agent and its keys", async function () {
      const keys = [newSecp256k1Key(), newEd25519Key(), newX25519Key()];
      const agent = await registered(alice, keys);
      const [time, record] = [await now(), await registry.getAgent(agent.id)];
      expect([record.chainId, record.owner]).to.deep.equal([chainId, alice.address]);
      expect([record.registeredAt, record.updatedAt]).to.deep.equal([time, time]);
      for (const hash of record.keyHashes) expect((await registry.getKey(hash)).registeredAt).to.equal(time);
    });

    it("the time of a key that is listed later", async function () {
      const agent = await registered(alice);
      const [key, kem] = [newEd25519Key(), newX25519Key()];
      await later(HOUR);
      await registry.connect(alice).addKey(agent.id, key.publicKey, key.type, key.prove(agent.did));
      expect((await registry.getKey(keccak256(key.publicKey))).registeredAt).to.equal(await now());
      await later(HOUR);
      await registry.connect(alice).updateKEMKey(agent.id, kem.publicKey, "0x");
      expect((await registry.getKey(keyId(agent.id, KeyType.X25519, kem.publicKey))).registeredAt).to.equal(await now());
    });

    it("the agents of an account in their order, and resolveAgentByAddress returns the first", async function () {
      const agents = [await registered(alice), await registered(alice), await registered(alice)];
      expect([...(await registry.getAgentsByOwner(alice.address))]).to.deep.equal(agents.map((agent) => agent.id));
      const info = await registry.resolveAgentByAddress(alice.address);
      expect([info.agentId, info.agentAddress]).to.deep.equal([agents[0].did, alice.address]);
    });
  });

  describe("limits", function () {
    it("a registration comes one minute to one hour after the commitment, both included", async function () {
      const registration = newRegistration(alice);
      await commit(alice, registration);
      const committed = await now();
      const cases = [
        [MINUTE - 1n, "Reveal too soon"], [MINUTE, null], [HOUR, null], [HOUR + 1n, "Commitment expired"],
      ];
      for (const [age, reason] of cases) {
        const snapshot = await ethers.provider.send("evm_snapshot");
        await at(committed + age);
        if (reason) await expect(reveal(alice, registration)).to.be.revertedWith(reason);
        else await reveal(alice, registration);
        expect((await registry.didToAgentId(registration.did)) !== ethers.ZeroHash, `age ${age}`).to.equal(reason === null);
        await ethers.provider.send("evm_revert", [snapshot]);
      }
    });

    it("the first activation is possible from agentActivationTime on", async function () {
      const agent = await registered(alice);
      const time = await registry.agentActivationTime(agent.id);
      expect(time).to.equal((await registry.getAgent(agent.id)).registeredAt + HOUR);
      await at(time - 1n);
      await expect(registry.connect(alice).activateAgent(agent.id)).to.be.revertedWith("Activation delay not passed");
      await at(time);
      await registry.connect(alice).activateAgent(agent.id);
      expect(await registry.isAgentActive(agent.did)).to.equal(true);
    });

    it("an account can commit 24 times a day, and again on the next day", async function () {
      const midnight = ((await now()) / DAY + 1n) * DAY;
      const next = () => commit(alice, newRegistration(alice), 0n);
      await registry.connect(admin).setRegistrationStake(0n);
      for (const day of [0n, 1n]) {
        await at(midnight + day * DAY);
        for (let i = 0; i < 24; i++) await next();
        await at(midnight + (day + 1n) * DAY - 1n); // the last second of the day
        await expect(next()).to.be.revertedWith("Daily registration limit exceeded");
        if (day === 0n) await commit(bob, newRegistration(bob), 0n);
      }
    });
  });

  describe("settings of the owner of the registry", function () {
    it("report the old and the new value", async function () {
      const next = await (await ethers.deployContract("AgentCardVerifyHook")).getAddress();
      const as = registry.connect(admin);
      await expect(as.setRegistrationStake(5n)).to.emit(registry, "RegistrationStakeUpdated").withArgs(STAKE, 5n);
      await expect(as.setRegistrationStake(0n)).to.emit(registry, "RegistrationStakeUpdated").withArgs(5n, 0n);
      await expect(as.setActivationDelay(7n)).to.emit(registry, "ActivationDelayUpdated").withArgs(HOUR, 7n);
      await expect(as.setVerifyHook(next)).to.emit(registry, "VerifyHookUpdated").withArgs(await hook.getAddress(), next);
      expect([await registry.registrationStake(), await registry.activationDelay(), await registry.verifyHook()])
        .to.deep.equal([0n, 7n, next]);
    });

    it("the hook must be a contract, from the deployment on", async function () {
      const [current, checker] = [await hook.getAddress(), await verifier.getAddress()];
      const factory = await ethers.getContractFactory("AgentCardRegistry");
      for (const address of [ZeroAddress, bob.address]) {
        await expect(registry.connect(admin).setVerifyHook(address)).to.be.revertedWith("Invalid hook address");
        await expect(factory.deploy(address, checker)).to.be.revertedWith("Invalid hook address");
      }
      expect(await registry.verifyHook()).to.equal(current);
    });
  });
});
