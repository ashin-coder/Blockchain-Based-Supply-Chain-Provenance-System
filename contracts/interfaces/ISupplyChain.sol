// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ISupplyChain
/// @notice Interface for tracking a product's journey from producer to consumer.
interface ISupplyChain {
    enum Status { Created, InTransit, Received, Stored, Delivered, Recalled }

    struct Product {
        uint256 id;
        string  name;
        string  batchId;
        string  origin;
        address producer;
        address currentOwner;
        address pendingOwner;   // recipient while in transit
        Status  status;
        bytes32 metadataHash;   // hash of the off-chain production details document
        bool    certified;
        uint256 createdAt;
        int256  minTemp;        // safe range in hundredths of a degree C; 0/0 = not monitored
        int256  maxTemp;
        bool    flagged;        // set by an out-of-range sensor reading
    }

    /// One step in a product's history.
    struct Checkpoint {
        Status  status;
        address actor;
        string  location;
        uint256 timestamp;
    }

    event ParticipantRegistered(address indexed account, bytes32 indexed role, string name);
    event ProductRegistered(uint256 indexed productId, address indexed producer, string batchId);
    event ShipmentStarted(uint256 indexed productId, address indexed from, address indexed to);
    event OwnershipTransferred(uint256 indexed productId, address indexed from, address indexed to);
    event ProductStored(uint256 indexed productId, address indexed by, string location);
    event ProductDelivered(uint256 indexed productId, address indexed retailer);
    event ProductCertified(uint256 indexed productId, address indexed regulator, bytes32 certificateHash);
    event ProductRecalled(uint256 indexed productId, address indexed regulator, string reason);
    event SensorReadingRecorded(uint256 indexed productId, int256 temperature, bool inRange);
    event ConditionAlert(uint256 indexed productId, int256 temperature);
    event FlagCleared(uint256 indexed productId, address indexed regulator, string note);

    /// Admin onboards a stakeholder with a role.
    function registerParticipant(address account, bytes32 role, string calldata name) external;

    /// Producer registers a new product and gets its unique ID.
    /// minTemp/maxTemp set a safe temperature range (both 0 = not monitored).
    function registerProduct(
        string calldata name,
        string calldata batchId,
        string calldata origin,
        bytes32 metadataHash,
        int256 minTemp,
        int256 maxTemp
    ) external returns (uint256 productId);

    /// Current owner ships the product to a distributor or retailer.
    function shipProduct(uint256 productId, address to, string calldata location) external;

    /// Recipient confirms arrival and becomes the new owner.
    function receiveProduct(uint256 productId, string calldata location) external;

    /// Current owner logs that the product is in storage (warehouse, shelf...).
    function storeProduct(uint256 productId, string calldata location) external;

    /// Retailer records the final sale to a consumer.
    function deliverProduct(uint256 productId, string calldata location) external;

    /// Regulator certifies a product (certificate stored off-chain, hash on-chain).
    function certifyProduct(uint256 productId, bytes32 certificateHash) external;

    /// Regulator recalls a product; no further transfers allowed.
    function recallProduct(uint256 productId, string calldata reason) external;

    /// IoT oracle submits a temperature reading; out-of-range readings flag the product.
    function recordSensorReading(uint256 productId, int256 temperature) external;

    /// Regulator clears a sensor flag after reviewing the product.
    function clearFlag(uint256 productId, string calldata note) external;

    function getProduct(uint256 productId) external view returns (Product memory);
    function getHistory(uint256 productId) external view returns (Checkpoint[] memory);

    /// True if the product is certified, not recalled and not flagged.
    function verifyProduct(uint256 productId) external view returns (bool authentic);
}
