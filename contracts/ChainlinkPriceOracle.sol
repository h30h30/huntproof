// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

interface AggregatorV3Interface {
    function decimals() external view returns (uint8);

    function description() external view returns (string memory);

    function latestRoundData()
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        );
}

/**
 * @title ChainlinkPriceOracle
 * @notice Read-only Chainlink AggregatorV3 adapter normalizing prices to 6-decimal uint64
 *         with strict round-completeness and staleness validation.
 */
contract ChainlinkPriceOracle {
    uint64 public constant PRICE_SCALE = 1_000_000;
    uint8 public constant TARGET_DECIMALS = 6;

    AggregatorV3Interface public immutable feed;
    uint8 public immutable feedDecimals;
    uint256 public immutable maxStaleAge;

    error InvalidFeed();
    error InvalidMaxStaleAge();
    error InvalidPrice();
    error StalePrice();
    error IncompleteRound();
    error PriceOverflow();

    constructor(address _feed, uint256 _maxStaleAge) {
        if (_feed == address(0)) revert InvalidFeed();
        if (_maxStaleAge == 0) revert InvalidMaxStaleAge();

        feed = AggregatorV3Interface(_feed);
        feedDecimals = feed.decimals();
        maxStaleAge = _maxStaleAge;
    }

    function getPrice() external view returns (uint64) {
        (uint64 price, , ) = _readNormalizedPrice();
        return price;
    }

    function getPriceWithMetadata()
        external
        view
        returns (uint64 price, uint256 updatedAt, uint80 roundId)
    {
        return _readNormalizedPrice();
    }

    function _readNormalizedPrice()
        internal
        view
        returns (uint64 price, uint256 updatedAt, uint80 roundId)
    {
        int256 answer;
        uint80 answeredInRound;
        (roundId, answer, , updatedAt, answeredInRound) = feed.latestRoundData();

        if (answer <= 0) revert InvalidPrice();
        if (updatedAt == 0 || updatedAt > block.timestamp) revert StalePrice();
        if (block.timestamp - updatedAt > maxStaleAge) revert StalePrice();
        if (answeredInRound < roundId) revert IncompleteRound();

        uint256 unsignedAnswer = uint256(answer);
        uint256 normalized;
        if (feedDecimals > TARGET_DECIMALS) {
            normalized = unsignedAnswer / (10 ** (feedDecimals - TARGET_DECIMALS));
        } else if (feedDecimals < TARGET_DECIMALS) {
            normalized = unsignedAnswer * (10 ** (TARGET_DECIMALS - feedDecimals));
        } else {
            normalized = unsignedAnswer;
        }

        if (normalized == 0) revert InvalidPrice();
        if (normalized > type(uint64).max) revert PriceOverflow();

        price = uint64(normalized);
    }
}
