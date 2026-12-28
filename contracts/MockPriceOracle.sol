// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/**
 * @title MockPriceOracle
 * @notice Owner-locked price oracle intended strictly for unit tests and local development.
 *         Production and live testnet deployments should use ChainlinkPriceOracle.
 */
contract MockPriceOracle {
    address public immutable owner;
    uint64 public price; // 6 decimals: $600.00 = 600_000_000

    error NotOwner();
    error InvalidPrice();

    event PriceUpdated(uint64 oldPrice, uint64 newPrice, address indexed updatedBy);

    constructor(uint64 initialPrice) {
        if (initialPrice == 0) revert InvalidPrice();
        owner = msg.sender;
        price = initialPrice;
    }

    function setPrice(uint64 newPrice) external {
        if (msg.sender != owner) revert NotOwner();
        if (newPrice == 0) revert InvalidPrice();
        uint64 oldPrice = price;
        price = newPrice;
        emit PriceUpdated(oldPrice, newPrice, msg.sender);
    }

    function getPrice() external view returns (uint64) {
        return price;
    }
}
