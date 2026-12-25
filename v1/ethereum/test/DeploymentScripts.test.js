import { expect } from "chai";
import hre, { network } from "hardhat";
import { createHardhatRuntimeEnvironment } from "hardhat/hre";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import config from "../hardhat.config.js";
import {
  CONTRACTS, checkVerifier, deployAgentCard, knownSignature, verificationPlan, verifyContracts,
} from "../scripts/lib/agentcard.js";
import {
  PROJECT_ROOT, describeBuild, isCodeOfBuild, rebuild, requirePublishedSources, requireSameBuild, sourceCommit,
} from "../scripts/lib/build.js";
import { deployContract, parseNewOwner, sendTransaction, startDeployment } from "../scripts/lib/deployment.js";
import { deployErc8004 } from "../scripts/lib/erc8004.js";
import {
  NETWORKS, explorerUrl, identifyNetwork, networkEntry, prepareVerifyEnvironment, requireDeployEnvironment,
} from "../scripts/lib/networks.js";
import { createRecord, loadRecord, saveRecord } from "../scripts/lib/records.js";
import { describeError, hideSecrets } from "../scripts/lib/secrets.js";
import { TEST_KEY, startFailingNode } from "./helpers/failingNode.js";

const connection = await network.create();
const { ethers } = connection;

/** The error of a call, for functions that throw and for those that reject. */
const errorOf = async (action) => {
  try {
    await action();
  } catch (error) {
    return describeError(error);
  }
  return "no error";
};

const temporaryDirectory = () => fs.mkdtempSync(path.join(os.tmpdir(), "sage-deployments-"));
const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(...parts), "utf8"));

