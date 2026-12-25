import { network } from "hardhat";
import { describeError } from "./lib/secrets.js";

async function main() {
  const connection = await network.create();
  const { ethers } = connection;
  const [account] = await ethers.getSigners();
  if (!account) throw new Error("No account; set the private key of the network in the environment");
  const { chainId } = await ethers.provider.getNetwork();
  const balance = await ethers.provider.getBalance(account.address);

  console.log("\n Account Balance Check");
  console.log("=".repeat(50));
  console.log("Network:", connection.networkName);
  console.log("Chain ID:", chainId.toString());
  console.log("Account:", account.address);
  console.log("Balance:", ethers.formatEther(balance));
  if (balance === 0n) console.log("The account has no balance. Kairos faucet: https://kairos.wallet.kaia.io/faucet");
  await connection.close();
}

main().catch((error) => {
  console.error(`\n Balance check failed: ${describeError(error)}`);
  process.exitCode = 1;
});
