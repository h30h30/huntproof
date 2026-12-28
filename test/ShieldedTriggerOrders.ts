import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { decodeEventLog, parseAbi, type Address, type Hex } from 'viem';

const SCALE = 1_000_000n;

const CHECK_REQUESTED_ABI = parseAbi([
  'event CheckRequested(uint256 indexed orderId, uint64 indexed checkId, uint64 snapshotPrice, bytes32 triggeredHandle, uint64 expiresAt)',
]);

interface CheckRequestedArgs {
  orderId: bigint;
  checkId: bigint;
  snapshotPrice: bigint;
  triggeredHandle: Hex;
  expiresAt: bigint;
}

interface EncryptClient {
  encryptValues(params: {
    values: readonly (
      | { type: 'uint64' | 'euint64'; value: bigint }
      | { type: 'bool' | 'ebool'; value: boolean }
    )[];
    contractAddress: Address;
    userAddress: Address;
  }): Promise<{
    encryptedValues: readonly Hex[];
    inputProof: Hex;
  }>;
}

interface ReceiptClient {
  waitForTransactionReceipt(params: { hash: Hex }): Promise<{
    logs: readonly {
      address: Address;
      data: Hex;
      topics: readonly Hex[];
    }[];
  }>;
}

async function encryptOrderInputs(
  client: EncryptClient,
  contractAddress: Address,
  userAddress: Address,
  amount: bigint,
  triggerPrice: bigint,
  limitPrice: bigint,
  isStopLoss: boolean,
) {
  try {
    return await client.encryptValues({
      values: [
        { type: 'uint64', value: amount },
        { type: 'uint64', value: triggerPrice },
        { type: 'uint64', value: limitPrice },
        { type: 'bool', value: isStopLoss },
      ],
      contractAddress,
      userAddress,
    });
  } catch {
    return await client.encryptValues({
      values: [
        { type: 'euint64', value: amount },
        { type: 'euint64', value: triggerPrice },
        { type: 'euint64', value: limitPrice },
        { type: 'ebool', value: isStopLoss },
      ],
      contractAddress,
      userAddress,
    });
  }
}

async function getCheckRequestedEvent(
  publicClient: ReceiptClient,
  ordersAddress: Address,
  txHash: Hex,
): Promise<CheckRequestedArgs> {
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== ordersAddress.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({
        abi: CHECK_REQUESTED_ABI,
        data: log.data,
        topics: [...log.topics] as [Hex, ...Hex[]],
      });
      return decoded.args;
    } catch {
      // Ignore unrelated logs
    }
  }
  throw new Error('CheckRequested event not found');
}

