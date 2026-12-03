// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ISupplyChain} from "./interfaces/ISupplyChain.sol";

/// @title SupplyChain
/// @notice Records each product's journey on-chain with role-based access.
/// @dev Custody moves in two steps: the owner ships, and only the named
///      recipient can accept. Every step is logged and emitted as an event.
contract SupplyChain is ISupplyChain, AccessControl {
    bytes32 public constant PRODUCER_ROLE    = keccak256("PRODUCER_ROLE");
    bytes32 public constant DISTRIBUTOR_ROLE = keccak256("DISTRIBUTOR_ROLE");
    bytes32 public constant RETAILER_ROLE    = keccak256("RETAILER_ROLE");
    bytes32 public constant REGULATOR_ROLE   = keccak256("REGULATOR_ROLE");
    bytes32 public constant ORACLE_ROLE      = keccak256("ORACLE_ROLE");

    uint256 public productCount;
    mapping(uint256 => Product) private products;
    mapping(uint256 => Checkpoint[]) private history;
    mapping(address => string) public participantNames;
    mapping(bytes32 => bool) private batchUsed;          // keccak(producer, batchId)
    mapping(uint256 => int256) public lastTemperature;   // latest sensor reading per product

    error ProductNotFound(uint256 productId);
    error DuplicateBatch(string batchId);
    error NotOwner(uint256 productId, address caller);
    error NotPendingOwner(uint256 productId, address caller);
    error InvalidStatus(uint256 productId, Status current);
    error InvalidRecipient(address to);
    error InvalidTempRange(int256 minTemp, int256 maxTemp);
    error ProductFlagged(uint256 productId);

    modifier exists(uint256 productId) {
        if (productId == 0 || productId > productCount) revert ProductNotFound(productId);
        _;
    }

    modifier onlyOwnerOf(uint256 productId) {
        if (products[productId].currentOwner != msg.sender) revert NotOwner(productId, msg.sender);
        _;
    }

    /// The deployer is the admin.
    constructor() {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    // ---------------- Admin ----------------

    function registerParticipant(address account, bytes32 role, string calldata name)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        _grantRole(role, account);
        participantNames[account] = name;
        emit ParticipantRegistered(account, role, name);
    }

    // ---------------- Producer ----------------

    /// Creates the product record. The same producer can't reuse a batch ID.
    /// A safe temperature range (min < max) turns on sensor monitoring; 0/0 turns it off.
    function registerProduct(
        string calldata name,
        string calldata batchId,
        string calldata origin,
        bytes32 metadataHash,
        int256 minTemp,
        int256 maxTemp
    ) external onlyRole(PRODUCER_ROLE) returns (uint256 productId) {
        bytes32 key = keccak256(abi.encode(msg.sender, batchId));
        if (batchUsed[key]) revert DuplicateBatch(batchId);
        if ((minTemp != 0 || maxTemp != 0) && minTemp >= maxTemp) revert InvalidTempRange(minTemp, maxTemp);
        batchUsed[key] = true;

        productId = ++productCount;
        Product storage p = products[productId];
        p.id = productId;
        p.name = name;
        p.batchId = batchId;
        p.origin = origin;
        p.producer = msg.sender;
        p.currentOwner = msg.sender;
        p.status = Status.Created;
        p.metadataHash = metadataHash;
        p.createdAt = block.timestamp;
        p.minTemp = minTemp;
        p.maxTemp = maxTemp;

        _log(productId, Status.Created, origin);
        emit ProductRegistered(productId, msg.sender, batchId);
    }

    // ---------------- Custody transfer ----------------

    /// Step 1: the owner ships to a registered distributor or retailer.
    function shipProduct(uint256 productId, address to, string calldata location)
        external
        exists(productId)
        onlyOwnerOf(productId)
    {
        Product storage p = products[productId];
        if (p.status != Status.Created && p.status != Status.Received && p.status != Status.Stored)
            revert InvalidStatus(productId, p.status);
        if (p.flagged) revert ProductFlagged(productId);
        if (to == msg.sender || !(hasRole(DISTRIBUTOR_ROLE, to) || hasRole(RETAILER_ROLE, to)))
            revert InvalidRecipient(to);

        p.status = Status.InTransit;
        p.pendingOwner = to;
        _log(productId, Status.InTransit, location);
        emit ShipmentStarted(productId, msg.sender, to);
    }

    /// Step 2: only the named recipient can accept and become the owner.
    function receiveProduct(uint256 productId, string calldata location) external exists(productId) {
        Product storage p = products[productId];
        if (p.status != Status.InTransit) revert InvalidStatus(productId, p.status);
        if (p.pendingOwner != msg.sender) revert NotPendingOwner(productId, msg.sender);

        address from = p.currentOwner;
        p.currentOwner = msg.sender;
        p.pendingOwner = address(0);
        p.status = Status.Received;
        _log(productId, Status.Received, location);
        emit OwnershipTransferred(productId, from, msg.sender);
    }

    function storeProduct(uint256 productId, string calldata location)
        external
        exists(productId)
        onlyOwnerOf(productId)
    {
        Product storage p = products[productId];
        if (p.status != Status.Received && p.status != Status.Stored) revert InvalidStatus(productId, p.status);

        p.status = Status.Stored;
        _log(productId, Status.Stored, location);
        emit ProductStored(productId, msg.sender, location);
    }

    // ---------------- Retailer ----------------

    function deliverProduct(uint256 productId, string calldata location)
        external
        exists(productId)
        onlyOwnerOf(productId)
        onlyRole(RETAILER_ROLE)
    {
        Product storage p = products[productId];
        if (p.status != Status.Received && p.status != Status.Stored) revert InvalidStatus(productId, p.status);
        if (p.flagged) revert ProductFlagged(productId);

        p.status = Status.Delivered;
        _log(productId, Status.Delivered, location);
        emit ProductDelivered(productId, msg.sender);
    }

    // ---------------- Regulator ----------------

    function certifyProduct(uint256 productId, bytes32 certificateHash)
        external
        exists(productId)
        onlyRole(REGULATOR_ROLE)
    {
        Product storage p = products[productId];
        if (p.status == Status.Recalled) revert InvalidStatus(productId, p.status);

        p.certified = true;
        emit ProductCertified(productId, msg.sender, certificateHash);
    }

    /// Final state: blocks shipping, receiving and delivery from now on.
    function recallProduct(uint256 productId, string calldata reason)
        external
        exists(productId)
        onlyRole(REGULATOR_ROLE)
    {
        Product storage p = products[productId];
        if (p.status == Status.Recalled) revert InvalidStatus(productId, p.status);

        p.status = Status.Recalled;
        p.pendingOwner = address(0);
        _log(productId, Status.Recalled, reason);
        emit ProductRecalled(productId, msg.sender, reason);
    }

    /// Clears a sensor flag after review, so the product can move again.
    function clearFlag(uint256 productId, string calldata note)
        external
        exists(productId)
        onlyRole(REGULATOR_ROLE)
    {
        Product storage p = products[productId];
        if (!p.flagged) revert InvalidStatus(productId, p.status);

        p.flagged = false;
        emit FlagCleared(productId, msg.sender, note);
    }

    // ---------------- IoT oracle ----------------

    /// Stores the reading; one outside the product's safe range flags it,
    /// which blocks shipping and sale until a regulator clears the flag.
    function recordSensorReading(uint256 productId, int256 temperature)
        external
        exists(productId)
        onlyRole(ORACLE_ROLE)
    {
        Product storage p = products[productId];
        if (p.status == Status.Delivered || p.status == Status.Recalled) revert InvalidStatus(productId, p.status);

        bool monitored = p.minTemp < p.maxTemp;
        bool inRange = !monitored || (temperature >= p.minTemp && temperature <= p.maxTemp);
        lastTemperature[productId] = temperature;
        emit SensorReadingRecorded(productId, temperature, inRange);

        if (!inRange && !p.flagged) {
            p.flagged = true;
            emit ConditionAlert(productId, temperature);
        }
    }

    // ---------------- Views (anyone) ----------------

    function getProduct(uint256 productId) external view exists(productId) returns (Product memory) {
        return products[productId];
    }

    function getHistory(uint256 productId) external view exists(productId) returns (Checkpoint[] memory) {
        return history[productId];
    }

    function verifyProduct(uint256 productId) external view returns (bool) {
        if (productId == 0 || productId > productCount) return false;
        Product storage p = products[productId];
        return p.certified && !p.flagged && p.status != Status.Recalled;
    }

    function _log(uint256 productId, Status status, string memory location) private {
        history[productId].push(Checkpoint(status, msg.sender, location, block.timestamp));
    }
}