/** Runs a program of this Node.js and returns its exit code and output. */
const runNode = (args, env) =>
  new Promise((resolve) => {
    const options = { cwd: PROJECT_ROOT, env: { ...process.env, ...env } };
    execFile(process.execPath, args, options, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  });
const runScript = (name, env) =>
  runNode(["node_modules/hardhat/dist/src/cli.js", "run", "--no-compile", `scripts/${name}`], env);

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
      for (const name of ["kaia", "cypress"]) {
        expect(await required(name, { KAIA_RPC_URL: "u", PRIVATE_KEY: "k" })).to.contain("Set MAINNET_PRIVATE_KEY in");
        expect(await required(name, { KAIA_RPC_URL: "u", MAINNET_PRIVATE_KEY: "k" })).to.equal("no error");
      }
      expect(await required("sepolia", { PRIVATE_KEY: "k" })).to.contain("Set ETHEREUM_SEPOLIA_RPC_URL in");
    });

    it("should give a network of the configuration only the key that is meant for it", async function () {
      const print = `import("./hardhat.config.js").then(({ default: { networks } }) => console.error(JSON.stringify(
        Object.keys(networks).filter((name) => networks[name].accounts?.length > 0))))`;
      for (const key of ["PRIVATE_KEY", "MAINNET_PRIVATE_KEY"]) {
        const { stderr } = await runNode(["-e", print], { PRIVATE_KEY: "", MAINNET_PRIVATE_KEY: "", [key]: TEST_KEY });
        const expected = Object.keys(NETWORKS).filter((name) => NETWORKS[name].privateKey === key);
        expect(JSON.parse(stderr.trim().split("\n").at(-1)), key).to.have.members(expected);
      }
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
      const run = await startDeployment(hre, { networkName: "default", connect: async () => connection, log: () => {} });
      // A contract without the function of the verifier takes its place
      const other = (name) => (name === "Ed25519Verifier" ? "AgentCardVerifyHook" : name);
      const deployed = [];
      const artifacts = {
        getBuildInfoPath: (id) => hre.artifacts.getBuildInfoPath(id),
        readArtifact: (name) => deployed.push(name) && hre.artifacts.readArtifact(other(name)),
      };
      expect(await errorOf(() => deployAgentCard({ ...run, hre: { artifacts } }))).to.not.equal("no error");
      expect(deployed).to.deep.equal(["AgentCardVerifyHook", "Ed25519Verifier"]);
    });
  });

  describe("Deployment", function () {
    const published = { commit: "c", modified: false, published: true };
    const [zero, newOwner] = [ethers.ZeroAddress, "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"];
    const sepolia = networkEntry("sepolia");
    let node, dir, output, builds, deployer;

    /** What the deployment scripts do, against the node of these tests. */
    const start = (options = {}) => startDeployment(
      { artifacts: hre.artifacts, tasks: { getTask: (name) => ({ run: async (args) => builds.push([name, args]) }) } },
      {
        networkName: "sepolia", connect: node.connect, dir, source: published, log: (line) => output.push(line),
        env: { ETHEREUM_SEPOLIA_RPC_URL: "u", PRIVATE_KEY: "k", NEW_OWNER_ADDRESS: newOwner }, ...options,
      },
    );
    const deploy = async (options) => {
      const run = await start(options);
      try {
        return await deployAgentCard(run);
      } finally {
        await run.close();
      }
    };
    const codeAt = async (address) => {
      const direct = await node.connect();
      const code = await direct.ethers.provider.getCode(address);
      await direct.close();
      return code;
    };
    /** Counts the requests that match, and lets the one with this number fail. */
    const failAt = (number, matches, failure) => {
      let count = 0;
      node.intercept((method, params) => (matches(method, params) && ++count === number ? failure : undefined));
    };
    const sending = (method) => method === "eth_sendRawTransaction";
    const calling = (signature) => (method, [call]) => method === "eth_call" && call.data === ethers.id(signature).slice(0, 10);
    const incomplete = () => {
      const files = fs.readdirSync(dir).filter((file) => readJson(dir, file).complete === false);
      expect(files).to.have.length(1);
      return { file: files[0], record: readJson(dir, files[0]) };
    };

    before(async function () {
      node = await startFailingNode();
      deployer = new ethers.Wallet(TEST_KEY).address;
    });

    after(async function () {
      await node.close();
    });

    beforeEach(function () {
      [dir, output, builds] = [temporaryDirectory(), [], []];
      node.intercept(() => undefined);
    });

    afterEach(function () {
      fs.rmSync(dir, { recursive: true });
    });

    it("should connect the contracts, offer them to the new owner and record both", async function () {
      const record = await deploy();
      const { AgentCardRegistry: registry, AgentCardVerifyHook: hook, Ed25519Verifier: verifier } = record.contracts;
      expect(record).to.deep.include({ network: "ethereum-sepolia", kind: "agentcard", complete: true, source: published });
      expect(registry.constructorArgs).to.deep.equal([hook.address, verifier.address]);
      const direct = await node.connect();
      for (const [name, entry] of Object.entries(record.contracts)) {
        const receipt = await direct.ethers.provider.getTransactionReceipt(entry.transactionHash);
        expect(receipt.contractAddress).to.equal(entry.address);
        expect(entry).to.include({ deployer, blockNumber: receipt.blockNumber, verified: false });
        expect(entry.build).to.deep.equal(await describeBuild(hre, await hre.artifacts.readArtifact(name)));
      }
      for (const name of ["AgentCardRegistry", "AgentCardVerifyHook"]) {
        const contract = await direct.ethers.getContractAt(name, record.contracts[name].address);
        expect([await contract.owner(), await contract.pendingOwner()]).to.deep.equal([deployer, newOwner]);
        expect(record.owners[name]).to.deep.equal({ owner: deployer, pendingOwner: newOwner });
      }
      await direct.close();
      expect(builds).to.deep.equal([["build", { force: true, quiet: true }]]);
      expect(fs.readdirSync(dir)).to.have.length(2);
      expect(loadRecord(sepolia, { dir })).to.deep.equal(record);
      expect(verificationPlan(sepolia, record)).to.have.length(3);
    });

    it("should leave both contracts with the deployer when no new owner is given", async function () {
      const { owners } = await deploy({ env: { ETHEREUM_SEPOLIA_RPC_URL: "u", PRIVATE_KEY: "k" } });
      for (const entry of Object.values(owners)) expect(entry).to.deep.equal({ owner: deployer, pendingOwner: zero });
    });

    it("should record address and nonce before a transaction, and print address and hash before waiting", async function () {
      const seen = [];
      node.intercept((method) => {
        if (sending(method)) seen.push(Object.values(incomplete().record.contracts).at(-1));
        if (method === "eth_getTransactionReceipt" && seen.length === 1) seen.push([...output]);
      });
      const { contracts: { AgentCardVerifyHook: hook } } = await deploy();
      expect(seen[0]).to.include({ address: hook.address, nonce: hook.nonce }).and.not.to.have.property("transactionHash");
      expect(seen[1].join("\n")).to.contain(hook.address).and.to.contain(hook.transactionHash);
    });

    it("should keep every address when a request fails after the registry was deployed", async function () {
      failAt(1, calling("verifyHook()"), { status: 503 });
      expect(await errorOf(deploy)).to.contain("503");
      const { record } = incomplete();
      expect(Object.keys(record.contracts)).to.deep.equal(["AgentCardVerifyHook", "Ed25519Verifier", "AgentCardRegistry"]);
      for (const { address, transactionHash } of Object.values(record.contracts)) {
        expect(await codeAt(address)).to.not.equal("0x");
        expect(transactionHash).to.match(/^0x[0-9a-f]{64}$/);
      }
      expect(await errorOf(() => loadRecord(sepolia, { dir }))).to.contain("latest.json not found").and.to.contain("did not finish");
    });

    it("should know the address of the registry when the answer to its transaction is lost", async function () {
      failAt(3, sending, { lost: true });
      expect(await errorOf(deploy)).to.not.equal("no error");
      const { AgentCardRegistry: registry } = incomplete().record.contracts;
      expect(registry).to.include({ deployer }).and.not.to.have.property("transactionHash");
      expect(output.join("\n")).to.contain(registry.address);
      expect(isCodeOfBuild(await hre.artifacts.readArtifact("AgentCardRegistry"), await codeAt(registry.address))).to.equal(true);
    });

    it("should keep an earlier complete record apart from a later run that did not finish", async function () {
      const earlier = await deploy();
      failAt(3, sending, { lost: true });
      await errorOf(deploy);
      const { file, record } = incomplete();
      const lines = [];
      expect(loadRecord(sepolia, { dir, log: (line) => lines.push(line) })).to.deep.equal(earlier);
      expect(lines.join("\n")).to.contain(`the newer deployment of ${file} did not finish`).and.to.contain(earlier.deployedAt);

      // The next run says what the unfinished one has sent, and stops until its record is gone
      node.intercept(() => undefined);
      const refusal = await errorOf(deploy);
      const { AgentCardVerifyHook: hook, AgentCardRegistry: registry } = record.contracts;
      expect(refusal).to.contain(file).and.to.contain(`${hook.address}, sender ${deployer}`).and.to.contain(hook.transactionHash);
      expect(refusal).to.contain(`${registry.address}, sender ${deployer}, nonce ${registry.nonce}, transaction not known`);
      fs.renameSync(path.join(dir, file), path.join(dir, "kaia-kairos-agentcard-1.json")); // of another network
      const latest = await deploy();
      fs.writeFileSync(path.join(dir, file), JSON.stringify(record));
      lines.length = 0;
      expect(loadRecord(sepolia, { dir, log: (line) => lines.push(line) })).to.deep.equal(latest);
      expect(lines, "about a run before the complete one").to.deep.equal([]);

      fs.writeFileSync(path.join(dir, "ethereum-sepolia-latest.json"), JSON.stringify(record));
      expect(await errorOf(() => loadRecord(sepolia, { dir }))).to.contain("not the record of a complete deployment");
    });

    it("should say which contract was offered when the second offer fails", async function () {
      failAt(5, sending, { error: "replacement underpriced" });
      expect(await errorOf(deploy)).to.contain(`Offered to ${newOwner}: AgentCardRegistry.`)
        .and.to.contain("Not offered, or not confirmed: AgentCardVerifyHook").and.to.contain("replacement underpriced");
      const { owners } = incomplete().record;
      expect(owners.AgentCardRegistry).to.deep.equal({ owner: deployer, pendingOwner: newOwner });
      expect(owners.AgentCardVerifyHook).to.deep.equal({ owner: deployer, pendingOwner: zero });
    });

    it("should not trust an offer that the node does not show", async function () {
      const nobody = ethers.zeroPadValue(zero, 32);
      failAt(3, calling("pendingOwner()"), { result: nobody });
      expect(await errorOf(deploy)).to.contain(`Offered to ${newOwner}: none.`)
        .and.to.contain("Not offered, or not confirmed: AgentCardRegistry and AgentCardVerifyHook");
      expect(incomplete().record.owners.AgentCardRegistry.pendingOwner).to.equal(zero);
      expect(output.join("\n")).to.not.contain("acceptOwnership");
    });

    it("should stop when the node shows another owner than the deployer", async function () {
      failAt(1, calling("owner()"), { result: ethers.zeroPadValue(newOwner, 32) });
      expect(await errorOf(deploy)).to.contain(`The owner of AgentCardRegistry is ${newOwner}`);
      expect(incomplete().record.owners.AgentCardRegistry.owner).to.equal(newOwner);
    });

    it("should stop when the registry does not use the contracts of the run", async function () {
      failAt(1, calling("verifyHook()"), { result: ethers.zeroPadValue(newOwner, 32) });
      expect(await errorOf(deploy)).to.contain(`The registry uses ${newOwner} and `);
      expect(Object.keys(incomplete().record.contracts)).to.include("AgentCardRegistry");
    });

    it("should stop when a transaction fails on the chain", async function () {
      const provider = { estimateGas: async () => 1n, send: async () => "0x12", waitForTransaction: async () => ({ status: 0 }) };
      const run = { ethers: { provider, toQuantity: ethers.toQuantity }, deployer: { address: deployer }, nextNonce: () => 0 };
      expect(await errorOf(() => sendTransaction(run, { data: "0x" }))).to.equal("Transaction 0x12 failed");
    });

    it("should stop when the code on the chain is not the one of the build", async function () {
      failAt(1, (method) => method === "eth_getCode", { result: "0x6001" });
      expect(await errorOf(deploy)).to.match(/The code of AgentCardVerifyHook at 0x\w+ is not the one of this build/);
      expect(Object.keys(incomplete().record.contracts)).to.deep.equal(["AgentCardVerifyHook"]);
    });

    it("should compare the code without the values that the constructor sets", async function () {
      const artifact = { deployedBytecode: "0x6000000003", immutableReferences: { 7: [{ start: 1, length: 2 }] } };
      expect(isCodeOfBuild(artifact, "0x60abcd0003")).to.equal(true);
      for (const other of ["0x61abcd0003", "0x60abcd0103", "0x60abcd0004", "0x60abcd000300", "0x"]) {
        expect(isCodeOfBuild(artifact, other), other).to.equal(false);
      }
    });

    it("should send nothing and leave no record when a check before the first transaction fails", async function () {
      const env = { ETHEREUM_SEPOLIA_RPC_URL: "u", PRIVATE_KEY: "k" };
      let sent = 0;
      node.intercept((method) => { sent += sending(method) ? 1 : 0; });
      expect(await errorOf(() => start({ env: {} }))).to.contain("ETHEREUM_SEPOLIA_RPC_URL and PRIVATE_KEY");
      expect(await errorOf(() => start({ source: { ...published, published: false } }))).to.contain("remote-tracking");
      expect(await errorOf(() => start({ env: { ...env, NEW_OWNER_ADDRESS: "0x1234" } }))).to.contain("is not an address");
      node.intercept((method) => (method === "eth_getBalance" ? { result: "0x0" } : undefined));
      expect(await errorOf(() => start({ env }))).to.contain("no balance");
      node.intercept((method) => (method === "eth_chainId" ? { result: "0x1" } : undefined));
      expect(await errorOf(() => start({ env }))).to.contain("11155111");
      expect([sent, fs.readdirSync(dir)]).to.deep.equal([0, []]);
    });

    it("should record the ERC-8004 registries in the same way", async function () {
      const run = await start();
      expect(run.confirmations).to.equal(2);
      const { complete, kind, contracts } = await deployErc8004(run);
      const { ERC8004ValidationRegistry: validation, ERC8004ReputationRegistry: reputation } = contracts;
      expect([complete, kind, reputation.constructorArgs]).to.deep.equal([true, "erc8004", [validation.address]]);
      expect(readJson(dir, "ethereum-sepolia-erc8004-latest.json").contracts).to.deep.equal(contracts);

      failAt(1, sending, { lost: true });
      const record = createRecord(run, "governance");
      expect(await errorOf(() => deployContract(run, record, "TEEKeyRegistry"))).to.not.equal("no error");
      expect(incomplete().record.contracts.TEEKeyRegistry.address).to.match(/^0x/);
      await run.close();
    });

    it("should take only a usable address as the new owner", async function () {
      const parse = (value) => parseNewOwner(ethers, value, deployer);
      expect(parse(undefined)).to.equal(undefined);
      expect(parse("")).to.equal(undefined);
      expect(parse(deployer)).to.equal(undefined);
      expect(parse(newOwner.toLowerCase())).to.equal(newOwner);
      expect(await errorOf(() => parse("0x1234"))).to.contain("is not an address");
      expect(await errorOf(() => parse(ethers.ZeroAddress))).to.contain("zero address");
    });

  });

  describe("Scripts", function () {
    const environment = { ETHEREUM_SEPOLIA_RPC_URL: "", PRIVATE_KEY: "", MAINNET_PRIVATE_KEY: "" };
    const newOwner = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

    for (const name of ["deploy-agentcard.js", "deploy-all-contracts.js", "deploy-erc8004.js"]) {
      it(`should not run ${name} on a public network without RPC URL and key`, async function () {
        const { code, stdout, stderr } = await runScript(name, { ...environment, HARDHAT_NETWORK: "sepolia" });
        expect(code).to.equal(1);
        expect(stderr).to.contain("Set ETHEREUM_SEPOLIA_RPC_URL and PRIVATE_KEY in the environment");
        expect(stdout).to.not.contain("Deployer:");
      });
    }

    it("should run test-deployed-contract.js on a local node only", async function () {
      const { code, stderr } = await runScript("test-deployed-contract.js", { ...environment, HARDHAT_NETWORK: undefined });
      expect(code).to.equal(1);
      expect(stderr).to.contain("This script needs a local node");
    });

    it("should keep the records of public networks when the records of the local node are removed", async function () {
      const names = ["localhost-agentcard-1.json", "localhost-latest.json", "sepolia-agentcard-1.json", "sepolia-latest.json"];
      const root = temporaryDirectory();
      fs.mkdirSync(path.join(root, "deployments"));
      for (const name of names) fs.writeFileSync(path.join(root, "deployments", name), "{}");
      const { scripts } = readJson(PROJECT_ROOT, "package.json");
      execFileSync("sh", ["-c", scripts["clean:deployments"]], { cwd: root });
      expect(fs.readdirSync(path.join(root, "deployments")).sort()).to.deep.equal(names.slice(1));
      fs.rmSync(root, { recursive: true });
    });

    it("should deploy AgentCard with deploy-all-contracts.js as with deploy-agentcard.js", async function () {
      const env = { ...environment, HARDHAT_NETWORK: undefined, NEW_OWNER_ADDRESS: newOwner };
      const results = [await runScript("deploy-agentcard.js", env), await runScript("deploy-all-contracts.js", env)];
      const [one, all] = results.map(({ code, stdout }) => {
        expect(code).to.equal(0);
        return stdout.slice(stdout.indexOf(" Deploying AgentCardVerifyHook"));
      });
      expect(one).to.contain("Accepts a valid signature").and.to.contain(`${newOwner} has to call acceptOwnership()`);
      expect(all.startsWith(one.trimEnd())).to.equal(true);
      for (const name of ["ERC8004IdentityRegistry", "TEEKeyRegistry"]) expect(all).to.contain(`Deploying ${name}`);
    });
  });

  describe("Sources and build", function () {
    this.timeout(120_000);

    it("should need published sources on a public network only", async function () {
      const check = (name, source) => errorOf(() => requirePublishedSources(networkEntry(name), source));
      const source = { commit: "c", modified: false, published: true };
      expect(await check("localhost", { commit: null, modified: null, published: null })).to.equal("no error");
      expect(await check("sepolia", source)).to.equal("no error");
      expect(await check("sepolia", { ...source, modified: true })).to.contain("Commit the changes");
      expect(await check("sepolia", { ...source, published: false })).to.contain("No remote-tracking branch contains commit c");
      expect(await check("sepolia", { ...source, commit: null })).to.contain("not in a git checkout");
    });

    it("should tell whether the sources are changed and whether a remote has their commit", async function () {
      const dir = temporaryDirectory();
      const [remote, clone] = [path.join(dir, "remote.git"), path.join(dir, "clone")];
      const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.org", ...args], { stdio: "pipe" });
      expect(sourceCommit(dir)).to.deep.equal({ commit: null, modified: null, published: null });
      git("init", "-q", "--bare", remote);
      git("clone", "-q", remote, clone);
      fs.writeFileSync(path.join(clone, "package.json"), "{}");
      git("-C", clone, "add", ".");
      git("-C", clone, "commit", "-q", "-m", "first");
      const { commit, ...state } = sourceCommit(clone);
      expect(commit).to.match(/^[0-9a-f]{40}$/);
      expect(state).to.deep.equal({ modified: false, published: false });
      git("-C", clone, "push", "-q", "origin", "HEAD");
      fs.writeFileSync(path.join(clone, "package-lock.json"), "{}");
      expect(sourceCommit(clone)).to.deep.equal({ commit, modified: true, published: true });
      fs.rmSync(dir, { recursive: true });
    });

    it("should build from the sources again, and refuse a build with another dependency", async function () {
      const dir = temporaryDirectory();
      const paths = { ...config.paths, artifacts: path.join(dir, "artifacts"), cache: path.join(dir, "cache") };
      const other = await createHardhatRuntimeEnvironment({ ...config, paths }, {}, PROJECT_ROOT);
      const read = async (name) => other.artifacts.readArtifact(name);
      const contracts = async () => Object.fromEntries(await Promise.all(
        Object.keys(CONTRACTS).map(async (name) => [name, { build: await describeBuild(other, await read(name)) }]),
      ));
      await rebuild(other);
      const [artifact, record] = [await read("AgentCardRegistry"), { source: { commit: "c" }, contracts: await contracts() }];
      expect(await errorOf(() => requireSameBuild(other, record))).to.equal("no error");
      const { Ed25519Verifier: { build } } = record.contracts;
      const otherCompiler = { contracts: { Ed25519Verifier: { build: { ...build, compiler: "0.8.21" } } } };
      expect(await errorOf(() => requireSameBuild(other, otherCompiler))).to.contain("for Ed25519Verifier.");

      // Something else on the disk does not stay
      const file = path.join(paths.artifacts, "contracts/AgentCardRegistry.sol/AgentCardRegistry.json");
      fs.writeFileSync(file, JSON.stringify({ ...artifact, bytecode: "0x00", deployedBytecode: "0x00" }));
      expect((await read("AgentCardRegistry")).bytecode).to.equal("0x00");
      await rebuild(other);
      expect(await read("AgentCardRegistry")).to.deep.equal(artifact);
      expect(await contracts()).to.deep.equal(record.contracts);

      // A dependency that differs in one character
      const info = await other.artifacts.getBuildInfoPath(artifact.buildInfoId);
      const text = fs.readFileSync(info, "utf8");
      expect(text).to.contain("The new owner accepts the ownership transfer.");
      fs.writeFileSync(info, text.replace("The new owner accepts the ownership transfer.", "The new owner accepts the ownership transfer!"));
      const refusal = await errorOf(() => requireSameBuild(other, record));
      expect(refusal).to.contain("for AgentCardVerifyHook, AgentCardRegistry.").and.to.contain("clean clone of commit c");
      fs.rmSync(dir, { recursive: true });
    });

    it("should record the settings that the compiler got, and no environment variable should change them", async function () {
      const { compiler, settings } = await describeBuild(hre, await hre.artifacts.readArtifact("AgentCardRegistry"));
      expect(compiler).to.match(/^0\.8\.20\+commit\./);
      expect(settings).to.include({ evmVersion: "shanghai", viaIR: false });
      expect(settings.optimizer).to.include({ enabled: true, runs: 200 });
      const print = `import("./hardhat.config.js").then(({ default: { solidity } }) => console.error(JSON.stringify(solidity)))`;
      const { stderr } = await runNode(["-e", print], { OPTIMIZER_RUNS: "1", VIA_IR: "true", COVERAGE: "true" });
      expect(JSON.parse(stderr.trim().split("\n").at(-1))).to.deep.equal(JSON.parse(JSON.stringify(config.solidity)));
    });

    it("should verify with the compiler settings of the deployment", function () {
      const { default: deployed, production } = hre.config.solidity.profiles;
      const settings = ({ compilers, overrides }) =>
        [...compilers, ...Object.values(overrides)].map(({ version, settings: { outputSelection: _, ...rest } }) => [version, rest]);
      expect(settings(production)).to.deep.equal(settings(deployed));
    });
  });

  describe("Records and verification", function () {
    const sepolia = networkEntry("sepolia");
    const [hook, verifier, registry] = [1, 2, 3].map((n) => ethers.toBeHex(n, 20));
    const record = {
      network: sepolia.id,
      kind: "agentcard",
      complete: true,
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
      dir = temporaryDirectory();
    });

    afterEach(function () {
      fs.rmSync(dir, { recursive: true });
    });

    it("should save a record under its time and as the latest one", async function () {
      expect(await errorOf(() => loadRecord(sepolia, { dir }))).to.contain("ethereum-sepolia-latest.json not found");
      expect(saveRecord(record, dir)).to.deep.equal(
        ["deployments/ethereum-sepolia-agentcard-1700000000000.json", "deployments/ethereum-sepolia-latest.json"],
      );
      expect(fs.readdirSync(dir)).to.have.length(2);
      expect(loadRecord(sepolia, { dir })).to.deep.equal(record);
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

    it("should link a contract on the explorer of its network", function () {
      expect(explorerUrl(sepolia, registry)).to.equal(`https://sepolia.etherscan.io/address/${registry}`);
      expect(explorerUrl(networkEntry("localhost"), registry)).to.equal(undefined);
    });
  });
});