void describe('ShieldedTriggerOrders v3', async function () {
  const connection = await network.create();
  const { fhevm, viem } = connection;
  const publicClient = await viem.getPublicClient();
  const testClient = await viem.getTestClient();
  const [owner, trader, hunter, outsider] = await viem.getWalletClients();

  const encryptClient = fhevm.client as unknown as EncryptClient;

  async function deployFixture(vaultLiquidity = 100_000n * SCALE) {
    const oracle = await viem.deployContract('MockPriceOracle', [600n * SCALE]);
    const cBNB = await viem.deployContract('TestConfidentialToken', [
      'Confidential BNB',
      'cBNB',
      '',
    ]);
    const cUSDC = await viem.deployContract('TestConfidentialToken', [
      'Confidential USDC',
      'cUSDC',
      '',
    ]);
    const orders = await viem.deployContract('ShieldedTriggerOrders', [
      cBNB.address,
      cUSDC.address,
      oracle.address,
    ]);

    if (vaultLiquidity > 0n) {
      await cUSDC.write.faucetMint([orders.address, vaultLiquidity], { account: owner.account });
    }
    await cBNB.write.faucetMint([trader.account.address, 10n * SCALE], { account: owner.account });

    const block = await publicClient.getBlock();
    const expiry = Number(block.timestamp) + 86_400;
    await cBNB.write.setOperator([orders.address, expiry], { account: trader.account });

    return { oracle, cBNB, cUSDC, orders };
  }

  async function createShieldedOrder(
    orders: Awaited<ReturnType<typeof deployFixture>>['orders'],
    amount: bigint,
    triggerPrice: bigint,
    limitPrice: bigint,
    isStopLoss: boolean,
  ): Promise<bigint> {
    const enc = await encryptOrderInputs(
      encryptClient,
      orders.address,
      trader.account.address,
      amount,
      triggerPrice,
      limitPrice,
      isStopLoss,
    );
    await orders.write.createOrder(
      [
        enc.encryptedValues[0],
        enc.encryptedValues[1],
        enc.encryptedValues[2],
        enc.encryptedValues[3],
        enc.inputProof,
      ],
      { account: trader.account },
    );
    return (await orders.read.nextOrderId()) - 1n;
  }

  async function checkAndDecrypt(
    orders: Awaited<ReturnType<typeof deployFixture>>['orders'],
    orderId: bigint,
    caller: typeof hunter.account = hunter.account,
  ) {
    const checkTx = await orders.write.checkOrder([orderId], { account: caller });
    const ev = await getCheckRequestedEvent(publicClient, orders.address, checkTx);
    const dec = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: ev.triggeredHandle });
    return { ev, dec };
  }

  async function decryptBalance(
    token: Awaited<ReturnType<typeof deployFixture>>['cBNB'],
    user: Address,
  ): Promise<bigint> {
    return await fhevm.helpers.decryptUint64({
      euint64: await token.read.confidentialBalanceOf([user]),
      contractAddress: token.address,
      userAddress: user,
    });
  }

  void it('executes hidden market stop-loss (limitPrice = 0) only after crossing trigger', async function () {
    const { oracle, cBNB, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 2n * SCALE, 550n * SCALE, 0n, true);

    await oracle.write.setPrice([580n * SCALE], { account: owner.account });
    const r1 = await checkAndDecrypt(orders, orderId);
    assert.equal(r1.dec.clearValue, false);
    await orders.write.finalizeCheck(
      [orderId, r1.ev.checkId, r1.dec.clearValue, r1.dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );
    assert.equal((await orders.read.orders([orderId]))[5], 1);

    await testClient.increaseTime({ seconds: 61 });
    await testClient.mine({ blocks: 1 });

    await oracle.write.setPrice([540n * SCALE], { account: owner.account });
    const r2 = await checkAndDecrypt(orders, orderId);
    assert.equal(r2.dec.clearValue, true);
    await orders.write.finalizeCheck(
      [orderId, r2.ev.checkId, r2.dec.clearValue, r2.dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    assert.equal((await orders.read.orders([orderId]))[5], 2);
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 1080n * SCALE);
    assert.equal(await decryptBalance(cBNB, trader.account.address), 8n * SCALE);
  });

  void it('supports market stop-loss execution at exact trigger boundary', async function () {
    const { oracle, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 1n * SCALE, 550n * SCALE, 0n, true);

    await oracle.write.setPrice([550n * SCALE], { account: owner.account });
    const { ev, dec } = await checkAndDecrypt(orders, orderId);
    assert.equal(dec.clearValue, true);

    await orders.write.finalizeCheck(
      [orderId, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );
    assert.equal((await orders.read.orders([orderId]))[5], 2);
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 550n * SCALE);
  });

  void it('scam-wick protection: does not trigger stop-limit below limitPrice, then fills on recovery', async function () {
    const { oracle, cBNB, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(
      orders,
      2n * SCALE,
      550n * SCALE,
      520n * SCALE,
      true,
    );

    // Flash crash below $520 floor -> must stay OPEN
    await oracle.write.setPrice([460n * SCALE], { account: owner.account });
    const r1 = await checkAndDecrypt(orders, orderId);
    assert.equal(r1.dec.clearValue, false);
    await orders.write.finalizeCheck(
      [orderId, r1.ev.checkId, r1.dec.clearValue, r1.dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );
    assert.equal((await orders.read.orders([orderId]))[5], 1);

    await testClient.increaseTime({ seconds: 61 });
    await testClient.mine({ blocks: 1 });

    // Recovery into [520, 550] -> fills at $535
    await oracle.write.setPrice([535n * SCALE], { account: owner.account });
    const r2 = await checkAndDecrypt(orders, orderId);
    assert.equal(r2.dec.clearValue, true);
    await orders.write.finalizeCheck(
      [orderId, r2.ev.checkId, r2.dec.clearValue, r2.dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    assert.equal((await orders.read.orders([orderId]))[5], 2);
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 1070n * SCALE);
    assert.equal(await decryptBalance(cBNB, trader.account.address), 8n * SCALE);
  });

  void it('scam-wick protection: triggers stop-limit at exact limitPrice boundary', async function () {
    const { oracle, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(
      orders,
      1n * SCALE,
      550n * SCALE,
      520n * SCALE,
      true,
    );

    await oracle.write.setPrice([520n * SCALE], { account: owner.account });
    const { ev, dec } = await checkAndDecrypt(orders, orderId);
    assert.equal(dec.clearValue, true);

    await orders.write.finalizeCheck(
      [orderId, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );
    assert.equal((await orders.read.orders([orderId]))[5], 2);
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 520n * SCALE);
  });

  void it('refunds cBNB branchlessly if flash-crash breaks limitPrice during 90s decrypt window', async function () {
    const { oracle, cBNB, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(
      orders,
      3n * SCALE,
      550n * SCALE,
      520n * SCALE,
      true,
    );

    // Trigger valid at check time ($530)
    await oracle.write.setPrice([530n * SCALE], { account: owner.account });
    const { ev, dec } = await checkAndDecrypt(orders, orderId);
    assert.equal(dec.clearValue, true);

    // Flash crash below $520 floor before finalizeCheck lands
    await oracle.write.setPrice([490n * SCALE], { account: owner.account });
    await orders.write.finalizeCheck(
      [orderId, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    // Order closes as SETTLED without reverting or leaking limitPrice; trader gets full cBNB back
    assert.equal((await orders.read.orders([orderId]))[5], 2);
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 0n);
    assert.equal(await decryptBalance(cBNB, trader.account.address), 10n * SCALE);
  });

  void it('still settles stop-limit if price drops exactly onto limitPrice during decrypt window', async function () {
    const { oracle, cBNB, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(
      orders,
      2n * SCALE,
      550n * SCALE,
      520n * SCALE,
      true,
    );

    await oracle.write.setPrice([540n * SCALE], { account: owner.account });
    const { ev, dec } = await checkAndDecrypt(orders, orderId);
    assert.equal(dec.clearValue, true);

    await oracle.write.setPrice([520n * SCALE], { account: owner.account });
    await orders.write.finalizeCheck(
      [orderId, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    assert.equal((await orders.read.orders([orderId]))[5], 2);
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 1040n * SCALE);
    assert.equal(await decryptBalance(cBNB, trader.account.address), 8n * SCALE);
  });

  void it('supports hidden take-profit direction (limitPrice = 0)', async function () {
    const { oracle, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 1n * SCALE, 650n * SCALE, 0n, false);

    await oracle.write.setPrice([620n * SCALE], { account: owner.account });
    const miss = await checkAndDecrypt(orders, orderId);
    assert.equal(miss.dec.clearValue, false);
    await orders.write.finalizeCheck(
      [orderId, miss.ev.checkId, miss.dec.clearValue, miss.dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    await testClient.increaseTime({ seconds: 61 });
    await testClient.mine({ blocks: 1 });

    await oracle.write.setPrice([660n * SCALE], { account: owner.account });
    const hit = await checkAndDecrypt(orders, orderId);
    assert.equal(hit.dec.clearValue, true);
    await orders.write.finalizeCheck(
      [orderId, hit.ev.checkId, hit.dec.clearValue, hit.dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 660n * SCALE);
  });

  void it('supports hidden take-profit with non-zero limitPrice floor', async function () {
    const { oracle, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(
      orders,
      1n * SCALE,
      650n * SCALE,
      640n * SCALE,
      false,
    );

    await oracle.write.setPrice([665n * SCALE], { account: owner.account });
    const hit = await checkAndDecrypt(orders, orderId);
    assert.equal(hit.dec.clearValue, true);
    await orders.write.finalizeCheck(
      [orderId, hit.ev.checkId, hit.dec.clearValue, hit.dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 665n * SCALE);
  });

  void it('settles stop-loss at min(snapshotPrice, currentPrice) on further drop', async function () {
    const { oracle, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 2n * SCALE, 550n * SCALE, 0n, true);

    await oracle.write.setPrice([540n * SCALE], { account: owner.account });
    const { ev, dec } = await checkAndDecrypt(orders, orderId);

    await oracle.write.setPrice([520n * SCALE], { account: owner.account });
    await orders.write.finalizeCheck(
      [orderId, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    assert.equal(await decryptBalance(cUSDC, trader.account.address), 1040n * SCALE);
  });

  void it('settles stop-loss at min(snapshotPrice, currentPrice) on rebound', async function () {
    const { oracle, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 1n * SCALE, 550n * SCALE, 0n, true);

    await oracle.write.setPrice([540n * SCALE], { account: owner.account });
    const { ev, dec } = await checkAndDecrypt(orders, orderId);

    await oracle.write.setPrice([575n * SCALE], { account: owner.account });
    await orders.write.finalizeCheck(
      [orderId, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    assert.equal(await decryptBalance(cUSDC, trader.account.address), 540n * SCALE);
  });

  void it('settles take-profit at min(snapshotPrice, currentPrice) on both rebound and drop', async function () {
    const { oracle, cUSDC, orders } = await deployFixture();

    const order1 = await createShieldedOrder(orders, 1n * SCALE, 650n * SCALE, 0n, false);
    await oracle.write.setPrice([660n * SCALE], { account: owner.account });
    const r1 = await checkAndDecrypt(orders, order1);
    await oracle.write.setPrice([690n * SCALE], { account: owner.account });
    await orders.write.finalizeCheck(
      [order1, r1.ev.checkId, r1.dec.clearValue, r1.dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 660n * SCALE);

    const order2 = await createShieldedOrder(orders, 1n * SCALE, 650n * SCALE, 0n, false);
    await oracle.write.setPrice([670n * SCALE], { account: owner.account });
    const r2 = await checkAndDecrypt(orders, order2);
    await oracle.write.setPrice([630n * SCALE], { account: owner.account });
    await orders.write.finalizeCheck(
      [order2, r2.ev.checkId, r2.dec.clearValue, r2.dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );
    assert.equal(await decryptBalance(cUSDC, trader.account.address), (660n + 630n) * SCALE);
  });

  void it('blocks cancelOrder and concurrent checkOrder during active non-expired check', async function () {
    const { orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 3n * SCALE, 550n * SCALE, 0n, true);

    await orders.write.checkOrder([orderId], { account: hunter.account });
    await assert.rejects(orders.write.checkOrder([orderId], { account: outsider.account }), /CheckStillActive/);
    await assert.rejects(orders.write.cancelOrder([orderId], { account: trader.account }), /CheckStillActive/);
  });

  void it('enforces 60s CHECK_COOLDOWN for non-traders after a finalized false check', async function () {
    const { oracle, orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 2n * SCALE, 550n * SCALE, 0n, true);

    await oracle.write.setPrice([590n * SCALE], { account: owner.account });
    const { ev, dec } = await checkAndDecrypt(orders, orderId);
    assert.equal(dec.clearValue, false);
    await orders.write.finalizeCheck(
      [orderId, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    const pendingState = await orders.read.pendingChecks([orderId]);
    assert.equal(pendingState[4], false);
    assert.ok(pendingState[5] > 0n); // cooldownUntil populated

    // Non-trader blocked during 60s cooldown
    await assert.rejects(
      orders.write.checkOrder([orderId], { account: hunter.account }),
      /CheckCooldownActive/,
    );
    await assert.rejects(
      orders.write.checkOrder([orderId], { account: outsider.account }),
      /CheckCooldownActive/,
    );

    // After 60s elapses, outsider can check again
    await testClient.increaseTime({ seconds: 61 });
    await testClient.mine({ blocks: 1 });
    const txAfter = await orders.write.checkOrder([orderId], { account: outsider.account });
    const evAfter = await getCheckRequestedEvent(publicClient, orders.address, txAfter);
    assert.equal(evAfter.checkId, 2n);
  });

  void it('enforces 60s CHECK_COOLDOWN for non-traders after an expired unfinalized check', async function () {
    const { orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 2n * SCALE, 550n * SCALE, 0n, true);

    await orders.write.checkOrder([orderId], { account: hunter.account });

    // Advance past 90s TTL but still within +60s cooldown window
    await testClient.increaseTime({ seconds: 95 });
    await testClient.mine({ blocks: 1 });

    await assert.rejects(
      orders.write.checkOrder([orderId], { account: hunter.account }),
      /CheckCooldownActive/,
    );
    await assert.rejects(
      orders.write.checkOrder([orderId], { account: outsider.account }),
      /CheckCooldownActive/,
    );

    // After full TTL + cooldown (90 + 60 = 150s), outsider can overwrite check
    await testClient.increaseTime({ seconds: 60 });
    await testClient.mine({ blocks: 1 });

    const tx = await orders.write.checkOrder([orderId], { account: outsider.account });
    const ev = await getCheckRequestedEvent(publicClient, orders.address, tx);
    assert.equal(ev.checkId, 2n);
  });

  void it('guarantees trader can cancel during 60s cooldown after a finalized false check', async function () {
    const { oracle, cBNB, orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 4n * SCALE, 550n * SCALE, 0n, true);

    await oracle.write.setPrice([590n * SCALE], { account: owner.account });
    const { ev, dec } = await checkAndDecrypt(orders, orderId);
    await orders.write.finalizeCheck(
      [orderId, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    // Outsider cannot grief-lock the order
    await assert.rejects(
      orders.write.checkOrder([orderId], { account: hunter.account }),
      /CheckCooldownActive/,
    );

    await orders.write.cancelOrder([orderId], { account: trader.account });
    assert.equal((await orders.read.orders([orderId]))[5], 3);
    assert.equal(await decryptBalance(cBNB, trader.account.address), 10n * SCALE);
  });

  void it('guarantees trader can cancel during 60s cooldown after an expired check', async function () {
    const { cBNB, orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 3n * SCALE, 550n * SCALE, 0n, true);

    await orders.write.checkOrder([orderId], { account: hunter.account });
    await testClient.increaseTime({ seconds: 95 });
    await testClient.mine({ blocks: 1 });

    await assert.rejects(
      orders.write.checkOrder([orderId], { account: hunter.account }),
      /CheckCooldownActive/,
    );

    await orders.write.cancelOrder([orderId], { account: trader.account });
    assert.equal((await orders.read.orders([orderId]))[5], 3);
    assert.equal(await decryptBalance(cBNB, trader.account.address), 10n * SCALE);
  });

  void it('allows trader to bypass CHECK_COOLDOWN for their own checkOrder calls', async function () {
    const { oracle, orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 1n * SCALE, 550n * SCALE, 0n, true);

    await oracle.write.setPrice([590n * SCALE], { account: owner.account });
    const r1 = await checkAndDecrypt(orders, orderId, hunter.account);
    await orders.write.finalizeCheck(
      [orderId, r1.ev.checkId, r1.dec.clearValue, r1.dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    // Trader bypasses cooldown immediately
    const tx2 = await orders.write.checkOrder([orderId], { account: trader.account });
    const ev2 = await getCheckRequestedEvent(publicClient, orders.address, tx2);
    assert.equal(ev2.checkId, 2n);

    // Expire check #2, trader bypasses expired cooldown too
    await testClient.increaseTime({ seconds: 95 });
    await testClient.mine({ blocks: 1 });
    const tx3 = await orders.write.checkOrder([orderId], { account: trader.account });
    const ev3 = await getCheckRequestedEvent(publicClient, orders.address, tx3);
    assert.equal(ev3.checkId, 3n);
  });

  void it('rejects finalizeCheck after CHECK_TTL expiry and allows post-cooldown recovery', async function () {
    const { oracle, cUSDC, orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 1n * SCALE, 550n * SCALE, 0n, true);

    await oracle.write.setPrice([540n * SCALE], { account: owner.account });
    const { ev, dec } = await checkAndDecrypt(orders, orderId);

    await testClient.increaseTime({ seconds: 91 });
    await testClient.mine({ blocks: 1 });

    await assert.rejects(
      orders.write.finalizeCheck(
        [orderId, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
        { account: hunter.account },
      ),
      /CheckExpired/,
    );

    await testClient.increaseTime({ seconds: 60 });
    await testClient.mine({ blocks: 1 });

    const recovered = await checkAndDecrypt(orders, orderId, outsider.account);
    await orders.write.finalizeCheck(
      [
        orderId,
        recovered.ev.checkId,
        recovered.dec.clearValue,
        recovered.dec.checkSignaturesArgs.decryptionProof,
      ],
      { account: outsider.account },
    );
    assert.equal((await orders.read.orders([orderId]))[5], 2);
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 540n * SCALE);
  });

  void it('refunds cBNB branchlessly and marks SETTLED when vault lacks cUSDC liquidity', async function () {
    const { oracle, cBNB, cUSDC, orders } = await deployFixture(0n);
    const orderId = await createShieldedOrder(orders, 4n * SCALE, 550n * SCALE, 0n, true);

    await oracle.write.setPrice([500n * SCALE], { account: owner.account });
    const { ev, dec } = await checkAndDecrypt(orders, orderId);

    await orders.write.finalizeCheck(
      [orderId, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    assert.equal((await orders.read.orders([orderId]))[5], 2);
    assert.equal(await decryptBalance(cUSDC, trader.account.address), 0n);
    assert.equal(await decryptBalance(cBNB, trader.account.address), 10n * SCALE);
  });

  void it('rejects unauthorized cancelOrder and operations on non-open orders', async function () {
    const { orders } = await deployFixture();
    const orderId = await createShieldedOrder(orders, 1n * SCALE, 550n * SCALE, 0n, true);

    await assert.rejects(
      orders.write.cancelOrder([orderId], { account: hunter.account }),
      /NotTrader/,
    );

    await orders.write.cancelOrder([orderId], { account: trader.account });
    assert.equal((await orders.read.orders([orderId]))[5], 3);

    await assert.rejects(
      orders.write.cancelOrder([orderId], { account: trader.account }),
      /OrderNotOpen/,
    );
    await assert.rejects(
      orders.write.checkOrder([orderId], { account: hunter.account }),
      /OrderNotOpen/,
    );
  });
});
