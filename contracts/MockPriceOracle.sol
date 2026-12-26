// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

contract MockPriceOracle {
    uint64 public price; // 6 decimals: $600.00 = 600_000_000

    event PriceUpdated(uint64 oldPrice, uint64 newPrice, address indexed updatedBy);

    constructor(uint64 initialPrice) {
        require(initialPrice > 0, "Invalid initial price");
        price = initialPrice;
    }

    function setPrice(uint64 newPrice) external {
        require(newPrice > 0, "Invalid price");
        uint64 oldPrice = price;
        price = newPrice;
        emit PriceUpdated(oldPrice, newPrice, msg.sender);
    }

    function getPrice() external view returns (uint64) {
        return price;
    }
}
