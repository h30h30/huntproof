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

contract ShieldedTriggerOrders is ZamaMultiChainConfig {
    uint64 public constant PRICE_SCALE = 1_000_000; // 6 decimals
    uint64 public constant CHECK_TTL = 90;          // seconds before a pending check expires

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
        ebool isStopLoss;     // true = price <= trigger; false = take-profit (price >= trigger)
        OrderStatus status;
    }

    struct PendingCheck {
        uint64 checkId;
        uint64 snapshotPrice;
        uint64 expiresAt;
        bytes32 triggeredHandle;
        bool active;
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
        externalEbool encIsStopLoss,
        bytes calldata inputProof
    ) external returns (uint256 orderId) {
        euint64 requestedAmount = FHE.fromExternal(encAmount, inputProof);
        euint64 triggerPrice = FHE.fromExternal(encTriggerPrice, inputProof);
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

        FHE.allowThis(isStopLoss);
        FHE.allow(isStopLoss, msg.sender);

        orderId = nextOrderId++;
        orders[orderId] = Order({
            trader: msg.sender,
            amount: receivedAmount,
            triggerPrice: triggerPrice,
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

        uint64 currentPrice = oracle.getPrice();
        if (currentPrice == 0) revert InvalidPrice();

        euint64 encPrice = FHE.asEuint64(currentPrice);
        ebool hitStop = FHE.le(encPrice, order.triggerPrice);
        ebool hitTakeProfit = FHE.ge(encPrice, order.triggerPrice);
        ebool triggered = FHE.select(order.isStopLoss, hitStop, hitTakeProfit);

        FHE.allowThis(triggered);
        FHE.makePubliclyDecryptable(triggered);

        checkId = pending.checkId + 1;
        triggeredHandle = ebool.unwrap(triggered);
        uint64 expiresAt = uint64(block.timestamp + CHECK_TTL);

        pendingChecks[orderId] = PendingCheck({
            checkId: checkId,
            snapshotPrice: currentPrice,
            expiresAt: expiresAt,
            triggeredHandle: triggeredHandle,
            active: true
        });

        emit CheckRequested(orderId, checkId, currentPrice, triggeredHandle, expiresAt);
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

        FHE.allowTransient(payout, address(quoteToken));
        euint64 actualPaid = quoteToken.confidentialTransfer(order.trader, payout);

        ebool settled = FHE.eq(actualPaid, payout);
        euint64 refundBase = FHE.select(settled, FHE.asEuint64(0), order.amount);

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
