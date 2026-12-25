/**
 * The ether that AgentCardRegistry holds, how an agent ends, and what a pause stops.
 *
 * The invariant: every wei paid in belongs to one commitment or one agent, the account that paid it can get it
 * back, and nobody else can.
 */
import { expect } from "chai";
import { AbiCoder, keccak256, MaxUint256, parseEther, randomBytes, ZeroHash } from "ethers";
import { network } from "hardhat";
import { deployRegistry, newEd25519Key, newSecp256k1Key, newX25519Key } from "./helpers/keyProof.js";

const { ethers } = await network.connect();
const STAKE = parseEther("0.01");
const DELAY = 3600;
const DAY = 86400;

describe("Registry stake", function () {
  let registry, admin, alice, bob, operator, chainId, registryAddress;
  let count = 0;

  beforeEach(async function () {
    [admin, alice, bob, operator] = await ethers.getSigners();
    ({ registry } = await deployRegistry(ethers));
    chainId = (await ethers.provider.getNetwork()).chainId;
    registryAddress = await registry.getAddress();
  });

  async function advance(seconds) {
    await ethers.provider.send("evm_increaseTime", [seconds]);
    await ethers.provider.send("evm_mine");
  }
  const newDID = () => `did:sage:ethereum:0x${(++count).toString(16).padStart(40, "0")}`;
  /** A registration by `owner`, of a new DID with a new key unless they are given, and its commitment. */
  function newRegistration(owner, { did = newDID(), keys = [newSecp256k1Key()] } = {}) {
    const params = {
      did, name: "Agent", description: "", endpoint: "https://example.com", capabilities: "{}",
      keys: keys.map((key) => key.publicKey), keyTypes: keys.map((key) => key.type),
      signatures: keys.map((key) => key.proof ?? key.prove(did)), salt: randomBytes(32),
    };
    const commitment = keccak256(
      AbiCoder.defaultAbiCoder().encode(
        ["string", "bytes[]", "address", "bytes32", "uint256"], [did, params.keys, owner, params.salt, chainId]
      )
    );
    return { did, params, commitment };
  }
  const commit = (user, registration, value) => registry.connect(user).commitRegistration(registration.commitment, { value });
  const reveal = (user, registration) => registry.connect(user).registerAgentWithParams(registration.params);
  const withdraw = (user) => registry.connect(user).withdrawDeposit();
  const close = (user, agent) => registry.connect(user).closeAgent(agent.id);
  const held = () => ethers.provider.getBalance(registryAddress);

  /** Registers an agent; `between` runs after the commitment and before the reveal. */
  async function registered(user, value = STAKE, between = async () => {}, registration = newRegistration(user.address)) {
    await commit(user, registration, value);
    await between();
    await advance(61);
    await reveal(user, registration);
    return { did: registration.did, id: await registry.didToAgentId(registration.did) };
  }
  /** Moves to the start of the next day, so that the daily limit does not start again during the test. */
  async function startOfDay() {
    const { timestamp } = await ethers.provider.getBlock("latest");
    await advance(DAY - (timestamp % DAY));
  }
  /** What `account` gains from a transaction, without the fee. */
  async function gain(account, send) {
    const address = account.address ?? (await account.getAddress());
    const before = await ethers.provider.getBalance(address);
    const receipt = await (await send()).wait();
    const fee = receipt.from === address ? receipt.gasUsed * receipt.gasPrice : 0n;
    return (await ethers.provider.getBalance(address)) - before + fee;
  }
  const deactivations = [
    ["deactivateAgentByHash", (user, agent) => registry.connect(user).deactivateAgentByHash(agent.id)],
    ["deactivateAgent", (user, agent) => registry.connect(user).deactivateAgent(agent.did)],
  ];
  const deactivate = deactivations[0][1];
  /** Sends both transactions into one block, in this order. */
  async function inOneBlock(...sends) {
    await ethers.provider.send("evm_setAutomine", [false]);
    let sent;
    try {
      sent = [];
      for (const [i, send] of sends.entries()) {
        const tip = BigInt(sends.length - i) * 10n ** 9n;
        sent.push(await send({ gasLimit: 200000n, maxPriorityFeePerGas: tip, maxFeePerGas: 100n * 10n ** 9n }));
      }
      await ethers.provider.send("evm_mine");
    } finally {
      await ethers.provider.send("evm_setAutomine", [true]);
    }
    const receipts = await Promise.all(sent.map((tx) => tx.wait()));
    expect(new Set(receipts.map((receipt) => receipt.blockNumber)).size, "blocks").to.equal(1);
    expect(receipts.map((receipt) => receipt.index), "order").to.deep.equal(sends.map((_, i) => i));
  }

  describe("deposit of a commitment", function () {
    for (const [name, next] of [["raised", "0.03"], ["lowered", "0.002"]]) {
      it(`becomes the stake of the agent as it was paid when the required stake is ${name} before the reveal`, async function () {
        const other = await registered(bob);
        const agent = await registered(alice, STAKE, () => registry.connect(admin).setRegistrationStake(parseEther(next)));
        expect(await registry.agentStakes(agent.id)).to.equal(STAKE);

        await advance(30 * DAY);
        expect(await gain(alice, () => close(alice, agent))).to.equal(STAKE);
        expect(await held()).to.equal(STAKE);
        expect(await gain(bob, () => close(bob, other))).to.equal(STAKE);
        expect(await held()).to.equal(0n);
      });
    }

    it("is public until it becomes the stake of the agent or is withdrawn", async function () {
      const deposits = () => Promise.all([alice, bob].map((user) => registry.commitmentDeposits(user.address)));
      const registration = newRegistration(alice.address);
      expect(await deposits()).to.deep.equal([0n, 0n]);
      await commit(alice, registration, STAKE + 1n);
      await commit(bob, newRegistration(bob.address), STAKE);
      expect(await deposits()).to.deep.equal([STAKE + 1n, STAKE]);
      await advance(61);
      await reveal(alice, registration);
      expect(await deposits()).to.deep.equal([0n, STAKE]);
      await withdraw(bob);
      expect(await deposits()).to.deep.equal([0n, 0n]);
    });

    it("becomes the stake as a whole when it is more than the required stake", async function () {
      const agent = await registered(alice, STAKE * 5n + 7n);
      expect(await registry.agentStakes(agent.id)).to.equal(STAKE * 5n + 7n);
    });

    it("counts towards the next commitment of the same account, also after it expired", async function () {
      await commit(alice, newRegistration(alice.address), STAKE);
      await advance(2 * DELAY);
      const next = newRegistration(alice.address);
      await registry.connect(admin).setRegistrationStake(STAKE + 5n);
      await expect(commit(alice, next, 4n)).to.be.revertedWith("Insufficient stake");
      await expect(commit(bob, newRegistration(bob.address), 5n)).to.be.revertedWith("Insufficient stake");
      await commit(alice, next, 5n);
      await advance(61);
      await reveal(alice, next);
      expect(await registry.agentStakes(await registry.didToAgentId(next.did))).to.equal(STAKE + 5n);
      expect(await held()).to.equal(STAKE + 5n);
    });

    it("counts for one agent only", async function () {
      await registered(alice);
      await expect(commit(alice, newRegistration(alice.address), 0n)).to.be.revertedWith("Insufficient stake");
      await expect(withdraw(alice)).to.be.revertedWith("No deposit");
    });

    it("returns to the account that paid it, with every earlier commitment, and ends the commitment", async function () {
      const last = newRegistration(alice.address);
      await commit(bob, newRegistration(bob.address), STAKE);
      await commit(alice, newRegistration(alice.address), STAKE + 3n);
      await commit(alice, last, STAKE);
      expect(await gain(alice, () => withdraw(alice))).to.equal(2n * STAKE + 3n);
      expect(await held()).to.equal(STAKE);

      expect((await registry.registrationCommitments(alice.address)).timestamp).to.equal(0n);
      expect((await registry.registrationCommitments(bob.address)).timestamp).to.not.equal(0n);
      await advance(61);
      await expect(reveal(alice, last)).to.be.revertedWith("No commitment found");
    });

    it("is returned only to an account that has one", async function () {
      await commit(alice, newRegistration(alice.address), STAKE);
      for (const user of [bob, admin]) await expect(withdraw(user)).to.be.revertedWith("No deposit");
      await withdraw(alice);
      await expect(withdraw(alice)).to.be.revertedWith("No deposit");
      expect(await held()).to.equal(0n);
    });

    it("leaves the account free to commit again after a withdrawal", async function () {
      await commit(alice, newRegistration(alice.address), STAKE);
      await withdraw(alice);
      await expect(commit(alice, newRegistration(alice.address), 0n)).to.be.revertedWith("Insufficient stake");
      const agent = await registered(alice);
      expect(await registry.agentStakes(agent.id)).to.equal(STAKE);
    });

    it("can be withdrawn after it expired, while paused and when the daily commitments are used up", async function () {
      await startOfDay();
      for (let i = 0; i < 24; i++) await commit(alice, newRegistration(alice.address), i === 0 ? STAKE : 0n);
      await expect(commit(alice, newRegistration(alice.address), 0n)).to.be.revertedWith("Daily registration limit exceeded");
      await registry.connect(admin).pause();
      const snapshot = await ethers.provider.send("evm_snapshot");
      expect(await gain(alice, () => withdraw(alice))).to.equal(STAKE);
      await ethers.provider.send("evm_revert", [snapshot]);
      await advance(2 * DELAY);
      expect(await gain(alice, () => withdraw(alice))).to.equal(STAKE);
    });

    it("can be withdrawn when the settings of the registry let nobody register", async function () {
      const registration = newRegistration(alice.address);
      await commit(alice, registration, STAKE);
      await registry.connect(admin).setVerifyHook(registryAddress); // no hook, so every registration reverts
      await registry.connect(admin).setRegistrationStake(MaxUint256);
      await advance(61);
      await expect(reveal(alice, registration)).to.be.revert(ethers);
      expect(await gain(alice, () => withdraw(alice))).to.equal(STAKE);
    });

    it("is not needed to end a commitment while the required stake is 0, and nothing is paid then", async function () {
      await registered(bob); // ether of somebody else in the registry
      await registry.connect(admin).setRegistrationStake(0n);
      const registration = newRegistration(alice.address);
      const isOpen = async () => (await registry.registrationCommitments(alice.address)).timestamp > 0n;
      for (const wait of [0, 2 * DELAY]) { // also after the commitment has expired
        await commit(alice, registration, 0n);
        await advance(wait);
        let ending;
        expect(await gain(alice, () => (ending = withdraw(alice)))).to.equal(0n);
        await expect(ending).to.emit(registry, "CommitmentRecorded").withArgs(alice.address, ZeroHash, () => true);
        expect(await isOpen()).to.equal(false);
        await expect(withdraw(alice)).to.be.revertedWith("No deposit");
      }
      await expect(reveal(alice, registration)).to.be.revertedWith("No commitment found");

      // A registration uses the commitment up, so there is nothing to end after it.
      await registered(alice, 0n);
      await expect(withdraw(alice)).to.be.revertedWith("No deposit");
      expect(await isOpen()).to.equal(true);
      expect(await held()).to.equal(STAKE);
    });

    it("is reported with a zero commitment hash when it is withdrawn", async function () {
      await commit(alice, newRegistration(alice.address), STAKE);
      await expect(withdraw(alice)).to.emit(registry, "CommitmentRecorded").withArgs(alice.address, ZeroHash, () => true);
    });

    it("is neither taken nor returned by a commitment to the zero hash, which is refused", async function () {
      const empty = (value) => registry.connect(alice).commitRegistration(ZeroHash, { value });
      await expect(empty(STAKE)).to.be.revertedWith("Invalid commit hash");
      const registration = newRegistration(alice.address);
      await commit(alice, registration, STAKE);
      for (const value of [0n, 1n, STAKE]) await expect(empty(value)).to.be.revertedWith("Invalid commit hash");
      expect(await registry.commitmentDeposits(alice.address)).to.equal(STAKE);
      expect((await registry.registrationCommitments(alice.address)).commitHash).to.equal(registration.commitment);
    });
  });

  describe("settings that change after a commitment", function () {
    it("a commitment needs the deposit of its own time, and the next commitment the current one", async function () {
      const registration = newRegistration(alice.address);
      await commit(alice, registration, STAKE);
      await registry.connect(admin).setRegistrationStake(STAKE * 3n);
      await expect(commit(alice, registration, 0n)).to.be.revertedWith("Insufficient stake"); // a new commitment
      await advance(61);
      await reveal(alice, registration); // the first one still stands
      expect(await registry.agentStakes(await registry.didToAgentId(registration.did))).to.equal(STAKE);
    });

    it("the activation delay is the one at the registration, and does not change after it", async function () {
      const agent = await registered(alice, STAKE, () => registry.connect(admin).setActivationDelay(7 * DAY));
      const { registeredAt } = await registry.getAgent(agent.id);
      expect(await registry.agentActivationTime(agent.id)).to.equal(registeredAt + BigInt(7 * DAY));

      await registry.connect(admin).setActivationDelay(0);
      await advance(6 * DAY);
      await expect(registry.connect(alice).activateAgent(agent.id)).to.be.revertedWith("Activation delay not passed");
      await advance(DAY);
      await registry.connect(alice).activateAgent(agent.id);
      expect(await registry.isAgentActive(agent.did)).to.equal(true);
    });
  });

  // Both calls follow the same rules.
  for (const [name, call] of deactivations) {
    describe(`${name}`, function () {
      let agent;
      const isActive = () => registry.isAgentActive(agent.did);

      beforeEach(async function () {
        agent = await registered(alice);
        await registry.connect(alice).setApprovalForAgent(agent.id, operator.address, true);
        await advance(DELAY);
        await registry.connect(bob).activateAgent(agent.id);
      });
      /** The agent is inactive and has its stake, only the owner or an operator can activate it, and they can. */
      async function expectRecoverable() {
        expect(await isActive()).to.equal(false);
        expect(await registry.agentClosed(agent.id)).to.equal(false);
        expect(await registry.agentStakes(agent.id)).to.equal(STAKE);
        await expect(registry.connect(bob).activateAgent(agent.id)).to.be.revertedWith("Not agent owner");
        for (const user of [alice, operator]) {
          const snapshot = await ethers.provider.send("evm_snapshot");
          await registry.connect(user).activateAgent(agent.id);
          expect(await isActive()).to.equal(true);
          await ethers.provider.send("evm_revert", [snapshot]);
        }
      }

      for (const age of [0, 40]) {
        it(`can be repeated by the owner and an operator, moves no ether and can be undone, ${age} days after the start`, async function () {
          await advance(age * DAY);
          for (const user of [alice, alice, operator, operator, alice, operator]) {
            expect(await gain(user, () => call(user, agent))).to.equal(0n);
            expect(await held()).to.equal(STAKE);
          }
          await expectRecoverable();
        });
      }

      it("leaves the agent recoverable when an operator calls first and the owner after it", async function () {
        await advance(31 * DAY);
        await call(operator, agent);
        await call(alice, agent);
        await expectRecoverable();
      });

      it("leaves the agent recoverable when one block has the call twice", async function () {
        await advance(31 * DAY);
        const send = (user) => (overrides) =>
          name === "deactivateAgent"
            ? registry.connect(user).deactivateAgent(agent.did, overrides)
            : registry.connect(user).deactivateAgentByHash(agent.id, overrides);
        const snapshot = await ethers.provider.send("evm_snapshot");
        await inOneBlock(send(alice), send(alice));
        await expectRecoverable();
        await ethers.provider.send("evm_revert", [snapshot]);
        await inOneBlock(send(operator), send(alice));
        await expectRecoverable();
      });

      it("leaves the agent recoverable when it is called on day 5 and on day 40", async function () {
        await advance(5 * DAY);
        await call(alice, agent);
        await advance(35 * DAY);
        await call(alice, agent);
        await expectRecoverable();
      });

      it("accepts the owner and an approved operator only", async function () {
        await expect(call(bob, agent)).to.be.revertedWith(name === "deactivateAgent" ? "Not authorized" : "Not agent owner");
        await expect(call(admin, agent)).to.be.revertedWith(name === "deactivateAgent" ? "Not authorized" : "Not agent owner");
        await expect(call(alice, { did: newDID(), id: ZeroHash }))
          .to.be.revertedWith(name === "deactivateAgent" ? "Agent not found" : "Not agent owner");
        await registry.connect(alice).setApprovalForAgent(agent.id, operator.address, false);
        await expect(call(operator, agent)).to.be.revertedWith(name === "deactivateAgent" ? "Not authorized" : "Not agent owner");
        expect(await isActive()).to.equal(true);
      });

      it("works while the registry is paused, also repeatedly", async function () {
        await registry.connect(admin).pause();
        for (const user of [operator, alice, alice]) await call(user, agent);
        expect(await isActive()).to.equal(false);
        await registry.connect(admin).unpause();
        await expectRecoverable();
      });

      it("emits its events every time", async function () {
        for (const user of [alice, alice, operator]) {
          const sent = call(user, agent);
          await expect(sent).to.emit(registry, "AgentDeactivatedByHash").withArgs(agent.id, () => true);
          if (name === "deactivateAgent") await expect(sent).to.emit(registry, "AgentDeactivated").withArgs(agent.did, user.address);
        }
      });

      it("counts before the first activation as well", async function () {
        const other = await registered(alice);
        await advance(30 * DAY);
        await call(alice, other);
        await expect(registry.connect(bob).activateAgent(other.id)).to.be.revertedWith("Not agent owner");
        await registry.connect(alice).activateAgent(other.id);
        expect(await registry.isAgentActive(other.did)).to.equal(true);
      });

      it("changes nothing about a closed agent", async function () {
        await advance(30 * DAY);
        await call(alice, agent);
        await close(alice, agent);
        for (const user of [alice, operator]) expect(await gain(user, () => call(user, agent))).to.equal(0n);
        await expect(registry.connect(alice).activateAgent(agent.id)).to.be.revertedWith("Agent already closed");
      });
    });
  }

  describe("closeAgent", function () {
    let agent, keys;
    const at = (timestamp) => ethers.provider.send("evm_setNextBlockTimestamp", [Number(timestamp)]);

    /** An agent of alice that was active and is deactivated, 30 days after its registration. */
    beforeEach(async function () {
      keys = [newSecp256k1Key(), newEd25519Key(), newX25519Key()];
      agent = await registered(alice, STAKE, undefined, newRegistration(alice.address, { keys }));
      await registry.connect(alice).setApprovalForAgent(agent.id, operator.address, true);
      await advance(30 * DAY);
      await registry.connect(bob).activateAgent(agent.id);
      await deactivate(alice, agent);
    });

    it("returns the stake to the owner and ends the agent for good", async function () {
      expect(await registry.agentClosed(agent.id)).to.equal(false);
      expect(await gain(alice, () => close(alice, agent))).to.equal(STAKE);
      expect(await registry.agentClosed(agent.id)).to.equal(true);
      expect(await registry.agentStakes(agent.id)).to.equal(0n);
      expect(await held()).to.equal(0n);

      await advance(365 * DAY);
      for (const user of [alice, operator, bob, admin]) {
        await expect(registry.connect(user).activateAgent(agent.id)).to.be.revertedWith("Agent already closed");
      }
      expect(await registry.isAgentActive(agent.did)).to.equal(false);
      expect((await registry.getAgent(agent.id)).active).to.equal(false);
    });

    it("emits AgentClosed with the stake", async function () {
      const time = (await ethers.provider.getBlock("latest")).timestamp + 100;
      await at(time);
      await expect(close(alice, agent)).to.emit(registry, "AgentClosed").withArgs(agent.id, STAKE, time);
    });

    it("accepts the owner only, not an operator, the registry owner or another account", async function () {
      for (const user of [operator, admin, bob]) await expect(close(user, agent)).to.be.revertedWith("Not agent owner");
      await expect(close(alice, { id: ZeroHash })).to.be.revertedWith("Not agent owner");
      expect(await registry.agentClosed(agent.id)).to.equal(false);
      expect(await registry.agentStakes(agent.id)).to.equal(STAKE);
    });

    it("requires that the agent is inactive", async function () {
      await registry.connect(alice).activateAgent(agent.id);
      await expect(close(alice, agent)).to.be.revertedWith("Agent is active");
      expect(await registry.isAgentActive(agent.did)).to.equal(true);
      await deactivate(operator, agent); // it does not matter who deactivated the agent
      expect(await gain(alice, () => close(alice, agent))).to.equal(STAKE);
    });

    it("closes an agent once", async function () {
      await registered(bob); // ether of somebody else in the registry
      await close(alice, agent);
      await expect(close(alice, agent)).to.be.revertedWith("Agent already closed");
      expect(await held()).to.equal(STAKE);
    });

    it("starts 30 days after the registration, and the agent can be activated until it is closed", async function () {
      const other = await registered(alice);
      const { registeredAt } = await registry.getAgent(other.id);
      await deactivate(alice, other);
      for (const time of [registeredAt + BigInt(DELAY), registeredAt + BigInt(30 * DAY) - 1n]) {
        await at(time);
        await expect(close(alice, other)).to.be.revertedWith("Stake still locked");
      }
      const snapshot = await ethers.provider.send("evm_snapshot");
      await registry.connect(alice).activateAgent(other.id);
      await ethers.provider.send("evm_revert", [snapshot]);
      await at(registeredAt + BigInt(30 * DAY));
      expect(await gain(alice, () => close(alice, other))).to.equal(STAKE);
    });

    it("counts the 30 days from the registration, also after later changes of the agent", async function () {
      await registry.connect(alice).updateAgent(agent.id, "https://example.org", "{}");
      const { registeredAt, updatedAt } = await registry.getAgent(agent.id);
      expect(updatedAt).to.be.greaterThan(registeredAt);
      expect(await gain(alice, () => close(alice, agent))).to.equal(STAKE);
    });

    it("closes an agent that was never activated, also without a deactivation", async function () {
      const other = await registered(alice);
      await advance(30 * DAY);
      expect(await gain(alice, () => close(alice, other))).to.equal(STAKE);
      for (const user of [alice, bob]) {
        await expect(registry.connect(user).activateAgent(other.id)).to.be.revertedWith("Agent already closed");
      }
    });

    it("needs a deactivation when the first activation comes before it", async function () {
      const other = await registered(alice);
      await advance(30 * DAY);
      await registry.connect(bob).activateAgent(other.id);
      await expect(close(alice, other)).to.be.revertedWith("Agent is active");
      await deactivate(alice, other);
      await expect(registry.connect(bob).activateAgent(other.id)).to.be.revertedWith("Not agent owner");
      await close(alice, other);
    });

    it("leaves the other agents of the same owner alone", async function () {
      const other = await registered(alice);
      await close(alice, agent);
      await advance(DELAY);
      await registry.connect(bob).activateAgent(other.id);
      expect(await registry.agentClosed(other.id)).to.equal(false);
      expect(await registry.agentStakes(other.id)).to.equal(STAKE);
    });

    it("closes an agent that was registered without a stake", async function () {
      await registry.connect(admin).setRegistrationStake(0n);
      const free = await registered(bob, 0n);
      await advance(30 * DAY);
      let closing;
      expect(await gain(bob, () => (closing = close(bob, free)))).to.equal(0n);
      await expect(closing).to.emit(registry, "AgentClosed").withArgs(free.id, 0n, () => true);
      expect(await registry.agentClosed(free.id)).to.equal(true);
      await expect(registry.connect(bob).activateAgent(free.id)).to.be.revertedWith("Agent already closed");
      await expect(close(bob, free)).to.be.revertedWith("Agent already closed");
      expect(await held()).to.equal(STAKE);
    });

    it("returns exactly what the registration of that agent paid, whatever the required stake was before and after", async function () {
      const paid = [[STAKE * 3n, STAKE * 3n], [1n, 5n], [STAKE, STAKE + 7n]];
      const agents = [];
      for (const [required, value] of paid) {
        await registry.connect(admin).setRegistrationStake(required);
        const other = await registered(alice, value, () => registry.connect(admin).setRegistrationStake(required * 2n));
        agents.push([other, value]);
      }
      await advance(30 * DAY);
      for (const required of [0n, STAKE * 9n]) {
        await registry.connect(admin).setRegistrationStake(required);
        const [other, value] = agents.pop();
        expect(await gain(alice, () => close(alice, other))).to.equal(value);
      }
      expect(await gain(alice, () => close(alice, agent))).to.equal(STAKE);
      expect(await gain(alice, () => close(alice, agents[0][0]))).to.equal(agents[0][1]);
      expect(await held()).to.equal(0n);
    });

    it("leaves the DID and the signing keys used, so that nobody can register or list them again", async function () {
      const other = await registered(bob);
      await close(alice, agent);
      const [secp256k1, ed25519, x25519] = keys;

      for (const user of [alice, bob]) {
        await expect(registered(user, STAKE, undefined, newRegistration(user.address, { did: agent.did }))).to.be.revertedWith("DID already registered");
        for (const key of [secp256k1, ed25519]) {
          await expect(registered(user, STAKE, undefined, newRegistration(user.address, { keys: [key] }))).to.be.revertedWith("Public key already used");
        }
      }
      for (const key of [secp256k1, ed25519]) {
        await expect(registry.connect(bob).addKey(other.id, key.publicKey, key.type, key.prove(other.did))).to.be.revertedWith("Key already used");
      }
      // An X25519 key belongs to one agent only and stays free for others.
      await registry.connect(bob).addKey(other.id, x25519.publicKey, x25519.type, x25519.proof);

      expect(await registry.didToAgentId(agent.did)).to.equal(agent.id);
      const record = await registry.getAgentByDID(agent.did);
      expect([record.owner, record.active, record.keyHashes.length]).to.deep.equal([alice.address, false, 3]);
    });

    it("works while the registry is paused", async function () {
      await registry.connect(admin).pause();
      expect(await gain(alice, () => close(alice, agent))).to.equal(STAKE);
      expect(await registry.agentClosed(agent.id)).to.equal(true);
    });
  });

  describe("an owner that is a contract", function () {
    let account, registration, agent;
    const call = (name, args, value = 0n) =>
      account.execute(registry.interface.encodeFunctionData(name, args), { value });

    beforeEach(async function () {
      account = await ethers.deployContract("RegistryAccount", [registryAddress]);
      await registered(bob); // ether of somebody else in the registry
      registration = newRegistration(await account.getAddress());
      await call("commitRegistration", [registration.commitment], STAKE);
    });
    async function activeAgent() {
      await advance(61);
      await call("registerAgentWithParams", [registration.params]);
      agent = { did: registration.did, id: await registry.didToAgentId(registration.did) };
      await advance(30 * DAY);
      await registry.connect(bob).activateAgent(agent.id);
    }

    it("can deactivate while it refuses ether, and close the agent when it accepts it", async function () {
      await activeAgent();
      await account.setRefuses(true);
      for (let i = 0; i < 2; i++) await call("deactivateAgentByHash", [agent.id]);
      expect(await registry.isAgentActive(agent.did)).to.equal(false);
      await expect(call("closeAgent", [agent.id])).to.be.revertedWith("Stake return failed");
      expect(await registry.agentStakes(agent.id)).to.equal(STAKE);
      expect(await registry.agentClosed(agent.id)).to.equal(false);

      await account.setRefuses(false);
      expect(await gain(account, () => call("closeAgent", [agent.id]))).to.equal(STAKE);
    });

    it("can close an agent without a stake while it refuses ether", async function () {
      await call("withdrawDeposit", []);
      await registry.connect(admin).setRegistrationStake(0n);
      registration = newRegistration(await account.getAddress());
      await call("commitRegistration", [registration.commitment]);
      await activeAgent();
      await account.setRefuses(true);
      await call("deactivateAgentByHash", [agent.id]);
      await call("closeAgent", [agent.id]);
      expect(await registry.agentClosed(agent.id)).to.equal(true);
    });

    it("can set an X25519 key, for which it has nothing to sign", async function () {
      await activeAgent();
      const kem = newX25519Key();
      await call("updateKEMKey", [agent.id, kem.publicKey, kem.proof]);
      expect(await registry.getKEMKey(agent.id)).to.equal(kem.publicKey);
    });

    it("has an agent that an operator can deactivate, whether it accepts ether or not", async function () {
      await activeAgent();
      await call("setApprovalForAgent", [agent.id, operator.address, true]);
      await account.setRefuses(true);
      for (let i = 0; i < 2; i++) await deactivate(operator, agent);
      expect(await registry.isAgentActive(agent.did)).to.equal(false);
    });

    it("can end a commitment without a deposit while it refuses ether", async function () {
      await call("withdrawDeposit", []);
      await registry.connect(admin).setRegistrationStake(0n);
      await call("commitRegistration", [registration.commitment]);
      await account.setRefuses(true);
      await call("withdrawDeposit", []);
      expect((await registry.registrationCommitments(await account.getAddress())).timestamp).to.equal(0n);
    });

    it("keeps the deposit of its commitment in the registry while it refuses ether", async function () {
      await account.setRefuses(true);
      await expect(call("withdrawDeposit", [])).to.be.revertedWith("Stake return failed");
      expect(await registry.commitmentDeposits(await account.getAddress())).to.equal(STAKE);
      expect((await registry.registrationCommitments(await account.getAddress())).commitHash).to.equal(registration.commitment);
      await account.setRefuses(false);
      expect(await gain(account, () => call("withdrawDeposit", []))).to.equal(STAKE);
    });

    it("is paid once, and the registry accepts no call from it during the payment", async function () {
      const data = (name, args) => registry.interface.encodeFunctionData(name, args);
      const withdrawal = data("withdrawDeposit", []);
      const snapshot = await ethers.provider.send("evm_snapshot");
      await account.setCallbacks([withdrawal, data("commitRegistration", [registration.commitment])]);
      expect(await gain(account, () => account.execute(withdrawal))).to.equal(STAKE);
      expect([await account.attempts(), await account.accepted(), await held()]).to.deep.equal([2n, 0n, STAKE]);
      await ethers.provider.send("evm_revert", [snapshot]);

      // A second agent and a new deposit, so that every callback but the first would succeed as a call of its own.
      await activeAgent();
      const other = newRegistration(await account.getAddress());
      await call("commitRegistration", [other.commitment], STAKE);
      await advance(61);
      await call("registerAgentWithParams", [other.params]);
      await call("commitRegistration", [newRegistration(await account.getAddress()).commitment], STAKE);
      await advance(DELAY);
      await call("deactivateAgentByHash", [agent.id]);
      const closing = data("closeAgent", [agent.id]);
      await account.setCallbacks([
        closing, data("deactivateAgentByHash", [agent.id]), data("deactivateAgent", [agent.did]), withdrawal,
        data("activateAgent", [await registry.didToAgentId(other.did)]),
      ]);
      expect(await gain(account, () => account.execute(closing))).to.equal(STAKE);
      expect([await account.attempts(), await account.accepted(), await held()]).to.deep.equal([5n, 0n, 3n * STAKE]);
      expect(await registry.isAgentActive(agent.did)).to.equal(false);
    });
  });

  describe("while the registry is paused", function () {
    it("stops the first and every later activation", async function () {
      const [fresh, used] = [await registered(alice), await registered(alice)];
      await advance(DELAY);
      await deactivate(alice, used);
      await registry.connect(admin).pause();
      for (const [user, agent] of [[bob, fresh], [alice, fresh], [alice, used]]) {
        await expect(registry.connect(user).activateAgent(agent.id)).to.be.revertedWithCustomError(registry, "EnforcedPause");
      }
      await registry.connect(admin).unpause();
      await registry.connect(bob).activateAgent(fresh.id);
      await registry.connect(alice).activateAgent(used.id);
    });

    it("stops commitments and registrations, and takes no ether", async function () {
      const registration = newRegistration(alice.address);
      await commit(alice, registration, STAKE);
      await advance(61);
      await registry.connect(admin).pause();
      await expect(commit(bob, newRegistration(bob.address), STAKE)).to.be.revertedWithCustomError(registry, "EnforcedPause");
      await expect(reveal(alice, registration)).to.be.revertedWithCustomError(registry, "EnforcedPause");
      expect(await held()).to.equal(STAKE);
    });

    it("stops updates of an agent, and lets the owner approve and remove an operator", async function () {
      const agent = await registered(alice);
      await registry.connect(admin).pause();
      const updates = [
        () => registry.connect(alice).updateAgent(agent.id, "https://example.org", "{}"),
        () => registry.connect(alice).updateAgentEndpoint(agent.did, "https://example.org"),
      ];
      for (const update of updates) await expect(update()).to.be.revertedWithCustomError(registry, "EnforcedPause");
      for (const approved of [true, false]) {
        await registry.connect(alice).setApprovalForAgent(agent.id, operator.address, approved);
        expect(await registry.isApprovedOperator(agent.id, operator.address)).to.equal(approved);
      }
    });

    it("lets the owner and an operator deactivate, and the owner close", async function () {
      const [first, second] = [await registered(alice), await registered(alice)];
      await registry.connect(alice).setApprovalForAgent(second.id, operator.address, true);
      await advance(30 * DAY);
      for (const agent of [first, second]) await registry.connect(bob).activateAgent(agent.id);
      await registry.connect(admin).pause();
      await deactivate(alice, first);
      await deactivations[1][1](operator, second);
      for (const agent of [first, second]) {
        expect(await registry.isAgentActive(agent.did)).to.equal(false);
        expect(await gain(alice, () => close(alice, agent))).to.equal(STAKE);
      }
    });
  });

  describe("invariant", function () {
    /** Mulberry32: a small generator, so that a failure can be repeated from the seed in the test name. */
    function generator(seed) {
      return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    for (const seed of [1, 2, 3, 4]) {
      it(`every wei belongs to who paid it, after any sequence of calls (seed ${seed})`, async function () {
        this.timeout(60000);
        const random = generator(seed);
        const pick = (list) => list[Math.floor(random() * list.length)];
        const owners = [alice, bob, operator];
        const paid = new Map(owners.map((user) => [user.address, 0n])); // paid in and not returned yet
        const deposits = new Map(paid); // paid in with commitments and not used for an agent yet
        const pending = new Map();
        const agents = [];
        const done = {};

        /** Sends a transaction, which may revert, and books what every account paid or received. */
        async function run(name, user, send, value = 0n) {
          const balances = () => Promise.all([admin, ...owners].map((u) => ethers.provider.getBalance(u.address)));
          const before = await balances();
          let receipt;
          try {
            receipt = await (await send()).wait();
          } catch (error) {
            if (!/revert/.test(error.message)) throw error;
            return false;
          }
          done[name] = (done[name] ?? 0) + 1;
          const after = await balances();
          [admin, ...owners].forEach((u, i) => {
            const fee = u === user ? receipt.gasUsed * receipt.gasPrice : 0n;
            const change = after[i] - before[i] + fee;
            if (u !== user) expect(change, `${name}: ${u.address} did not call`).to.equal(0n);
            if (value > 0n) expect(change, name).to.equal(u === user ? -value : 0n);
            if (change !== 0n) paid.set(u.address, paid.get(u.address) - change);
          });
          return true;
        }

        async function check(step) {
          let total = 0n;
          for (const { address } of owners) {
            const stakes = await Promise.all(agents.filter((a) => a.owner.address === address).map((a) => registry.agentStakes(a.id)));
            const owed = stakes.reduce((sum, stake) => sum + stake, deposits.get(address));
            expect(owed, `${step}: the deposit and the stakes of ${address} are what it paid`).to.equal(paid.get(address));
            total += owed;
          }
          expect(await held(), `${step}: the registry holds what it owes`).to.equal(total);
        }

        const actions = {
          async commit() {
            const user = pick(owners);
            const registration = newRegistration(user.address);
            const required = await registry.registrationStake();
            const value = pick([0n, required, required, required + 1n, required * 3n, required / 2n]);
            if (await run("commit", user, () => commit(user, registration, value), value)) {
              pending.set(user.address, { user, registration });
              deposits.set(user.address, deposits.get(user.address) + value);
            }
          },
          async register() {
            if (pending.size === 0) return;
            const { user, registration } = pick([...pending.values()]);
            await advance(pick([1, 61, 61, 61]));
            if (await run("register", user, () => reveal(user, registration))) {
              const id = await registry.didToAgentId(registration.did);
              const agent = { id, did: registration.did, owner: user, stake: deposits.get(user.address) };
              deposits.set(user.address, 0n);
              const approved = pick(owners.filter((u) => u !== user));
              await run("approve", user, () => registry.connect(user).setApprovalForAgent(id, approved.address, true));
              agents.push(agent);
              pending.delete(user.address);
            }
          },
          async withdraw() {
            const user = pick(owners);
            if (await run("withdraw", user, () => withdraw(user))) {
              pending.delete(user.address);
              deposits.set(user.address, 0n);
            }
          },
          async activate() {
            if (agents.length === 0) return;
            const [user, agent] = [pick(owners), pick(agents)];
            if (await run("activate", user, () => registry.connect(user).activateAgent(agent.id))) {
              expect(await registry.agentStakes(agent.id), "stake of an active agent").to.equal(agent.stake);
              expect(agent.closed, "a closed agent stays inactive").to.equal(undefined);
            }
          },
          async deactivate() {
            if (agents.length === 0) return;
            const [agent, [, call]] = [pick(agents), pick(deactivations)];
            const user = pick([agent.owner, pick(owners)]);
            const before = await held();
            await run("deactivate", user, () => call(user, agent));
            expect(await held(), "a deactivation moves no ether").to.equal(before);
          },
          async close() {
            if (agents.length === 0) return;
            const open = agents.filter((a) => !a.closed);
            const agent = pick(open.length > 0 && random() < 0.8 ? open : agents);
            const user = pick([agent.owner, agent.owner, pick(owners)]);
            const { active } = await registry.getAgent(agent.id);
            const before = await held();
            if (await run("close", user, () => close(user, agent))) {
              expect([user, active, agent.closed]).to.deep.equal([agent.owner, false, undefined]);
              expect(before - (await held()), "what closing returns").to.equal(agent.stake);
              agent.closed = true;
            }
          },
          async setStake() {
            await run("setStake", admin, () => registry.connect(admin).setRegistrationStake(pick([0n, 1n, STAKE, STAKE, STAKE * 2n, STAKE * 3n])));
          },
          async pause() {
            const paused = await registry.paused();
            await run("pause", admin, () => (paused ? registry.connect(admin).unpause() : registry.connect(admin).pause()));
          },
          wait: () => advance(pick([600, DELAY + 1, DAY, 20 * DAY, 20 * DAY])),
        };
        const plan = [
          "commit", "commit", "commit", "register", "register", "register", "withdraw", "withdraw", "activate", "activate",
          "deactivate", "deactivate", "deactivate", "close", "close", "close", "setStake", "pause", "wait", "wait",
        ];
        for (let step = 0; step < 250; step++) {
          const name = (await registry.paused()) && random() < 0.4 ? "pause" : pick(plan);
          await actions[name]();
          await check(`step ${step}, ${name}`);
        }
        for (const name of ["commit", "register", "withdraw", "activate", "deactivate", "close", "setStake", "pause"]) {
          expect(done[name], `${name} never succeeded`).to.be.greaterThan(0);
        }

        // Everybody takes back what is left, also from a paused registry.
        if (!(await registry.paused())) await registry.connect(admin).pause();
        await advance(30 * DAY);
        for (const user of owners) await run("withdraw", user, () => withdraw(user));
        for (const agent of agents) {
          await run("deactivate", agent.owner, () => deactivate(agent.owner, agent));
          await run("close", agent.owner, () => close(agent.owner, agent));
          expect(await registry.agentClosed(agent.id)).to.equal(true);
        }
        expect([...paid.values()]).to.deep.equal(owners.map(() => 0n));
        expect(await held()).to.equal(0n);
      });
    }
  });
});
