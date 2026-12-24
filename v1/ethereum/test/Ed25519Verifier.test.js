import { expect } from "chai";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hexlify } from "ethers";
import { network } from "hardhat";
import { newEd25519Key } from "./helpers/keyProof.js";

const { ethers } = await network.connect();
const testDir = path.dirname(fileURLToPath(import.meta.url));
const vectors = JSON.parse(fs.readFileSync(path.join(testDir, "vectors/ed25519-strict.json"), "utf8"));

describe("Ed25519Verifier", function () {
  let verifier;

  before(async function () {
    verifier = await (await ethers.getContractFactory("Ed25519Verifier")).deploy();
    await verifier.waitForDeployment();
  });

  // The Go core judged every vector. The contract must give the same verdict, except that it also refuses the keys
  // of the class "unsupported-key" (see _isUnsupported in the contract).
  const classes = [...new Set(vectors.cases.map(([name]) => name))];
  for (const name of classes) {
    const cases = vectors.cases.filter(([className]) => className === name);
    it(`agrees with the Go core: ${name} (${cases.length})`, async function () {
      for (const [, publicKey, r, s, message, valid] of cases) {
        const expected = name === "unsupported-key" ? false : valid;
        expect(await verifier.verify(publicKey, r, s, message), `${publicKey} ${message}`).to.equal(expected);
      }
    });
  }

  it("covers every class of vectors", function () {
    expect(classes).to.include.members([
      "honest", "S+L", "R-plus-torsion", "mixed-order-key", "small-order-key-valid-equation", "small-multiple-key",
      "unsupported-key", "neutral-result-forged-R", "neutral-R", "R-noncanonical", "A-noncanonical", "loop-doubling",
      "loop-through-neutral", "torsion-in-R", "R-of-library-verify", "R-other-encoding", "S-limit",
    ]);
    expect(vectors.cases.length).to.equal(459);
  });

  it("accepts signatures of fresh keys and refuses them for another key or message", async function () {
    const split = (signature) => [signature.slice(0, 66), `0x${signature.slice(66)}`];
    for (let i = 0; i < 20; i++) {
      const [key, other] = [newEd25519Key(), newEd25519Key()];
      const message = hexlify(crypto.randomBytes(32));
      const [r, s] = split(key.signDigest(message));
      expect(await verifier.verify(key.publicKey, r, s, message)).to.equal(true);
      expect(await verifier.verify(other.publicKey, r, s, message)).to.equal(false);
      expect(await verifier.verify(key.publicKey, r, s, hexlify(crypto.randomBytes(32)))).to.equal(false);
    }
  });

  it("decodes exactly the keys that are on the curve", async function () {
    // An off-curve point can have a small order on another curve, which would make forgeries easy.
    const p = 2n ** 255n - 19n;
    const mod = (v) => ((v % p) + p) % p;
    const pow = (base, exponent) => {
      let result = 1n;
      for (let b = mod(base), e = exponent; e > 0n; e >>= 1n, b = mod(b * b)) if (e & 1n) result = mod(result * b);
      return result;
    };
    const d = mod(-121665n * pow(121666n, p - 2n));
    const harness = await (await ethers.getContractFactory("Ed25519VerifierHarness")).deploy();
    const seen = { valid: 0, invalid: 0 };
    for (let i = 0; i < 64; i++) {
      const encoded = crypto.createHash("sha256").update(`sage key decoding ${i}`).digest();
      const sign = BigInt(encoded[31] >> 7);
      const y = BigInt(hexlify(Buffer.from(encoded).reverse())) & (2n ** 255n - 1n);
      const [u, v] = [mod(y * y - 1n), mod(d * y * y + 1n)];
      const onCurve = y < p && pow(u * v, (p - 1n) / 2n) === 1n;
      const key = await harness.decodeKey(hexlify(encoded));
      expect(key.valid, `key ${i}`).to.equal(onCurve);
      seen[onCurve ? "valid" : "invalid"]++;
      if (!onCurve) continue;
      expect(key.y).to.equal(y);
      expect(mod(v * key.x * key.x)).to.equal(u);
      expect(key.x & 1n).to.equal(sign);
    }
    expect(Math.min(seen.valid, seen.invalid)).to.be.greaterThan(16);
  });

  it("keeps the vendored library unchanged", function () {
    const vendor = path.join(testDir, "../contracts/vendor/scl");
    const expected = fs.readFileSync(path.join(vendor, "SHA256SUMS"), "utf8").trim().split("\n");
    const listed = expected.map((line) => line.split("  ")[1]).sort();
    const present = fs
      .readdirSync(vendor, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !["SHA256SUMS", "README.md"].includes(entry.name))
      .map((entry) => path.relative(vendor, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
      .sort();
    expect(present).to.deep.equal(listed);
    for (const line of expected) {
      const [sum, file] = line.split("  ");
      const actual = crypto.createHash("sha256").update(fs.readFileSync(path.join(vendor, file))).digest("hex");
      expect(actual, file).to.equal(sum);
    }
  });
});
