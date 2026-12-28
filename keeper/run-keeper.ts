import fs from 'node:fs';
import path from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet as viemBscTestnet } from 'viem/chains';
import { ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet as zamaBscTestnet, type FheChain } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';

const DEFAULT_RPC_URL = 'https://bsc-testnet-rpc.publicnode.com';
const SCALE = 1_000_000;

const ORDERS_ABI = parseAbi([
  'function CHECK_TTL() view returns (uint64)',
  'function CHECK_COOLDOWN() view returns (uint64)',
  'function nextOrderId() view returns (uint256)',
  'function oracle() view returns (address)',
  'function orders(uint256) view returns (address trader, bytes32 amount, bytes32 triggerPrice, bytes32 limitPrice, bytes32 isStopLoss, uint8 status)',
  'function pendingChecks(uint256) view returns (uint64 checkId, uint64 snapshotPrice, uint64 expiresAt, bytes32 triggeredHandle, bool active, uint64 cooldownUntil)',
  'function checkOrder(uint256 orderId) returns (uint64 checkId, bytes32 triggeredHandle)',
  'function finalizeCheck(uint256 orderId, uint64 checkId, bool cleartextTriggered, bytes decryptionProof)',
  'event CheckRequested(uint256 indexed orderId, uint64 indexed checkId, uint64 snapshotPrice, bytes32 triggeredHandle, uint64 expiresAt)',
]);

const CHAINLINK_ORACLE_ABI = parseAbi([
  'function getPrice() view returns (uint64)',
  'function getPriceWithMetadata() view returns (uint64 price, uint256 updatedAt, uint80 roundId)',
]);

interface DeploymentFile {
  orders?: Address;
  oracle?: Address;
}

interface KeeperOptions {
  once: boolean;
  dryRun: boolean;
  intervalMs: number;
  rpcUrl: string;
  ordersAddress: Address;
  oracleAddress: Address;
  privateKey: Hex | null;
}

interface CheckRequestedArgs {
  orderId: bigint;
  checkId: bigint;
  snapshotPrice: bigint;
  triggeredHandle: Hex;
  expiresAt: bigint;
}

function patchRpcUrls<T>(value: T, rpcUrl: string): T {
  if (typeof value === 'string') {
    return (value.includes('bsc-testnet.bnbchain.org') ? rpcUrl : value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => patchRpcUrls(item, rpcUrl)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = patchRpcUrls(entry, rpcUrl);
    }
    return out as T;
  }
  return value;
}

function parseArgs(argv: readonly string[]): { once: boolean; dryRun: boolean; intervalMs: number } {
  const once = argv.includes('--once');
  const dryRun = argv.includes('--dry-run');
  let intervalMs = 15_000;
  for (const arg of argv) {
    if (arg.startsWith('--interval=')) {
      const parsed = Number(arg.slice('--interval='.length));
      if (Number.isFinite(parsed) && parsed >= 2_000) {
        intervalMs = Math.floor(parsed);
      }
    }
  }
  return { once, dryRun, intervalMs };
}

function loadDeployment(): DeploymentFile {
  const deployPath = path.join(process.cwd(), 'deployments', 'bscTestnet.json');
  if (!fs.existsSync(deployPath)) return {};
  return JSON.parse(fs.readFileSync(deployPath, 'utf8')) as DeploymentFile;
}

