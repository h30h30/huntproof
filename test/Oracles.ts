import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';

const SCALE = 1_000_000n;
const EIGHT_DEC = 100_000_000n;

void describe('Price Oracles (MockPriceOracle & ChainlinkPriceOracle)', async function () {
  const connection = await network.create();
  const { viem } = connection;
  const publicClient = await viem.getPublicClient();
  const testClient = await viem.getTestClient();
  const [owner, outsider] = await viem.getWalletClients();

  void it('MockPriceOracle stores initial price and immutable owner', async function () {
    const oracle = await viem.deployContract('MockPriceOracle', [460n * SCALE]);
    assert.equal(await oracle.read.getPrice(), 460n * SCALE);
    assert.equal((await oracle.read.owner()).toLowerCase(), owner.account.address.toLowerCase());
  });

  void it('MockPriceOracle allows owner to update price', async function () {
    const oracle = await viem.deployContract('MockPriceOracle', [460n * SCALE]);
    await oracle.write.setPrice([512n * SCALE], { account: owner.account });
    assert.equal(await oracle.read.getPrice(), 512n * SCALE);
  });

  void it('MockPriceOracle rejects setPrice from non-owner with NotOwner', async function () {
    const oracle = await viem.deployContract('MockPriceOracle', [460n * SCALE]);
    await assert.rejects(
      oracle.write.setPrice([420n * SCALE], { account: outsider.account }),
      /NotOwner/,
    );
    assert.equal(await oracle.read.getPrice(), 460n * SCALE);
  });

  void it('MockPriceOracle rejects zero initial and updated prices with InvalidPrice', async function () {
    await assert.rejects(viem.deployContract('MockPriceOracle', [0n]), /InvalidPrice/);
    const oracle = await viem.deployContract('MockPriceOracle', [460n * SCALE]);
    await assert.rejects(
      oracle.write.setPrice([0n], { account: owner.account }),
      /InvalidPrice/,
    );
  });

  void it('ChainlinkPriceOracle converts 8-decimal feed accurately to 6-decimal uint64', async function () {
    const feed = await viem.deployContract('MockAggregatorV3', [
      8,
      'BNB / USD',
      458n * EIGHT_DEC + 75_394_010n, // $458.75394010
    ]);
    const oracle = await viem.deployContract('ChainlinkPriceOracle', [feed.address, 3600n]);
    const price = await oracle.read.getPrice();
    assert.equal(price, 458_753_940n);
  });

  void it('ChainlinkPriceOracle scales 4-decimal feed up and 6-decimal feed identically', async function () {
    const feed4 = await viem.deployContract('MockAggregatorV3', [4, 'BNB / USD', 4587500n]); // $458.7500
    const oracle4 = await viem.deployContract('ChainlinkPriceOracle', [feed4.address, 3600n]);
    assert.equal(await oracle4.read.getPrice(), 458_750_000n);

    const feed6 = await viem.deployContract('MockAggregatorV3', [6, 'BNB / USD', 458_751_234n]);
    const oracle6 = await viem.deployContract('ChainlinkPriceOracle', [feed6.address, 3600n]);
    assert.equal(await oracle6.read.getPrice(), 458_751_234n);
  });

  void it('ChainlinkPriceOracle scales 18-decimal feed down and exposes metadata', async function () {
    const answer18 = 460n * 10n ** 18n + 123_456n * 10n ** 12n;
    const feed18 = await viem.deployContract('MockAggregatorV3', [18, 'BNB / USD', answer18]);
    const oracle18 = await viem.deployContract('ChainlinkPriceOracle', [feed18.address, 3600n]);

    const [price, updatedAt, roundId] = await oracle18.read.getPriceWithMetadata();
    assert.equal(price, 460_123_456n);
    assert.ok(updatedAt > 0n);
    assert.equal(roundId, 1n);
  });

  void it('ChainlinkPriceOracle reverts on zero and negative answers', async function () {
    const feed = await viem.deployContract('MockAggregatorV3', [8, 'BNB / USD', 460n * EIGHT_DEC]);
    const oracle = await viem.deployContract('ChainlinkPriceOracle', [feed.address, 3600n]);

    await feed.write.updateAnswer([0n]);
    await assert.rejects(oracle.read.getPrice(), /InvalidPrice/);

    await feed.write.updateAnswer([-10n * EIGHT_DEC]);
    await assert.rejects(oracle.read.getPrice(), /InvalidPrice/);
  });

  void it('ChainlinkPriceOracle reverts on stale, zero, or future updatedAt', async function () {
    const feed = await viem.deployContract('MockAggregatorV3', [8, 'BNB / USD', 460n * EIGHT_DEC]);
    const oracle = await viem.deployContract('ChainlinkPriceOracle', [feed.address, 3600n]);

    // Advance past maxStaleAge
    await testClient.increaseTime({ seconds: 3605 });
    await testClient.mine({ blocks: 1 });
    await assert.rejects(oracle.read.getPrice(), /StalePrice/);

    const block = await publicClient.getBlock();
    await feed.write.setRoundData([5n, 460n * EIGHT_DEC, 0n, 5n]);
    await assert.rejects(oracle.read.getPrice(), /StalePrice/);

    await feed.write.setRoundData([6n, 460n * EIGHT_DEC, block.timestamp + 600n, 6n]);
    await assert.rejects(oracle.read.getPrice(), /StalePrice/);
  });

  void it('ChainlinkPriceOracle reverts on incomplete round (answeredInRound < roundId)', async function () {
    const feed = await viem.deployContract('MockAggregatorV3', [8, 'BNB / USD', 460n * EIGHT_DEC]);
    const oracle = await viem.deployContract('ChainlinkPriceOracle', [feed.address, 3600n]);
    const block = await publicClient.getBlock();

    await feed.write.setRoundData([10n, 460n * EIGHT_DEC, block.timestamp, 9n]);
    await assert.rejects(oracle.read.getPrice(), /IncompleteRound/);
  });

  void it('ChainlinkPriceOracle rejects invalid constructor args and uint64 overflow', async function () {
    await assert.rejects(
      viem.deployContract('ChainlinkPriceOracle', [
        '0x0000000000000000000000000000000000000000',
        3600n,
      ]),
      /InvalidFeed/,
    );

    const feed = await viem.deployContract('MockAggregatorV3', [8, 'BNB / USD', 460n * EIGHT_DEC]);
    await assert.rejects(
      viem.deployContract('ChainlinkPriceOracle', [feed.address, 0n]),
      /InvalidMaxStaleAge/,
    );

    const overflowAnswer = (2n ** 64n) * 100n;
    const oracle = await viem.deployContract('ChainlinkPriceOracle', [feed.address, 3600n]);
    const block = await publicClient.getBlock();
    await feed.write.setRoundData([2n, overflowAnswer, block.timestamp, 2n]);
    await assert.rejects(oracle.read.getPrice(), /PriceOverflow/);
  });
});
