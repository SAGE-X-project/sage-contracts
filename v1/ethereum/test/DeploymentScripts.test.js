import { expect } from "chai";
import hre, { network } from "hardhat";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  CONTRACTS, checkVerifier, compilerSettings, deployAgentCard, knownSignature, loadRecord, offerOwnership,
  parseNewOwner, readOwners, requireCommittedSources, saveRecord, sourceCommit, verificationPlan, verifyContracts,
} from "../scripts/lib/agentcard.js";
import {
  NETWORKS, explorerUrl, identifyNetwork, networkEntry, prepareVerifyEnvironment, requireDeployEnvironment,
} from "../scripts/lib/networks.js";
import { describeError, hideSecrets } from "../scripts/lib/secrets.js";

const connection = await network.create();
const { ethers } = connection;

/** The error of a call, for functions that throw and for those that reject. */
const errorOf = async (action) => {
  try {
    await action();
  } catch (error) {
    return error.message;
  }
  return "no error";
};

describe("Deployment scripts", function () {
  describe("Networks", function () {
    it("should list every network of the configuration with its chain ID", function () {
      for (const [name, config] of Object.entries(hre.config.networks)) {
        if (name === "node") continue; // the network of `hardhat node`, no script connects to it
        expect(networkEntry(name).chainId, name).to.equal(config.chainId);
      }
      expect(Object.keys(NETWORKS).filter((name) => !(name in hre.config.networks))).to.deep.equal([]);
    });

    it("should name the network of the connection", async function () {
      const entry = await identifyNetwork(connection);
      expect(entry).to.include({ name: "default", id: "hardhat", local: true, inProcess: true });
    });

    it("should refuse a node with another chain ID and a network without an entry", async function () {
      const node = { networkName: "sepolia", provider: { request: async () => "0x1" } };
      expect(await errorOf(() => identifyNetwork(node))).to.match(/"sepolia" has chain ID 11155111, .* answers 1$/);
      expect(await errorOf(() => networkEntry("arbitrumOne"))).to.contain("is not listed");
      expect(await errorOf(() => networkEntry("toString"))).to.contain("is not listed");
    });

    it("should need the RPC URL and the key in the environment on a public network only", async function () {
      const required = (name, env) => errorOf(() => requireDeployEnvironment(networkEntry(name), env));
      expect(await required("localhost", {})).to.equal("no error");
      expect(await required("sepolia", {})).to.contain("ETHEREUM_SEPOLIA_RPC_URL and PRIVATE_KEY");
      expect(await required("mainnet", { ETHEREUM_MAINNET_RPC_URL: "u", PRIVATE_KEY: "k" })).to.contain("Set MAINNET_PRIVATE_KEY in");
      expect(await required("kaia", { KAIA_RPC_URL: "u", PRIVATE_KEY: "k" })).to.equal("no error");
      expect(await required("sepolia", { PRIVATE_KEY: "k" })).to.contain("Set ETHEREUM_SEPOLIA_RPC_URL in");
    });

    it("should give an explorer only the key that is meant for it", async function () {
      const kairos = { KAIROS_RPC_URL: "u", ETHERSCAN_API_KEY: "etherscan" };
      prepareVerifyEnvironment(networkEntry("kairos"), kairos);
      expect(kairos.ETHERSCAN_API_KEY).to.equal("unnecessary");
      const kaia = { KAIA_RPC_URL: "u", KAIA_API_KEY: "kaia" };
      prepareVerifyEnvironment(networkEntry("kaia"), kaia);
      expect(kaia.ETHERSCAN_API_KEY).to.equal("kaia");
      const base = { BASE_MAINNET_RPC_URL: "u", ETHERSCAN_API_KEY: "etherscan" };
      prepareVerifyEnvironment(networkEntry("base"), base);
      expect(base.ETHERSCAN_API_KEY).to.equal("etherscan");
      expect(await errorOf(() => prepareVerifyEnvironment(networkEntry("base"), {})))
        .to.contain("BASE_MAINNET_RPC_URL and ETHERSCAN_API_KEY");
    });
  });

  describe("Output", function () {
    const env = {
      SOME_RPC_URL: "https://node.example.com/v2/0123456789abcdef?token=fedcba9876543210",
      PRIVATE_KEY: `0x${"ab".repeat(32)}`,
      KAIROS_API_KEY: "unnecessary",
      HOME: "/home/somebody",
    };

    it("should hide keys and RPC URLs, also in parts and in other case", function () {
      const text = `${env.SOME_RPC_URL} node.example.com /v2/0123456789abcdef fedcba9876543210 ${"AB".repeat(32)}`;
      expect(hideSecrets(text, env)).to.equal("[hidden] [hidden] [hidden] [hidden] [hidden]");
      expect(hideSecrets("unnecessary /home/somebody", env)).to.equal("unnecessary /home/somebody");
    });

    it("should describe an error with its causes and without secrets", function () {
      const error = new Error("request failed", { cause: new Error(`POST ${env.SOME_RPC_URL}: 401`) });
      expect(describeError(error, env)).to.equal("request failed\n   caused by: POST [hidden]: 401");
    });
  });

  describe("Check of the Ed25519 verifier", function () {
    const verifier = (answer) => ({ verify: async (...args) => answer(args) });
    const { message } = knownSignature(ethers);

    it("should pass the verifier of the sources", async function () {
      const contract = await (await ethers.getContractFactory("Ed25519Verifier")).deploy();
      expect(await errorOf(() => checkVerifier(ethers, contract))).to.equal("no error");
    });

    it("should refuse a verifier that always gives the same answer", async function () {
      expect(await errorOf(() => checkVerifier(ethers, verifier(() => false)))).to.contain("refuses a valid signature");
      expect(await errorOf(() => checkVerifier(ethers, verifier(() => true)))).to.contain("accepts an invalid signature");
      expect(await errorOf(() => checkVerifier(ethers, verifier((args) => args[3] === message)))).to.equal("no error");
    });

    it("should not deploy the registry after a failed check", async function () {
      const deployed = [];
      const other = {
        ...ethers,
        provider: ethers.provider,
        getContractFactory: async (name) => {
          deployed.push(name);
          // A contract without the function of the verifier takes its place
          return ethers.getContractFactory(name === "Ed25519Verifier" ? "AgentCardVerifyHook" : name);
        },
      };
      expect(await errorOf(() => deployAgentCard(other))).to.not.equal("no error");
      expect(deployed).to.deep.equal(["AgentCardVerifyHook", "Ed25519Verifier"]);
    });
  });

  describe("Deployment", function () {
    let deployment, deployer, newOwner;

    before(async function () {
      [deployer, newOwner] = await ethers.getSigners();
      deployment = await deployAgentCard(ethers);
    });

    it("should connect the registry with hook and verifier and record what was deployed", async function () {
      const { contracts, entries } = deployment;
      const args = [entries.AgentCardVerifyHook.address, entries.Ed25519Verifier.address];
      expect([await contracts.registry.verifyHook(), await contracts.registry.ed25519Verifier()]).to.deep.equal(args);
      expect(entries.AgentCardRegistry.constructorArgs).to.deep.equal(args);
      for (const entry of Object.values(entries)) {
        const receipt = await ethers.provider.getTransactionReceipt(entry.transactionHash);
        expect(receipt.contractAddress).to.equal(entry.address);
        expect(entry).to.include({ deployer: deployer.address, blockNumber: receipt.blockNumber, verified: false });
      }
    });

    it("should offer both contracts to the new owner, who has to accept", async function () {
      const { contracts } = deployment;
      const zero = ethers.ZeroAddress;
      const both = (owner, pendingOwner) => ({
        AgentCardRegistry: { owner, pendingOwner }, AgentCardVerifyHook: { owner, pendingOwner },
      });
      expect(await readOwners(contracts)).to.deep.equal(both(deployer.address, zero));
      await offerOwnership(contracts, newOwner.address);
      expect(await readOwners(contracts)).to.deep.equal(both(deployer.address, newOwner.address));
      await contracts.registry.connect(newOwner).acceptOwnership();
      await contracts.hook.connect(newOwner).acceptOwnership();
      expect(await readOwners(contracts)).to.deep.equal(both(newOwner.address, zero));
    });

    it("should take only a usable address as the new owner", async function () {
      const parse = (value) => parseNewOwner(ethers, value, deployer.address);
      expect(parse(undefined)).to.equal(undefined);
      expect(parse("")).to.equal(undefined);
      expect(parse(deployer.address)).to.equal(undefined);
      expect(parse(newOwner.address.toLowerCase())).to.equal(newOwner.address);
      expect(await errorOf(() => parse("0x1234"))).to.contain("is not an address");
      expect(await errorOf(() => parse(ethers.ZeroAddress))).to.contain("zero address");
    });

    it("should need committed sources on a public network only", async function () {
      const check = (name, source) => errorOf(() => requireCommittedSources(networkEntry(name), source));
      expect(await check("localhost", { commit: null, modified: null })).to.equal("no error");
      expect(await check("sepolia", { commit: "c", modified: false })).to.equal("no error");
      expect(await check("sepolia", { commit: "c", modified: true })).to.contain("Commit the changes");
      expect(await check("sepolia", { commit: null, modified: null })).to.contain("not in a git checkout");
      expect(sourceCommit(os.tmpdir())).to.deep.equal({ commit: null, modified: null });
    });
  });

  describe("Records and verification", function () {
    const sepolia = networkEntry("sepolia");
    const [hook, verifier, registry] = [1, 2, 3].map((n) => ethers.toBeHex(n, 20));
    const record = {
      network: sepolia.id,
      chainId: "11155111",
      timestamp: 1700000000000,
      contracts: {
        AgentCardRegistry: { address: registry, constructorArgs: [hook, verifier], verified: false },
        AgentCardVerifyHook: { address: hook, constructorArgs: [], verified: false },
        Ed25519Verifier: { address: verifier, constructorArgs: [], verified: false },
      },
    };
    const changed = (contracts) => ({ ...record, contracts: { ...record.contracts, ...contracts } });
    let dir;

    beforeEach(function () {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "sage-deployments-"));
    });

    afterEach(function () {
      fs.rmSync(dir, { recursive: true });
    });

    it("should save a record under its time and as the latest one", async function () {
      expect(await errorOf(() => loadRecord(sepolia, dir))).to.contain("ethereum-sepolia-latest.json not found");
      expect(saveRecord(sepolia, record, dir))
        .to.deep.equal(["ethereum-sepolia-agentcard-1700000000000.json", "ethereum-sepolia-latest.json"]);
      expect(fs.readdirSync(dir)).to.have.length(2);
      expect(loadRecord(sepolia, dir)).to.deep.equal(record);
    });

    it("should verify the three contracts with their constructor arguments", async function () {
      expect(verificationPlan(sepolia, record)).to.deep.equal([
        { name: "AgentCardVerifyHook", contract: CONTRACTS.AgentCardVerifyHook, address: hook, constructorArgs: [] },
        { name: "Ed25519Verifier", contract: CONTRACTS.Ed25519Verifier, address: verifier, constructorArgs: [] },
        {
          name: "AgentCardRegistry", contract: CONTRACTS.AgentCardRegistry, address: registry,
          constructorArgs: [hook, verifier],
        },
      ]);
      for (const [name, contract] of Object.entries(CONTRACTS)) {
        expect((await hre.artifacts.readArtifact(contract)).contractName).to.equal(name);
      }
    });

    it("should refuse a record of another chain or of other sources", async function () {
      const plan = (value) => errorOf(() => verificationPlan(sepolia, value));
      expect(await plan({ ...record, chainId: "1" })).to.contain("chain ID 1,");
      expect(await plan(changed({ Ed25519Verifier: undefined }))).to.contain("older sources");
      const swapped = { address: registry, constructorArgs: [verifier, hook] };
      expect(await plan(changed({ AgentCardRegistry: swapped }))).to.contain("constructor arguments");
    });

    it("should record each result and go on after a failure", async function () {
      const seen = [];
      const failing = async ({ address, contract, constructorArgs }) => {
        seen.push([address, contract, constructorArgs]);
        if (address === verifier) throw new Error("no answer");
      };
      const first = await verifyContracts(record, verificationPlan(sepolia, record), failing);
      expect(seen).to.have.length(3);
      expect(first.contracts.AgentCardRegistry.verified).to.equal(true);
      expect(first.contracts.Ed25519Verifier).to.include({ verified: false, verificationError: "no answer" });
      const second = await verifyContracts(first, verificationPlan(sepolia, first), async () => true);
      expect(second.contracts.Ed25519Verifier).to.deep.equal({ address: verifier, constructorArgs: [], verified: true });
      expect(record.contracts.AgentCardRegistry.verified).to.equal(false);
    });

    it("should verify with the compiler settings of the deployment", function () {
      const { default: deployed, production } = hre.config.solidity.profiles;
      const settings = ({ compilers, overrides }) =>
        [...compilers, ...Object.values(overrides)].map(({ version, settings: { outputSelection: _, ...rest } }) => [version, rest]);
      expect(settings(production)).to.deep.equal(settings(deployed));
      expect(compilerSettings(hre.config)).to.include({ version: "0.8.20", evmVersion: "shanghai" });
    });

    it("should link a contract on the explorer of its network", function () {
      expect(explorerUrl(sepolia, registry)).to.equal(`https://sepolia.etherscan.io/address/${registry}`);
      expect(explorerUrl(networkEntry("localhost"), registry)).to.equal(undefined);
    });
  });
});
