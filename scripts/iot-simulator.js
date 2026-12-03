/**
 * Simulated IoT sensor (oracle). Every few seconds it sends a temperature reading
 * for each product that has a safe range and is still moving through the chain.
 *
 *   npx hardhat run scripts/iot-simulator.js --network localhost
 *
 * Options (environment variables):
 *   INTERVAL=5      seconds between rounds (default 5)
 *   ROUNDS=0        stop after N rounds; 0 = run until Ctrl+C
 *   FAIL_ID=1       product whose cooling "fails" from round 3, triggering an alert
 */
const fs = require("fs");
const path = require("path");
const { ethers } = require("hardhat");

const ACTIVE = [0, 1, 2, 3]; // Created, InTransit, Received, Stored
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const dep = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "frontend", "deployment.json"), "utf8"));
  const sensor = dep.accounts.find((a) => a.role === "ORACLE");
  const sc = (await ethers.getContractAt("SupplyChain", dep.address)).connect(await ethers.getSigner(sensor.address));

  const interval = Number(process.env.INTERVAL || 5) * 1000;
  const rounds = Number(process.env.ROUNDS || 0);
  const failId = Number(process.env.FAIL_ID || 0);
  console.log(`${sensor.name} sending readings every ${interval / 1000}s (Ctrl+C to stop)`);

  for (let round = 1; rounds === 0 || round <= rounds; round++) {
    const count = Number(await sc.productCount());
    for (let id = 1; id <= count; id++) {
      const p = await sc.getProduct(id);
      if (p.minTemp >= p.maxTemp || !ACTIVE.includes(Number(p.status))) continue; // not monitored or finished

      const min = Number(p.minTemp), max = Number(p.maxTemp);
      let temp = Math.round((min + max) / 2 + (Math.random() - 0.5) * (max - min) * 0.6); // stays in range
      if (id === failId && round >= 3) temp = max + 300 + round * 50; // cooling failure

      await (await sc.recordSensorReading(id, temp)).wait();
      const ok = temp >= min && temp <= max;
      console.log(`  round ${round} · product #${id} · ${(temp / 100).toFixed(1)} °C ${ok ? "ok" : "OUT OF RANGE → product flagged"}`);
    }
    if (rounds === 0 || round < rounds) await sleep(interval);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
