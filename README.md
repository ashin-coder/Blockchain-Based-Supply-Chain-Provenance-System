# Blockchain-Based Supply Chain Provenance System

**CSE 540 · Group 9**

## Description

When a product moves from a producer to a store shelf, it passes through several companies, and each keeps its own records. That makes it hard to prove where a product came from, spot counterfeits, or trace a bad batch quickly.

This project records a product's journey on the Ethereum blockchain. Each stakeholder records their own step, every step is signed and timestamped, and nobody can change the history afterwards. Consumers can check a product's history and status for free.

It also integrates two kinds of off-chain data:

- **Off-chain documents:** production details and certificates are stored off-chain; only their keccak256 hash is recorded on-chain. The web interface re-hashes each document and shows whether it still matches, so any later edit is detected.
- **Simulated IoT sensor data:** a sensor (oracle) account sends temperature readings. A reading outside a product's safe range automatically flags it, which blocks shipping and sale until a regulator reviews and clears the flag.

## Stakeholders

| Stakeholder | Access | Transactions they create | How they use the contract |
|---|---|---|---|
| Admin | Write: onboarding | `ParticipantRegistered` | `registerParticipant` (run by the deploy script) |
| Producer | Read all · write own products | `ProductRegistered`, `ShipmentStarted` | `registerProduct`, `shipProduct` |
| Distributor | Read all · write products it holds | `OwnershipTransferred`, `ProductStored`, `ShipmentStarted` | `receiveProduct`, `storeProduct`, `shipProduct` |
| Retailer | Read all · write products it holds | `OwnershipTransferred`, `ProductStored`, `ProductDelivered` | `receiveProduct`, `storeProduct`, `deliverProduct` |
| Regulator | Read all · write certifications, recalls and flag clearance | `ProductCertified`, `ProductRecalled`, `FlagCleared` | `certifyProduct`, `recallProduct`, `clearFlag`, audit via `getHistory` |
| IoT sensor (oracle) | Write sensor readings only | `SensorReadingRecorded`, `ConditionAlert` | `recordSensorReading` |
| Consumer | Read only, no account needed | — | `verifyProduct`, `getProduct`, `getHistory` |

## Product journey

```
Created ──ship──▶ InTransit ──receive──▶ Received ──store──▶ Stored
                      ▲                      │                  │
                      └────────ship──────────┴──────────────────┘
Received / Stored ──deliver (retailer)──▶ Delivered

Any stage ──recall (regulator)──▶ Recalled   (final, blocks further transfers)
```

| Stage | Responsible | Recorded on-chain |
|---|---|---|
| Creation | Producer | Unique ID, name, batch ID, origin, date, hash of production details, safe temperature range |
| Shipment | Current owner | Recipient, dispatch location, date |
| Receipt (custody transfer) | Named recipient only | New owner, location, date |
| Storage | Current owner | Storage location / conditions, date |
| Condition monitoring | IoT sensor | Temperature readings; out-of-range readings flag the product |
| Certification | Regulator | Certificate hash |
| Delivery | Retailer | Point of sale, date |
| Recall | Regulator | Public reason |

## Repository structure

```
contracts/
  interfaces/ISupplyChain.sol   Data types, events and function signatures
  SupplyChain.sol               Smart contract
scripts/
  deploy.js                     Deploys the contract and onboards one account per role
  iot-simulator.js              Simulated IoT sensor that sends temperature readings
test/
  SupplyChain.test.js           Automated tests
frontend/
  index.html                    Web interface: stakeholder actions + product verification
server.js                       Serves the web interface and the off-chain document store
offchain/                       Off-chain documents, created at runtime (one JSON file per hash)
hardhat.config.js               Hardhat configuration (Solidity 0.8.24)
package.json                    Dependencies and npm scripts
```

## Dependencies

