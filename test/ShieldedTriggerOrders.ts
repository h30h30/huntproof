import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { decodeEventLog, type Address, type Hex } from 'viem';

const SCALE = 1_000_000n;

async function encryptOrderInputs(
  fhevm: any,
  contractAddress: Address,
  userAddress: Address,
  amount: bigint,
  triggerPrice: bigint,
  isStopLoss: boolean,
) {
  try {
    return await fhevm.client.encryptValues({
      values: [
        { type: 'uint64', value: amount },
        { type: 'uint64', value: triggerPrice },
        { type: 'bool', value: isStopLoss },
      ],
      contractAddress,
      userAddress,
    });
  } catch {
    return await fhevm.client.encryptValues({
      values: [
        { type: 'euint64', value: amount },
        { type: 'euint64', value: triggerPrice },
        { type: 'ebool', value: isStopLoss },
      ],
      contractAddress,
      userAddress,
    });
  }
}

async function getCheckRequestedEvent(publicClient: any, orders: any, txHash: Hex) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== orders.address.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({
        abi: orders.abi,
        data: log.data,
        topics: log.topics,
      }) as any;
      if (decoded.eventName === 'CheckRequested') {
        return decoded.args as {
          orderId: bigint;
          checkId: bigint;
          snapshotPrice: bigint;
          triggeredHandle: Hex;
          expiresAt: bigint;
        };
      }
    } catch {
      // ignore non-matching logs
    }
  }
  throw new Error('CheckRequested event not found');
}