function resolveOptions(): KeeperOptions {
  const cli = parseArgs(process.argv.slice(2));
  const deployed = loadDeployment();
  const envRpc = process.env.BSC_TESTNET_RPC_URL?.trim();
  const rpcUrl = envRpc && envRpc.length > 0 ? envRpc : DEFAULT_RPC_URL;
  const envOrders = process.env.ORDERS_ADDRESS?.trim();
  const ordersAddress = (
    envOrders && envOrders.length > 0 ? envOrders : deployed.orders
  ) as Address | undefined;
  const envOracle = process.env.ORACLE_ADDRESS?.trim();
  const oracleAddress = (
    envOracle && envOracle.length > 0 ? envOracle : deployed.oracle
  ) as Address | undefined;

  if (!ordersAddress) {
    throw new Error('Missing ORDERS_ADDRESS (env or deployments/bscTestnet.json).');
  }
  if (!oracleAddress) {
    throw new Error('Missing ORACLE_ADDRESS (env or deployments/bscTestnet.json).');
  }

  const rawKey = (process.env.KEEPER_PRIVATE_KEY ?? process.env.BSC_TESTNET_PRIVATE_KEY ?? '').trim();
  const privateKey = rawKey ? ((rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`) as Hex) : null;

  if (!cli.dryRun && !privateKey) {
    throw new Error(
      'Missing KEEPER_PRIVATE_KEY or BSC_TESTNET_PRIVATE_KEY. Pass --dry-run to inspect without signing.',
    );
  }

  return {
    ...cli,
    rpcUrl,
    ordersAddress,
    oracleAddress,
    privateKey,
  };
}

function findClearValue(map: Record<string, unknown>, handle: Hex): unknown {
  if (handle in map) return map[handle];
  const lower = handle.toLowerCase();
  for (const [k, v] of Object.entries(map)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function toBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value === 1n;
  if (typeof value === 'number') return value === 1;
  if (typeof value === 'string') return value === 'true' || value === '1';
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runPass(options: KeeperOptions): Promise<void> {
  const publicClient = createPublicClient({
    chain: viemBscTestnet,
    transport: http(options.rpcUrl, { timeout: 20_000 }),
  });

  const walletClient = options.privateKey
    ? createWalletClient({
        account: privateKeyToAccount(options.privateKey),
        chain: viemBscTestnet,
        transport: http(options.rpcUrl, { timeout: 20_000 }),
      })
    : null;

  const keeperAddress = walletClient?.account.address ?? null;

  const sdk = walletClient
    ? new ZamaSDK(
        createConfig({
          chains: [patchRpcUrls<FheChain>(zamaBscTestnet, options.rpcUrl)],
          publicClient,
          walletClient,
          relayers: { [zamaBscTestnet.id]: node() },
        }),
      )
    : null;

  // Read live Chainlink oracle price (with metadata fallback)
  let priceRaw: bigint;
  let updatedAtText = 'n/a';
  let roundText = 'n/a';
  try {
    const [price, updatedAt, roundId] = await publicClient.readContract({
      address: options.oracleAddress,
      abi: CHAINLINK_ORACLE_ABI,
      functionName: 'getPriceWithMetadata',
    });
    priceRaw = price;
    updatedAtText = new Date(Number(updatedAt) * 1000).toISOString();
    roundText = roundId.toString();
  } catch {
    priceRaw = await publicClient.readContract({
      address: options.oracleAddress,
      abi: CHAINLINK_ORACLE_ABI,
      functionName: 'getPrice',
    });
  }

  const [block, nextOrderId, cooldownProbe] = await Promise.all([
    publicClient.getBlock(),
    publicClient.readContract({
      address: options.ordersAddress,
      abi: ORDERS_ABI,
      functionName: 'nextOrderId',
    }),
    publicClient
      .readContract({
        address: options.ordersAddress,
        abi: ORDERS_ABI,
        functionName: 'CHECK_COOLDOWN',
      })
      .then((val) => ({ isV3: true as const, value: val }))
      .catch(() => ({ isV3: false as const, value: 60n })),
  ]);

  const checkCooldown = cooldownProbe.value;
  const nowSec = block.timestamp;
  const totalOrders = nextOrderId > 1n ? nextOrderId - 1n : 0n;
  console.log(
    `[keeper] ${new Date().toISOString()} | oracle=$${(Number(priceRaw) / SCALE).toFixed(2)} | round=${roundText} | updated=${updatedAtText} | orders=${totalOrders.toString()} | v3=${String(cooldownProbe.isV3)} | mode=${options.dryRun ? 'dry-run' : 'live'}`,
  );

  if (!cooldownProbe.isV3) {
    console.warn(
      `[keeper] Contract ${options.ordersAddress} does not expose CHECK_COOLDOWN() (legacy v2 deployment). Deploy v3 via "npm run deploy:v3:bscTestnet" and re-run.`,
    );
    return;
  }

  for (let id = 1n; id <= totalOrders; id += 1n) {
    const [trader, , , , , status] = await publicClient.readContract({
      address: options.ordersAddress,
      abi: ORDERS_ABI,
      functionName: 'orders',
      args: [id],
    });

    if (status !== 1) continue; // Only OPEN orders

    const [checkId, snapshotPrice, expiresAt, triggeredHandle, active, cooldownUntil] =
      await publicClient.readContract({
        address: options.ordersAddress,
        abi: ORDERS_ABI,
        functionName: 'pendingChecks',
        args: [id],
      });

    const isTrader = keeperAddress !== null && trader.toLowerCase() === keeperAddress.toLowerCase();

    if (active && nowSec < expiresAt) {
      const rem = expiresAt - nowSec;
      console.log(
        `  [order #${id.toString()}] pending check #${checkId.toString()} active (snapshot=$${(Number(snapshotPrice) / SCALE).toFixed(2)}, expiresIn=${rem.toString()}s) -> finalize`,
      );
      if (options.dryRun || !walletClient || !sdk) continue;

      const t0 = Date.now();
      const pubDec = await sdk.decryption.decryptPublicValues([triggeredHandle]);
      const triggered = toBool(findClearValue(pubDec.clearValues, triggeredHandle));
      const finHash = await walletClient.writeContract({
        address: options.ordersAddress,
        abi: ORDERS_ABI,
        functionName: 'finalizeCheck',
        args: [id, checkId, triggered, pubDec.decryptionProof],
      });
      await publicClient.waitForTransactionReceipt({ hash: finHash });
      console.log(
        `    finalized check #${checkId.toString()} triggered=${String(triggered)} kms=${String(Date.now() - t0)}ms tx=${finHash}`,
      );
      continue;
    }

    if (active && nowSec >= expiresAt && !isTrader && nowSec < expiresAt + checkCooldown) {
      const waitSec = expiresAt + checkCooldown - nowSec;
      console.log(
        `  [order #${id.toString()}] expired check cooldown active (${waitSec.toString()}s left for non-trader) -> skip`,
      );
      continue;
    }

    if (!active && !isTrader && nowSec < cooldownUntil) {
      const waitSec = cooldownUntil - nowSec;
      console.log(
        `  [order #${id.toString()}] post-check cooldown active (${waitSec.toString()}s left for non-trader) -> skip`,
      );
      continue;
    }

    console.log(`  [order #${id.toString()}] eligible -> checkOrder`);
    if (options.dryRun || !walletClient || !sdk) continue;

    const checkHash = await walletClient.writeContract({
      address: options.ordersAddress,
      abi: ORDERS_ABI,
      functionName: 'checkOrder',
      args: [id],
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: checkHash });

    let reqArgs: CheckRequestedArgs | null = null;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== options.ordersAddress.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({
          abi: ORDERS_ABI,
          data: log.data,
          topics: [...log.topics] as [Hex, ...Hex[]],
        });
        reqArgs = decoded.args;
        break;
      } catch {
        // Ignore unrelated logs
      }
    }

    if (!reqArgs) {
      console.warn(`    [order #${id.toString()}] CheckRequested event missing in tx ${checkHash}`);
      continue;
    }

    const t0 = Date.now();
    const pubDec = await sdk.decryption.decryptPublicValues([reqArgs.triggeredHandle]);
    const triggered = toBool(findClearValue(pubDec.clearValues, reqArgs.triggeredHandle));
    const finHash = await walletClient.writeContract({
      address: options.ordersAddress,
      abi: ORDERS_ABI,
      functionName: 'finalizeCheck',
      args: [id, reqArgs.checkId, triggered, pubDec.decryptionProof],
    });
    await publicClient.waitForTransactionReceipt({ hash: finHash });
    console.log(
      `    checked+finalized #${reqArgs.checkId.toString()} triggered=${String(triggered)} kms=${String(Date.now() - t0)}ms checkTx=${checkHash} finTx=${finHash}`,
    );
  }
}

async function main(): Promise<void> {
  const options = resolveOptions();
  do {
    try {
      await runPass(options);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[keeper] pass error: ${msg}`);
      if (options.once) {
        process.exitCode = 1;
      }
    }
    if (!options.once) {
      await sleep(options.intervalMs);
    }
  } while (!options.once);
}

void main();
