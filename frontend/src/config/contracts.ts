import type { Address, Chain, Hex } from 'viem';
import { bscTestnet as zamaBscTestnetRaw, type FheChain } from '@zama-fhe/sdk/chains';
import type { ProbeLogEntry } from '../types/huntproof';

export const SCALE = 1_000_000n;
export const SCALE_NUM = 1_000_000;
export const ZERO_HANDLE =
  '0x0000000000000000000000000000000000000000000000000000000000000000' as const;

export const BSC_TESTNET_CHAIN_ID = 97;
export const PRIMARY_RPC_URL = 'https://bsc-testnet-rpc.publicnode.com';
export const FALLBACK_RPC_URL = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
export const EXPLORER_URL = 'https://testnet.bscscan.com';

const ENV_ORDERS = (import.meta.env.VITE_ORDERS_ADDRESS as string | undefined)?.trim();
const ENV_ORACLE = (import.meta.env.VITE_ORACLE_ADDRESS as string | undefined)?.trim();

export const CHAINLINK_BNB_USD_FEED = '0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526' as Address;

export const CONTRACTS = {
  orders: (ENV_ORDERS || '0xe226731d232cb6b801b6d683e481750af7aec440') as Address,
  oracle: (ENV_ORACLE || '0xb09c4fa601c39c4882a199c4307473df9fb8223f') as Address,
  cBNB: '0x5611b1621e76af2deffac8c6187d141e7ab029e9' as Address,
  cUSDC: '0xbD875FBC6048461f703691793049Da082CeF9e78' as Address,
  USDC: '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC' as Address,
} as const;

export const CHECK_TTL_SECONDS = 90;
export const CHECK_COOLDOWN_SECONDS = 60;
export const CHAINLINK_MAX_STALE_AGE_SECONDS = 7_200;
export const DEFAULT_ORACLE_MIN = 400;
export const DEFAULT_ORACLE_MAX = 800;

export const BSC_TESTNET_CHAIN = {
  id: 97,
  name: 'BNB Smart Chain Testnet',
  nativeCurrency: {
    name: 'Test BNB',
    symbol: 'tBNB',
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [PRIMARY_RPC_URL, FALLBACK_RPC_URL],
    },
    public: {
      http: [PRIMARY_RPC_URL, FALLBACK_RPC_URL],
    },
  },
  blockExplorers: {
    default: {
      name: 'BscScan Testnet',
      url: EXPLORER_URL,
    },
  },
  testnet: true,
} as const satisfies Chain;

function patchRpcUrls<T>(input: T): T {
  if (typeof input === 'string') {
    return (input.includes('bsc-testnet.bnbchain.org') ? PRIMARY_RPC_URL : input) as unknown as T;
  }
  if (Array.isArray(input)) {
    return input.map((item) => patchRpcUrls(item)) as unknown as T;
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      out[key] = patchRpcUrls(value);
    }
    return out as T;
  }
  return input;
}

/**
 * Deep-cloned @zama-fhe/sdk bscTestnet preset with the unresponsive
 * bsc-testnet.bnbchain.org endpoint recursively replaced with publicnode.
 */
export const PATCHED_ZAMA_BSC_TESTNET: FheChain = patchRpcUrls(zamaBscTestnetRaw);

export function explorerTxUrl(hash: string): string {
  return `${EXPLORER_URL}/tx/${hash}`;
}

export function explorerAddressUrl(address: string): string {
  return `${EXPLORER_URL}/address/${address}`;
}

export const ORACLE_ABI = [
  {
    type: 'function',
    name: 'getPrice',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint64' }],
  },
  {
    type: 'function',
    name: 'price',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint64' }],
  },
  {
    type: 'function',
    name: 'setPrice',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'newPrice', type: 'uint64' }],
    outputs: [],
  },
  {
    type: 'event',
    name: 'PriceUpdated',
    anonymous: false,
    inputs: [
      { name: 'oldPrice', type: 'uint64', indexed: false },
      { name: 'newPrice', type: 'uint64', indexed: false },
      { name: 'updatedBy', type: 'address', indexed: true },
    ],
  },
] as const;