void describe('ShieldedTriggerOrders', async function () {
  const connection = await network.create();
  const { fhevm, viem } = connection;
  const publicClient = await viem.getPublicClient();
  const testClient = await viem.getTestClient();
  const [owner, trader, hunter] = await viem.getWalletClients();

  async function deployFixture(vaultLiquidity = 100_000n * SCALE) {
    const oracle = await viem.deployContract('MockPriceOracle', [600n * SCALE]);
    const cBNB = await viem.deployContract('TestConfidentialToken', ['Confidential BNB', 'cBNB', '']);
    const cUSDC = await viem.deployContract('TestConfidentialToken', ['Confidential USDC', 'cUSDC', '']);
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

  void it('executes hidden stop-loss only after oracle crosses trigger and settles confidentially', async function () {
    const { oracle, cBNB, cUSDC, orders } = await deployFixture();

    const enc = await encryptOrderInputs(fhevm, orders.address, trader.account.address, 2n * SCALE, 550n * SCALE, true);
    await orders.write.createOrder(
      [enc.encryptedValues[0], enc.encryptedValues[1], enc.encryptedValues[2], enc.inputProof],
      { account: trader.account },
    );

    // 1) Oracle at $580 -> triggered false, stays OPEN (1)
    await oracle.write.setPrice([580n * SCALE], { account: hunter.account });
    const tx1 = await orders.write.checkOrder([1n], { account: hunter.account });
    const ev1 = await getCheckRequestedEvent(publicClient, orders, tx1);
    const dec1 = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: ev1.triggeredHandle });
    assert.equal(dec1.clearValue, false);

    await orders.write.finalizeCheck(
      [1n, ev1.checkId, dec1.clearValue, dec1.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );
    assert.equal((await orders.read.orders([1n]))[4], 1);

    // 2) Oracle drops to $540 -> triggered true, settles at $540
    await oracle.write.setPrice([540n * SCALE], { account: hunter.account });
    const tx2 = await orders.write.checkOrder([1n], { account: hunter.account });
    const ev2 = await getCheckRequestedEvent(publicClient, orders, tx2);
    const dec2 = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: ev2.triggeredHandle });
    assert.equal(dec2.clearValue, true);

    await orders.write.finalizeCheck(
      [1n, ev2.checkId, dec2.clearValue, dec2.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );
    assert.equal((await orders.read.orders([1n]))[4], 2);

    const clearUsdc = await fhevm.helpers.decryptUint64({
      euint64: await cUSDC.read.confidentialBalanceOf([trader.account.address]),
      contractAddress: cUSDC.address,
      userAddress: trader.account.address,
    });
    const clearBnb = await fhevm.helpers.decryptUint64({
      euint64: await cBNB.read.confidentialBalanceOf([trader.account.address]),
      contractAddress: cBNB.address,
      userAddress: trader.account.address,
    });
    assert.equal(clearUsdc, 1080n * SCALE);
    assert.equal(clearBnb, 8n * SCALE);
  });

  void it('settles at min(snapshotPrice, currentPrice) to eliminate free option against vault', async function () {
    const { oracle, cUSDC, orders } = await deployFixture();

    // Order #1: price drops further between check ($540) and finalize ($520) -> pays at $520
    const enc1 = await encryptOrderInputs(fhevm, orders.address, trader.account.address, 2n * SCALE, 550n * SCALE, true);
    await orders.write.createOrder(
      [enc1.encryptedValues[0], enc1.encryptedValues[1], enc1.encryptedValues[2], enc1.inputProof],
      { account: trader.account },
    );

    await oracle.write.setPrice([540n * SCALE], { account: hunter.account });
    const tx1 = await orders.write.checkOrder([1n], { account: hunter.account });
    const ev1 = await getCheckRequestedEvent(publicClient, orders, tx1);
    const dec1 = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: ev1.triggeredHandle });

    await oracle.write.setPrice([520n * SCALE], { account: hunter.account });
    await orders.write.finalizeCheck(
      [1n, ev1.checkId, dec1.clearValue, dec1.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    const usdcAfterDrop = await fhevm.helpers.decryptUint64({
      euint64: await cUSDC.read.confidentialBalanceOf([trader.account.address]),
      contractAddress: cUSDC.address,
      userAddress: trader.account.address,
    });
    assert.equal(usdcAfterDrop, 1040n * SCALE); // 2 * $520 (not $540)

    // Order #2: price rebounds between check ($540) and finalize ($575) -> still pays at $540
    const enc2 = await encryptOrderInputs(fhevm, orders.address, trader.account.address, 1n * SCALE, 550n * SCALE, true);
    await orders.write.createOrder(
      [enc2.encryptedValues[0], enc2.encryptedValues[1], enc2.encryptedValues[2], enc2.inputProof],
      { account: trader.account },
    );

    await oracle.write.setPrice([540n * SCALE], { account: hunter.account });
    const tx2 = await orders.write.checkOrder([2n], { account: hunter.account });
    const ev2 = await getCheckRequestedEvent(publicClient, orders, tx2);
    const dec2 = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: ev2.triggeredHandle });

    await oracle.write.setPrice([575n * SCALE], { account: hunter.account });
    await orders.write.finalizeCheck(
      [2n, ev2.checkId, dec2.clearValue, dec2.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    const usdcAfterRebound = await fhevm.helpers.decryptUint64({
      euint64: await cUSDC.read.confidentialBalanceOf([trader.account.address]),
      contractAddress: cUSDC.address,
      userAddress: trader.account.address,
    });
    assert.equal(usdcAfterRebound, (1040n + 540n) * SCALE); // +1 * $540 (not $575)
  });

  void it('supports hidden take-profit direction (price >= trigger)', async function () {
    const { oracle, cUSDC, orders } = await deployFixture();

    const enc = await encryptOrderInputs(fhevm, orders.address, trader.account.address, 1n * SCALE, 650n * SCALE, false);
    await orders.write.createOrder(
      [enc.encryptedValues[0], enc.encryptedValues[1], enc.encryptedValues[2], enc.inputProof],
      { account: trader.account },
    );

    await oracle.write.setPrice([660n * SCALE], { account: hunter.account });
    const tx = await orders.write.checkOrder([1n], { account: hunter.account });
    const ev = await getCheckRequestedEvent(publicClient, orders, tx);
    const dec = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: ev.triggeredHandle });
    assert.equal(dec.clearValue, true);

    await orders.write.finalizeCheck(
      [1n, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    const clearUsdc = await fhevm.helpers.decryptUint64({
      euint64: await cUSDC.read.confidentialBalanceOf([trader.account.address]),
      contractAddress: cUSDC.address,
      userAddress: trader.account.address,
    });
    assert.equal(clearUsdc, 660n * SCALE);
  });

  void it('blocks cancel during active check and unlocks cancel or overwrite after 90s TTL', async function () {
    const { oracle, cBNB, orders } = await deployFixture();

    const enc1 = await encryptOrderInputs(fhevm, orders.address, trader.account.address, 3n * SCALE, 550n * SCALE, true);
    await orders.write.createOrder(
      [enc1.encryptedValues[0], enc1.encryptedValues[1], enc1.encryptedValues[2], enc1.inputProof],
      { account: trader.account },
    );

    await orders.write.checkOrder([1n], { account: hunter.account });

    // Both concurrent check and cancel must revert while check is active
    await assert.rejects(orders.write.checkOrder([1n], { account: owner.account }));
    await assert.rejects(orders.write.cancelOrder([1n], { account: trader.account }));

    // Once 90s TTL expires, trader can cancel and reclaim full 10 cBNB
    await testClient.increaseTime({ seconds: 91 });
    await testClient.mine({ blocks: 1 });

    await orders.write.cancelOrder([1n], { account: trader.account });
    const balAfterCancel = await fhevm.helpers.decryptUint64({
      euint64: await cBNB.read.confidentialBalanceOf([trader.account.address]),
      contractAddress: cBNB.address,
      userAddress: trader.account.address,
    });
    assert.equal(balAfterCancel, 10n * SCALE);

    // Order #2: abandoned check expires after 90s TTL and another keeper overwrites it
    const enc2 = await encryptOrderInputs(fhevm, orders.address, trader.account.address, 1n * SCALE, 550n * SCALE, true);
    await orders.write.createOrder(
      [enc2.encryptedValues[0], enc2.encryptedValues[1], enc2.encryptedValues[2], enc2.inputProof],
      { account: trader.account },
    );

    await orders.write.checkOrder([2n], { account: hunter.account });
    await testClient.increaseTime({ seconds: 91 });
    await testClient.mine({ blocks: 1 });

    await oracle.write.setPrice([520n * SCALE], { account: owner.account });
    const tx = await orders.write.checkOrder([2n], { account: owner.account });
    const ev = await getCheckRequestedEvent(publicClient, orders, tx);
    assert.equal(ev.checkId, 2n);

    const dec = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: ev.triggeredHandle });
    assert.equal(dec.clearValue, true);

    await orders.write.finalizeCheck(
      [2n, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: owner.account },
    );
    assert.equal((await orders.read.orders([2n]))[4], 2);
  });

  void it('refunds cBNB automatically and marks order SETTLED if vault lacks cUSDC liquidity', async function () {
    const { oracle, cBNB, cUSDC, orders } = await deployFixture(0n);

    const enc = await encryptOrderInputs(fhevm, orders.address, trader.account.address, 4n * SCALE, 550n * SCALE, true);
    await orders.write.createOrder(
      [enc.encryptedValues[0], enc.encryptedValues[1], enc.encryptedValues[2], enc.inputProof],
      { account: trader.account },
    );

    await oracle.write.setPrice([500n * SCALE], { account: hunter.account });
    const tx = await orders.write.checkOrder([1n], { account: hunter.account });
    const ev = await getCheckRequestedEvent(publicClient, orders, tx);
    const dec = await fhevm.helpers.decryptPublicBoolWithSignatures({ ebool: ev.triggeredHandle });

    await orders.write.finalizeCheck(
      [1n, ev.checkId, dec.clearValue, dec.checkSignaturesArgs.decryptionProof],
      { account: hunter.account },
    );

    const orderState = await orders.read.orders([1n]);
    assert.equal(orderState[4], 2); // Marked SETTLED so vault balance never leaks via status branch

    const clearUsdc = await fhevm.helpers.decryptUint64({
      euint64: await cUSDC.read.confidentialBalanceOf([trader.account.address]),
      contractAddress: cUSDC.address,
      userAddress: trader.account.address,
    });
    const clearBnb = await fhevm.helpers.decryptUint64({
      euint64: await cBNB.read.confidentialBalanceOf([trader.account.address]),
      contractAddress: cBNB.address,
      userAddress: trader.account.address,
    });
    assert.equal(clearUsdc, 0n);
    assert.equal(clearBnb, 10n * SCALE);
  });
});
