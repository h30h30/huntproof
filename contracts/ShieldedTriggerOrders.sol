// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, euint128, ebool, externalEuint64, externalEbool} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

interface IPriceOracle {
    function getPrice() external view returns (uint64);
}

interface IERC7984Minimal {
    function confidentialTransferFrom(
        address from,
        address to,
        euint64 amount
    ) external returns (euint64 transferred);

    function confidentialTransfer(
        address to,
        euint64 amount
    ) external returns (euint64 transferred);
}

/**
 * @title ShieldedTriggerOrders (v3)
 * @notice Confidential Stop-Loss, Take-Profit, and Stop-Limit trigger orders
 *         built on Zama FHEVM and ERC-7984.
 */
contract ShieldedTriggerOrders is ZamaMultiChainConfig {
    uint64 public constant PRICE_SCALE = 1_000_000; // 6 decimals
    uint64 public constant CHECK_TTL = 90;          // seconds before a pending check expires
    uint64 public constant CHECK_COOLDOWN = 60;     // guaranteed trader cancel/re-check window

    enum OrderStatus {
        NONE,
        OPEN,
        SETTLED,
        CANCELLED
    }

    struct Order {
        address trader;
        euint64 amount;       // Encrypted baseToken amount (6 decimals)
        euint64 triggerPrice; // Encrypted trigger price (6 decimals)
        euint64 limitPrice;   // Encrypted minimum execution floor (0 = market fill)
        ebool isStopLoss;     // true = price <= trigger; false = take-profit (price >= trigger)
        OrderStatus status;
    }

    struct PendingCheck {
        uint64 checkId;
        uint64 snapshotPrice;
        uint64 expiresAt;
        bytes32 triggeredHandle;
        bool active;
        uint64 cooldownUntil;
    }

    IERC7984Minimal public immutable baseToken;
    IERC7984Minimal public immutable quoteToken;
    IPriceOracle public immutable oracle;
    address public owner;

    uint256 public nextOrderId = 1;
    mapping(uint256 => Order) public orders;
    mapping(uint256 => PendingCheck) public pendingChecks;

    event OrderCreated(uint256 indexed orderId, address indexed trader);
    event OrderCancelled(uint256 indexed orderId, address indexed trader);
    event CheckRequested(
        uint256 indexed orderId,
        uint64 indexed checkId,
        uint64 snapshotPrice,
        bytes32 triggeredHandle,
        uint64 expiresAt
    );
    event CheckEvaluated(
        uint256 indexed orderId,
        uint64 indexed checkId,
        uint64 snapshotPrice,
        bool triggered
    );
    event OrderSettled(
        uint256 indexed orderId,
        uint64 indexed checkId,
        uint64 executionPrice
    );

    error NotTrader();
    error NotOwner();
    error OrderNotOpen();
    error CheckStillActive();
    error CheckCooldownActive();
    error InvalidCheck();
    error CheckExpired();
    error InvalidPrice();

    constructor(address _baseToken, address _quoteToken, address _oracle) {
        baseToken = IERC7984Minimal(_baseToken);
        quoteToken = IERC7984Minimal(_quoteToken);
        oracle = IPriceOracle(_oracle);
        owner = msg.sender;
    }

    function createOrder(
        externalEuint64 encAmount,
        externalEuint64 encTriggerPrice,
        externalEuint64 encLimitPrice,
        externalEbool encIsStopLoss,
        bytes calldata inputProof
    ) external returns (uint256 orderId) {
        euint64 requestedAmount = FHE.fromExternal(encAmount, inputProof);
        euint64 triggerPrice = FHE.fromExternal(encTriggerPrice, inputProof);
        euint64 limitPrice = FHE.fromExternal(encLimitPrice, inputProof);
        ebool isStopLoss = FHE.fromExternal(encIsStopLoss, inputProof);

        FHE.allowTransient(requestedAmount, address(baseToken));
        euint64 receivedAmount = baseToken.confidentialTransferFrom(
            msg.sender,
            address(this),
            requestedAmount
        );

        FHE.allowThis(receivedAmount);
        FHE.allow(receivedAmount, msg.sender);

        FHE.allowThis(triggerPrice);
        FHE.allow(triggerPrice, msg.sender);

        FHE.allowThis(limitPrice);
        FHE.allow(limitPrice, msg.sender);

        FHE.allowThis(isStopLoss);
        FHE.allow(isStopLoss, msg.sender);

        orderId = nextOrderId++;
        orders[orderId] = Order({
            trader: msg.sender,
            amount: receivedAmount,
            triggerPrice: triggerPrice,
            limitPrice: limitPrice,
            isStopLoss: isStopLoss,
            status: OrderStatus.OPEN
        });

        emit OrderCreated(orderId, msg.sender);
    }

    function checkOrder(uint256 orderId) external returns (uint64 checkId, bytes32 triggeredHandle) {
        Order storage order = orders[orderId];
        if (order.status != OrderStatus.OPEN) revert OrderNotOpen();

        PendingCheck storage pending = pendingChecks[orderId];
        if (pending.active && block.timestamp < pending.expiresAt) {
            revert CheckStillActive();
        }
        if (
            pending.active &&
            block.timestamp >= pending.expiresAt &&
            msg.sender != order.trader &&
            block.timestamp < pending.expiresAt + CHECK_COOLDOWN
        ) {
            revert CheckCooldownActive();
        }
        if (
            !pending.active &&
            msg.sender != order.trader &&
            block.timestamp < pending.cooldownUntil
        ) {
            revert CheckCooldownActive();
        }

        uint64 currentPrice = oracle.getPrice();
        if (currentPrice == 0) revert InvalidPrice();

        ebool triggered = _evaluateTrigger(order, currentPrice);
        FHE.allowThis(triggered);
        FHE.makePubliclyDecryptable(triggered);

        checkId = pending.checkId + 1;
        triggeredHandle = ebool.unwrap(triggered);
        uint64 expiresAt = uint64(block.timestamp + CHECK_TTL);

        pending.checkId = checkId;
        pending.snapshotPrice = currentPrice;
        pending.expiresAt = expiresAt;
        pending.triggeredHandle = triggeredHandle;
        pending.active = true;
        pending.cooldownUntil = 0;

        emit CheckRequested(orderId, checkId, currentPrice, triggeredHandle, expiresAt);
    }

    function _evaluateTrigger(Order storage order, uint64 currentPrice) internal returns (ebool) {
        euint64 encPrice = FHE.asEuint64(currentPrice);
        ebool hitStop = FHE.le(encPrice, order.triggerPrice);
        ebool hitTakeProfit = FHE.ge(encPrice, order.triggerPrice);
        ebool hitTrigger = FHE.select(order.isStopLoss, hitStop, hitTakeProfit);
        ebool noLimit = FHE.eq(order.limitPrice, FHE.asEuint64(0));
        ebool withinLimit = FHE.or(noLimit, FHE.ge(encPrice, order.limitPrice));
        return FHE.and(hitTrigger, withinLimit);
    }

    function finalizeCheck(
        uint256 orderId,
        uint64 checkId,
        bool cleartextTriggered,
        bytes calldata decryptionProof
    ) external {
        Order storage order = orders[orderId];
        if (order.status != OrderStatus.OPEN) revert OrderNotOpen();

        PendingCheck storage pending = pendingChecks[orderId];
        if (!pending.active || pending.checkId != checkId) revert InvalidCheck();
        if (block.timestamp >= pending.expiresAt) revert CheckExpired();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = pending.triggeredHandle;
        FHE.checkSignatures(handles, abi.encode(cleartextTriggered), decryptionProof);

        uint64 snapshotPrice = pending.snapshotPrice;
        pending.active = false;

        emit CheckEvaluated(orderId, checkId, snapshotPrice, cleartextTriggered);

        if (!cleartextTriggered) {
            pending.cooldownUntil = uint64(block.timestamp + CHECK_COOLDOWN);
            return;
        }

        uint64 currentPrice = oracle.getPrice();
        if (currentPrice == 0) revert InvalidPrice();
        uint64 execPrice = currentPrice < snapshotPrice ? currentPrice : snapshotPrice;

        order.status = OrderStatus.SETTLED;
        _settleOrder(order, execPrice);

        emit OrderSettled(orderId, checkId, execPrice);
    }

    function _settleOrder(Order storage order, uint64 execPrice) internal {
        euint128 gross128 = FHE.mul(FHE.asEuint128(order.amount), uint128(execPrice));
        euint64 payout = FHE.asEuint64(FHE.div(gross128, uint128(PRICE_SCALE)));

        ebool noLimit = FHE.eq(order.limitPrice, FHE.asEuint64(0));
        ebool withinLimit = FHE.or(noLimit, FHE.ge(FHE.asEuint64(execPrice), order.limitPrice));
        euint64 transferPayout = FHE.select(withinLimit, payout, FHE.asEuint64(0));

        FHE.allowTransient(transferPayout, address(quoteToken));
        euint64 actualPaid = quoteToken.confidentialTransfer(order.trader, transferPayout);

        ebool paidInFull = FHE.and(withinLimit, FHE.eq(actualPaid, payout));
        euint64 refundBase = FHE.select(paidInFull, FHE.asEuint64(0), order.amount);

        FHE.allowTransient(refundBase, address(baseToken));
        baseToken.confidentialTransfer(order.trader, refundBase);
    }

    function cancelOrder(uint256 orderId) external {
        Order storage order = orders[orderId];
        if (msg.sender != order.trader) revert NotTrader();
        if (order.status != OrderStatus.OPEN) revert OrderNotOpen();

        PendingCheck storage pending = pendingChecks[orderId];
        if (pending.active && block.timestamp < pending.expiresAt) {
            revert CheckStillActive();
        }

        order.status = OrderStatus.CANCELLED;
        pending.active = false;
        pending.cooldownUntil = 0;

        FHE.allowTransient(order.amount, address(baseToken));
        baseToken.confidentialTransfer(order.trader, order.amount);

        emit OrderCancelled(orderId, msg.sender);
    }

    function depositLiquidity(
        externalEuint64 encAmount,
        bytes calldata inputProof
    ) external {
        if (msg.sender != owner) revert NotOwner();
        euint64 amount = FHE.fromExternal(encAmount, inputProof);
        FHE.allowTransient(amount, address(quoteToken));
        quoteToken.confidentialTransferFrom(msg.sender, address(this), amount);
    }
}