export const CONFIDENTIAL_TOKEN_ABI = [
  {
    type: 'function',
    name: 'name',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    type: 'function',
    name: 'symbol',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'pure',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
  {
    type: 'function',
    name: 'confidentialBalanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'faucetMint',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint64' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'setOperator',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'operator', type: 'address' },
      { name: 'until', type: 'uint48' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'isOperator',
    stateMutability: 'view',
    inputs: [
      { name: 'holder', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'error',
    name: 'InvalidReceiver',
    inputs: [{ name: 'receiver', type: 'address' }],
  },
  {
    type: 'error',
    name: 'UnauthorizedSpender',
    inputs: [
      { name: 'holder', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
  },
  {
    type: 'error',
    name: 'ZamaProtocolUnsupported',
    inputs: [],
  },
] as const;

export const CHAINLINK_AGGREGATOR_ABI = [
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
  {
    type: 'function',
    name: 'description',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    type: 'function',
    name: 'latestRoundData',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'roundId', type: 'uint80' },
      { name: 'answer', type: 'int256' },
      { name: 'startedAt', type: 'uint256' },
      { name: 'updatedAt', type: 'uint256' },
      { name: 'answeredInRound', type: 'uint80' },
    ],
  },
] as const;

export const CHAINLINK_ORACLE_ABI = [
  {
    type: 'function',
    name: 'getPrice',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint64' }],
  },
  {
    type: 'function',
    name: 'getPriceWithMetadata',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'price', type: 'uint64' },
      { name: 'updatedAt', type: 'uint256' },
      { name: 'roundId', type: 'uint80' },
    ],
  },
] as const;

export const SHIELDED_ORDERS_V2_READ_ABI = [
  {
    type: 'function',
    name: 'orders',
    stateMutability: 'view',
    inputs: [{ name: '', type: 'uint256' }],
    outputs: [
      { name: 'trader', type: 'address' },
      { name: 'amount', type: 'bytes32' },
      { name: 'triggerPrice', type: 'bytes32' },
      { name: 'isStopLoss', type: 'bytes32' },
      { name: 'status', type: 'uint8' },
    ],
  },
  {
    type: 'function',
    name: 'pendingChecks',
    stateMutability: 'view',
    inputs: [{ name: '', type: 'uint256' }],
    outputs: [
      { name: 'checkId', type: 'uint64' },
      { name: 'snapshotPrice', type: 'uint64' },
      { name: 'expiresAt', type: 'uint64' },
      { name: 'triggeredHandle', type: 'bytes32' },
      { name: 'active', type: 'bool' },
    ],
  },
] as const;

export const SHIELDED_ORDERS_ABI = [
  {
    type: 'function',
    name: 'PRICE_SCALE',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint64' }],
  },
  {
    type: 'function',
    name: 'CHECK_TTL',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint64' }],
  },
  {
    type: 'function',
    name: 'CHECK_COOLDOWN',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint64' }],
  },
  {
    type: 'function',
    name: 'nextOrderId',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'owner',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'baseToken',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'quoteToken',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'oracle',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'orders',
    stateMutability: 'view',
    inputs: [{ name: '', type: 'uint256' }],
    outputs: [
      { name: 'trader', type: 'address' },
      { name: 'amount', type: 'bytes32' },
      { name: 'triggerPrice', type: 'bytes32' },
      { name: 'limitPrice', type: 'bytes32' },
      { name: 'isStopLoss', type: 'bytes32' },
      { name: 'status', type: 'uint8' },
    ],
  },
  {
    type: 'function',
    name: 'pendingChecks',
    stateMutability: 'view',
    inputs: [{ name: '', type: 'uint256' }],
    outputs: [
      { name: 'checkId', type: 'uint64' },
      { name: 'snapshotPrice', type: 'uint64' },
      { name: 'expiresAt', type: 'uint64' },
      { name: 'triggeredHandle', type: 'bytes32' },
      { name: 'active', type: 'bool' },
      { name: 'cooldownUntil', type: 'uint64' },
    ],
  },
  {
    type: 'function',
    name: 'createOrder',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'encAmount', type: 'bytes32' },
      { name: 'encTriggerPrice', type: 'bytes32' },
      { name: 'encLimitPrice', type: 'bytes32' },
      { name: 'encIsStopLoss', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: 'orderId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'checkOrder',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'orderId', type: 'uint256' }],
    outputs: [
      { name: 'checkId', type: 'uint64' },
      { name: 'triggeredHandle', type: 'bytes32' },
    ],
  },
  {
    type: 'function',
    name: 'finalizeCheck',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'orderId', type: 'uint256' },
      { name: 'checkId', type: 'uint64' },
      { name: 'cleartextTriggered', type: 'bool' },
      { name: 'decryptionProof', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'cancelOrder',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'orderId', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'event',
    name: 'OrderCreated',
    anonymous: false,
    inputs: [
      { name: 'orderId', type: 'uint256', indexed: true },
      { name: 'trader', type: 'address', indexed: true },
    ],
  },
  {
    type: 'event',
    name: 'OrderCancelled',
    anonymous: false,
    inputs: [
      { name: 'orderId', type: 'uint256', indexed: true },
      { name: 'trader', type: 'address', indexed: true },
    ],
  },
  {
    type: 'event',
    name: 'CheckRequested',
    anonymous: false,
    inputs: [
      { name: 'orderId', type: 'uint256', indexed: true },
      { name: 'checkId', type: 'uint64', indexed: true },
      { name: 'snapshotPrice', type: 'uint64', indexed: false },
      { name: 'triggeredHandle', type: 'bytes32', indexed: false },
      { name: 'expiresAt', type: 'uint64', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'CheckEvaluated',
    anonymous: false,
    inputs: [
      { name: 'orderId', type: 'uint256', indexed: true },
      { name: 'checkId', type: 'uint64', indexed: true },
      { name: 'snapshotPrice', type: 'uint64', indexed: false },
      { name: 'triggered', type: 'bool', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'OrderSettled',
    anonymous: false,
    inputs: [
      { name: 'orderId', type: 'uint256', indexed: true },
      { name: 'checkId', type: 'uint64', indexed: true },
      { name: 'executionPrice', type: 'uint64', indexed: false },
    ],
  },
  {
    type: 'error',
    name: 'CheckExpired',
    inputs: [],
  },
  {
    type: 'error',
    name: 'CheckStillActive',
    inputs: [],
  },
  {
    type: 'error',
    name: 'CheckCooldownActive',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidCheck',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidKMSSignatures',
    inputs: [],
  },
  {
    type: 'error',
    name: 'InvalidPrice',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotOwner',
    inputs: [],
  },
  {
    type: 'error',
    name: 'NotTrader',
    inputs: [],
  },
  {
    type: 'error',
    name: 'OrderNotOpen',
    inputs: [],
  },
  {
    type: 'error',
    name: 'SenderNotAllowedToUseHandle',
    inputs: [
      { name: 'handle', type: 'bytes32' },
      { name: 'sender', type: 'address' },
    ],
  },
  {
    type: 'error',
    name: 'ZamaProtocolUnsupported',
    inputs: [],
  },
] as const;

export const VERIFIED_V2_PROBES: readonly ProbeLogEntry[] = [
  {
    id: '1-2',
    orderId: '1',
    checkId: '2',
    snapshotPriceUsd: 430,
    outcome: 'true',
    timestamp: 1798206879000, // Block 150546649 (2026-12-25T13:54:39.000Z)
    checkTxHash: '0x869524ba327ad22a4c6ec21083d7c0b6286101e4fd3c83d24d02e7c8cb59586f' as Hex,
    finalizeTxHash: '0x606ce69f39a993407a8356b9f234acb838e5e5a71bcd4c21ac2d19170e73d468' as Hex,
    simulatedHunterCostUsd: 0,
    source: 'onchain',
  },
  {
    id: '1-1',
    orderId: '1',
    checkId: '1',
    snapshotPriceUsd: 465,
    outcome: 'false',
    timestamp: 1798206858000, // Block 150546604 (2026-12-25T13:54:18.000Z)
    checkTxHash: '0x969152c74ada956c1d8a59c8239e60258ccbb2bc0cdd089de514706baf2aff10' as Hex,
    finalizeTxHash: '0x88f5d1924d8284ed4431e725ebb5a875813bebc816767a1d48133506971812de' as Hex,
    simulatedHunterCostUsd: 234.25,
    source: 'onchain',
  },
];

export const VERIFIED_V2_SETTLED_PRICES: Readonly<Record<string, number>> = {
  '1': 430,
};

const VERIFIED_TESTNET_CONTRACT = '0xe226731d232cb6b801b6d683e481750af7aec440';

/**
 * Static archive fallback for public BSC Testnet RPC eth_getLogs block-window pruning.
 * Every record below corresponds to real, verifiable transactions on ShieldedTriggerOrders
 * (0xe226731d232cb6b801b6d683e481750af7aec440, BSC Testnet Chain ID 97). Live RPC results
 * and localStorage-cached session probes always take precedence on deduplication.
 */
export const VERIFIED_TESTNET_PROBES: readonly ProbeLogEntry[] = [
  {
    id: '1-3',
    orderId: '1',
    checkId: '3',
    snapshotPriceUsd: 459.387,
    outcome: 'false',
    timestamp: 1798541381000, // Block 151288519 (2026-12-29T10:49:41.000Z)
    blockNumber: 151288519,
    checkTxHash: '0xdbca6984353c8956eda05633779716015c1dd056a21d7074e86c43fb68b85808' as Hex,
    finalizeTxHash: '0x6b01af08b57e61a3000eae503b84fa17b435976dd4a937a3c23ad6377b55248f' as Hex,
    triggeredHandle: '0x75f1baaa070ece39c4ec4f32ae5ba250a6747497d8ff00000000000000610000' as Hex,
    simulatedHunterCostUsd: 242.39,
    source: 'archive',
  },
  {
    id: '2-1',
    orderId: '2',
    checkId: '1',
    snapshotPriceUsd: 459.387,
    outcome: 'true',
    timestamp: 1798541214000, // Block 151288149 (2026-12-29T10:46:54.000Z)
    blockNumber: 151288149,
    checkTxHash: '0x30b048a21ecd09f38dd09fe02bbb1e834bd578609c0eeade4b431abdbe43a229' as Hex,
    finalizeTxHash: '0x271419b18a99affb915a473e5ae1eea4f4e640b77f371c2b355d63d2deb3aabb' as Hex,
    triggeredHandle: '0xbe0a7c2e57eb886ecd04ef4fbde13d10f026df61d2ff00000000000000610000' as Hex,
    simulatedHunterCostUsd: 0,
    source: 'archive',
  },
  {
    id: '1-2',
    orderId: '1',
    checkId: '2',
    snapshotPriceUsd: 462.108809,
    outcome: 'false',
    timestamp: 1798537081000, // Block 151279012 (2026-12-29T09:38:01.000Z)
    blockNumber: 151279012,
    checkTxHash: '0xdcce1f51bbd1ae2f9f2692403068bef9acb7ef5f6b28bb40f3b91901bbfb4a92' as Hex,
    finalizeTxHash: '0xdd86400f3fafcb9fccafcef0b301de9aefaf178e4af8a31b5e7eb542efbe55b0' as Hex,
    triggeredHandle: '0x0c3a3b0486ab2adbfd7c50f31dcd5d9be82ef9bfbbff00000000000000610000' as Hex,
    simulatedHunterCostUsd: 238.44,
    source: 'archive',
  },
  {
    id: '1-1',
    orderId: '1',
    checkId: '1',
    snapshotPriceUsd: 462.108809,
    outcome: 'false',
    timestamp: 1798536829000, // Block 151278454 (2026-12-29T09:33:49.000Z)
    blockNumber: 151278454,
    checkTxHash: '0xf68a604cd42146a99e57050b17ccb7c9b559da1168b70298bcf27b6719058951' as Hex,
    finalizeTxHash: '0x7b18c25bd5f5ba820a67c6e59effd132487b119cf046b774938357f8e7c16c03' as Hex,
    triggeredHandle: '0xdafb7a2e2b22565bcc0d4fc8a38ae3c419423280faff00000000000000610000' as Hex,
    simulatedHunterCostUsd: 238.44,
    source: 'archive',
  },
];

export const VERIFIED_TESTNET_SETTLED_PRICES: Readonly<Record<string, number>> = {
  '2': 459.387,
};

export function getVerifiedTestnetProbes(ordersAddress: Address): ProbeLogEntry[] {
  if (ordersAddress.toLowerCase() !== VERIFIED_TESTNET_CONTRACT) return [];
  return VERIFIED_TESTNET_PROBES.map((entry) => ({ ...entry }));
}

export function getVerifiedTestnetSettledPrices(ordersAddress: Address): Record<string, number> {
  if (ordersAddress.toLowerCase() !== VERIFIED_TESTNET_CONTRACT) return {};
  return { ...VERIFIED_TESTNET_SETTLED_PRICES };
}

export const CONTRACT_DIRECTORY = [
  {
    key: 'orders',
    label: 'ShieldedTriggerOrders',
    role: 'Confidential Stop-Loss, Take-Profit, and Stop-Limit engine with 60s cooldown & vault settlement',
    address: CONTRACTS.orders,
    standard: 'FHEVM + ERC-7984',
  },
  {
    key: 'oracle',
    label: 'ChainlinkPriceOracle Adapter',
    role: 'Read-only adapter normalizing Chainlink BNB/USD to 6-decimal uint64 with staleness & round checks',
    address: CONTRACTS.oracle,
    standard: 'Chainlink Adapter',
  },
  {
    key: 'chainlinkFeed',
    label: 'Chainlink BNB/USD Feed (AggregatorV3)',
    role: 'Decentralized BNB/USD price feed on BSC Testnet (8 decimals, maxStaleAge = 7200s)',
    address: CHAINLINK_BNB_USD_FEED,
    standard: 'Chainlink Feed',
  },
  {
    key: 'cBNB',
    label: 'TestConfidentialToken (cBNB)',
    role: 'Confidential base asset with public faucetMint and operator approvals (6 decimals)',
    address: CONTRACTS.cBNB,
    standard: 'ERC-7984 (6 dec)',
  },
  {
    key: 'cUSDC',
    label: 'Official cUSDCMock',
    role: 'Confidential quote token held in vault and paid out on settlement (6 decimals)',
    address: CONTRACTS.cUSDC,
    standard: 'ERC-7984 (6 dec)',
  },
  {
    key: 'USDC',
    label: 'Official USDCMock',
    role: 'Underlying ERC-20 wrapped into cUSDCMock to fund the contract vault (6 decimals)',
    address: CONTRACTS.USDC,
    standard: 'ERC-20 (6 dec)',
  },
] as const;
