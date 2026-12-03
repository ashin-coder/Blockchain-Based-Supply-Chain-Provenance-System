const { expect } = require("chai");
const { ethers } = require("hardhat");

// Status enum values from ISupplyChain.sol
const S = { Created: 0, InTransit: 1, Received: 2, Stored: 3, Delivered: 4, Recalled: 5 };

describe("SupplyChain", function () {
  let sc, admin, producer, distributor, retailer, regulator, oracle, outsider;

  // Fresh contract + one participant per role before every test
  beforeEach(async function () {
    [admin, producer, distributor, retailer, regulator, oracle, outsider] = await ethers.getSigners();
    sc = await (await ethers.getContractFactory("SupplyChain")).deploy();

    await sc.registerParticipant(producer.address, await sc.PRODUCER_ROLE(), "Producer");
    await sc.registerParticipant(distributor.address, await sc.DISTRIBUTOR_ROLE(), "Distributor");
    await sc.registerParticipant(retailer.address, await sc.RETAILER_ROLE(), "Retailer");
    await sc.registerParticipant(regulator.address, await sc.REGULATOR_ROLE(), "Regulator");
    await sc.registerParticipant(oracle.address, await sc.ORACLE_ROLE(), "IoT Sensor");
  });

  // Registers product #1 as the producer
  const register = (batch = "BATCH-001") =>
    sc.connect(producer).registerProduct("Organic Coffee", batch, "Colombia", ethers.id("spec"), 200, 800); // safe range 2–8 °C

  describe("Participants", function () {
    it("only the admin can onboard participants", async function () {
      await expect(sc.connect(outsider).registerParticipant(outsider.address, await sc.PRODUCER_ROLE(), "x"))
        .to.be.revertedWithCustomError(sc, "AccessControlUnauthorizedAccount");
      expect(await sc.participantNames(producer.address)).to.equal("Producer");
    });
  });

  describe("Product registration", function () {
    it("assigns a unique ID and logs the first checkpoint", async function () {
      await expect(register()).to.emit(sc, "ProductRegistered").withArgs(1, producer.address, "BATCH-001");
      const p = await sc.getProduct(1);
      expect(p.currentOwner).to.equal(producer.address);
      expect(p.status).to.equal(S.Created);
      expect((await sc.getHistory(1)).length).to.equal(1);
    });

    it("rejects a duplicate batch ID from the same producer", async function () {
      await register();
      await expect(register()).to.be.revertedWithCustomError(sc, "DuplicateBatch");
    });

    it("only producers can register", async function () {
      await expect(sc.connect(distributor).registerProduct("x", "y", "z", ethers.ZeroHash, 0, 0))
        .to.be.revertedWithCustomError(sc, "AccessControlUnauthorizedAccount");
    });
  });

  describe("Custody transfer", function () {
    beforeEach(async () => register());

    it("runs the full journey producer -> distributor -> retailer -> consumer", async function () {
      await expect(sc.connect(producer).shipProduct(1, distributor.address, "Farm"))
        .to.emit(sc, "ShipmentStarted").withArgs(1, producer.address, distributor.address);
      await expect(sc.connect(distributor).receiveProduct(1, "Warehouse"))
        .to.emit(sc, "OwnershipTransferred").withArgs(1, producer.address, distributor.address);
      await sc.connect(distributor).storeProduct(1, "Warehouse bay 4");
      await sc.connect(distributor).shipProduct(1, retailer.address, "Warehouse");
      await sc.connect(retailer).receiveProduct(1, "Store");
      await expect(sc.connect(retailer).deliverProduct(1, "Store"))
        .to.emit(sc, "ProductDelivered").withArgs(1, retailer.address);

      const steps = (await sc.getHistory(1)).map((c) => Number(c.status));
      expect(steps).to.deep.equal([S.Created, S.InTransit, S.Received, S.Stored, S.InTransit, S.Received, S.Delivered]);
      expect((await sc.getProduct(1)).currentOwner).to.equal(retailer.address);
    });

    it("only the current owner can ship", async function () {
      await expect(sc.connect(outsider).shipProduct(1, distributor.address, "x"))
        .to.be.revertedWithCustomError(sc, "NotOwner");
    });

    it("can only ship to a registered distributor or retailer", async function () {
      await expect(sc.connect(producer).shipProduct(1, outsider.address, "x"))
        .to.be.revertedWithCustomError(sc, "InvalidRecipient");
      await expect(sc.connect(producer).shipProduct(1, regulator.address, "x"))
        .to.be.revertedWithCustomError(sc, "InvalidRecipient");
    });

    it("only the named recipient can accept a shipment", async function () {
      await sc.connect(producer).shipProduct(1, distributor.address, "Farm");
      await expect(sc.connect(retailer).receiveProduct(1, "x"))
        .to.be.revertedWithCustomError(sc, "NotPendingOwner");
    });

    it("blocks out-of-order actions", async function () {
      await expect(sc.connect(distributor).receiveProduct(1, "x"))
        .to.be.revertedWithCustomError(sc, "InvalidStatus");
      await sc.connect(producer).shipProduct(1, distributor.address, "Farm");
      await expect(sc.connect(producer).shipProduct(1, retailer.address, "x"))
        .to.be.revertedWithCustomError(sc, "InvalidStatus");
    });

    it("only a retailer can deliver to the consumer", async function () {
      await sc.connect(producer).shipProduct(1, distributor.address, "Farm");
      await sc.connect(distributor).receiveProduct(1, "Warehouse");
      await expect(sc.connect(distributor).deliverProduct(1, "x"))
        .to.be.revertedWithCustomError(sc, "AccessControlUnauthorizedAccount");
    });
  });

  describe("Regulator", function () {
    beforeEach(async () => register());

    it("certification makes the product verifiable", async function () {
      expect(await sc.verifyProduct(1)).to.equal(false);
      await expect(sc.connect(regulator).certifyProduct(1, ethers.id("cert")))
        .to.emit(sc, "ProductCertified").withArgs(1, regulator.address, ethers.id("cert"));
      expect(await sc.verifyProduct(1)).to.equal(true);
    });

    it("a recall is final and fails verification", async function () {
      await sc.connect(regulator).certifyProduct(1, ethers.id("cert"));
      await expect(sc.connect(regulator).recallProduct(1, "Contamination"))
        .to.emit(sc, "ProductRecalled");
      expect(await sc.verifyProduct(1)).to.equal(false);
      await expect(sc.connect(producer).shipProduct(1, distributor.address, "x"))
        .to.be.revertedWithCustomError(sc, "InvalidStatus");
    });

    it("non-regulators cannot certify or recall", async function () {
      await expect(sc.connect(producer).certifyProduct(1, ethers.id("x")))
        .to.be.revertedWithCustomError(sc, "AccessControlUnauthorizedAccount");
      await expect(sc.connect(retailer).recallProduct(1, "x"))
        .to.be.revertedWithCustomError(sc, "AccessControlUnauthorizedAccount");
    });
  });

  describe("IoT oracle", function () {
    beforeEach(async () => register());

    it("an in-range reading is stored without flagging", async function () {
      await expect(sc.connect(oracle).recordSensorReading(1, 450))
        .to.emit(sc, "SensorReadingRecorded").withArgs(1, 450, true);
      expect(await sc.lastTemperature(1)).to.equal(450);
      expect((await sc.getProduct(1)).flagged).to.equal(false);
    });

    it("an out-of-range reading flags the product and blocks shipping until a regulator clears it", async function () {
      await expect(sc.connect(oracle).recordSensorReading(1, 1200)).to.emit(sc, "ConditionAlert").withArgs(1, 1200);
      await expect(sc.connect(producer).shipProduct(1, distributor.address, "x"))
        .to.be.revertedWithCustomError(sc, "ProductFlagged");
      await sc.connect(regulator).certifyProduct(1, ethers.id("cert"));
      expect(await sc.verifyProduct(1)).to.equal(false);

      await expect(sc.connect(regulator).clearFlag(1, "Lab test passed")).to.emit(sc, "FlagCleared");
      expect(await sc.verifyProduct(1)).to.equal(true);
      await expect(sc.connect(producer).shipProduct(1, distributor.address, "x")).to.not.be.reverted;
    });

    it("products without a safe range are never flagged", async function () {
      await sc.connect(producer).registerProduct("Rice", "R-1", "India", ethers.ZeroHash, 0, 0);
      await sc.connect(oracle).recordSensorReading(2, 4000);
      expect((await sc.getProduct(2)).flagged).to.equal(false);
    });

    it("rejects an invalid temperature range", async function () {
      await expect(sc.connect(producer).registerProduct("x", "y", "z", ethers.ZeroHash, 800, 200))
        .to.be.revertedWithCustomError(sc, "InvalidTempRange");
    });

    it("only the oracle can submit readings and only regulators can clear flags", async function () {
      await expect(sc.connect(producer).recordSensorReading(1, 450))
        .to.be.revertedWithCustomError(sc, "AccessControlUnauthorizedAccount");
      await sc.connect(oracle).recordSensorReading(1, 1200);
      await expect(sc.connect(producer).clearFlag(1, "x"))
        .to.be.revertedWithCustomError(sc, "AccessControlUnauthorizedAccount");
    });
  });

  describe("Views", function () {
    it("unknown IDs revert on lookup and fail verification", async function () {
      await expect(sc.getProduct(42)).to.be.revertedWithCustomError(sc, "ProductNotFound");
      expect(await sc.verifyProduct(42)).to.equal(false);
    });
  });
});
