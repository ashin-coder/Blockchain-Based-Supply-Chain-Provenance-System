/**
 * Deploys SupplyChain, onboards one participant per role, and saves the
 * address + ABI to frontend/deployment.json for the demo and web page.
 *
 *   npx hardhat node                                         (terminal 1)
 *   npx hardhat run scripts/deploy.js --network localhost    (terminal 2)
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");
const { ethers } = hre;

async function main() {
  const [admin, producer, distributor, retailer, regulator, oracle] = await ethers.getSigners();

  const sc = await (await ethers.getContractFactory("SupplyChain")).deploy();
  await sc.waitForDeployment();
  const address = await sc.getAddress();
  console.log("SupplyChain deployed to:", address);

  const participants = [
    [producer, "PRODUCER_ROLE", "Andes Coffee Co."],
    [distributor, "DISTRIBUTOR_ROLE", "FastFreight Logistics"],
    [retailer, "RETAILER_ROLE", "GreenLeaf Market"],
    [regulator, "REGULATOR_ROLE", "FDA Inspector"],
    [oracle, "ORACLE_ROLE", "ColdChain IoT Sensor"],
  ];
  const accounts = [{ address: admin.address, role: "ADMIN", name: "Admin" }];
  for (const [signer, role, name] of participants) {
    await (await sc.registerParticipant(signer.address, await sc[role](), name)).wait();
    accounts.push({ address: signer.address, role: role.replace("_ROLE", ""), name });
    console.log(`  ${role.padEnd(17)} ${name.padEnd(22)} ${signer.address}`);
  }

  const artifact = await hre.artifacts.readArtifact("SupplyChain");
  const out = path.join(__dirname, "..", "frontend", "deployment.json");
  fs.writeFileSync(out, JSON.stringify({ address, accounts, abi: artifact.abi }, null, 2));
  console.log("Saved frontend/deployment.json");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