- [Node.js](https://nodejs.org/) 18 or newer
- [Hardhat](https://hardhat.org/): local blockchain, compiling, testing and deployment
- [OpenZeppelin Contracts](https://www.openzeppelin.com/contracts): role-based access control
- [Ethers.js](https://docs.ethers.org/v6/) v6: connects the web interface to the contract
- Chai + Hardhat Chai Matchers: tests

All of these are installed by `npm install`.

## Setup

```bash
git clone https://github.com/ashin-coder/Blockchain-Based-Supply-Chain-Provenance-System.git
cd Blockchain-Based-Supply-Chain-Provenance-System
npm install
npx hardhat compile
npm test
```

## How to run

1. **Terminal 1** — start a local blockchain and leave it running:

   ```bash
   npx hardhat node
   ```

2. **Terminal 2** — deploy the contract and onboard the stakeholders:

   ```bash
   npm run deploy
   ```

3. **Terminal 2** — start the web interface:

   ```bash
   npm run ui
   ```

   Open http://localhost:3000.

4. **Terminal 3 (optional)** — start the simulated IoT sensor:

   ```bash
   npm run iot
   ```

   It sends a reading every 5 seconds for each monitored product. To simulate a cooling failure on product 1 from the third round: `FAIL_ID=1 npm run iot`.

If you restart `npx hardhat node`, the chain is wiped, so run `npm run deploy` again.

## Using the web interface

Pick a stakeholder under **Acting as**. The page shows only the actions that role is allowed to take, and only for the products that account can act on. Every action is signed by that account and recorded on-chain; the confirmation shows the block number and gas used.

A full walkthrough:

1. **Andes Coffee Co. (producer):** register a product with a safe range, e.g. 10–25 °C, then ship it to FastFreight Logistics.
2. **FastFreight Logistics (distributor):** accept the shipment, store it, then ship it to GreenLeaf Market.
3. **GreenLeaf Market (retailer):** accept the shipment.
4. **FDA Inspector (regulator):** certify the product.
5. **GreenLeaf Market:** sell it to a consumer.
6. **Consumer (read-only):** enter the product ID under **Verify a product** to see whether it is authentic, its details and its full journey.

To see a recall, register a second product and recall it as the regulator. It then fails verification and can no longer be shipped. Rejected actions, such as registering a duplicate batch ID, show the contract's reason.

**Sensor alert:** act as **ColdChain IoT Sensor** and send a reading outside the product's range (e.g. 31 °C), or run `FAIL_ID=1 npm run iot`. The product shows **Condition alert — on hold** and can't be shipped or sold. Act as the **FDA Inspector** and use **Clear alert** to release it.

**Tamper check:** the product view lists each off-chain document with **✓ Matches on-chain hash**. Open the matching file in the `offchain/` folder, change any character, save, and verify the product again: it now shows **✗ Tampered**.

## Contract overview

| Function | Who can call | What it does |
|---|---|---|
| `registerParticipant(account, role, name)` | Admin | Onboards a stakeholder with one role |
| `registerProduct(name, batchId, origin, metadataHash, minTemp, maxTemp)` | Producer | Creates a product with a unique ID and optional safe temperature range (hundredths of °C); rejects duplicate batch IDs |
| `shipProduct(productId, to, location)` | Current owner | Starts a hand-over to a registered distributor or retailer |
| `receiveProduct(productId, location)` | Named recipient | Accepts the shipment and becomes the new owner |
| `storeProduct(productId, location)` | Current owner | Logs that the product is in storage |
| `deliverProduct(productId, location)` | Retailer (owner) | Records the final sale to a consumer |
| `certifyProduct(productId, certificateHash)` | Regulator | Marks the product as certified |
| `recallProduct(productId, reason)` | Regulator | Recalls the product (final state) |
| `recordSensorReading(productId, temperature)` | IoT sensor | Stores the reading; out of range flags the product |
| `clearFlag(productId, note)` | Regulator | Clears a sensor flag after review |
| `getProduct` / `getHistory` | Anyone | Reads the product record and its full journey |
| `verifyProduct(productId)` | Anyone | `true` if the product is certified, not flagged and not recalled |

**Access control.** OpenZeppelin `AccessControl` roles (`onlyRole`) decide which stakeholder can call each function, and the `onlyOwnerOf` modifier limits actions to the product's current owner.

**Off-chain storage.** `server.js` saves each document as a JSON file in `offchain/`, named by its keccak256 hash, and only that hash is passed to `registerProduct` / `certifyProduct`. This local store stands in for IPFS: both are content-addressed, so swapping in IPFS would not change the contract.

**Safeguards.** Invalid actions are rejected with clear errors: `DuplicateBatch`, `NotOwner`, `NotPendingOwner`, `InvalidRecipient`, `InvalidStatus`, `ProductNotFound`, `ProductFlagged`, `InvalidTempRange`, plus OpenZeppelin's `AccessControlUnauthorizedAccount` for wrong roles.

**Audit trail.** History is append-only (no edit or delete functions), and every action emits an event: `ProductRegistered`, `ShipmentStarted`, `OwnershipTransferred`, `ProductStored`, `ProductDelivered`, `ProductCertified`, `ProductRecalled`, `SensorReadingRecorded`, `ConditionAlert`, `FlagCleared`.

## Team

| Name | Role |
|---|---|
| Vibhu Bhardwaj | Research & Smart Contract Development |
| Ashin Kunjumon | Research & Smart Contract Development |
| Riana Chatterjee | Frontend & User Interface |
| Vineeth Subramaniam Jayasankar | Frontend & User Interface |
| Shreyas Sreekumar | System Integration & Testing |
