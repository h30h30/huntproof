/**
 * Deprecated v2 redeployment script.
 *
 * Huntproof v3 introduces ChainlinkPriceOracle, confidential Stop-Limit (limitPrice),
 * and CHECK_COOLDOWN (60s). Use `npm run deploy:v3:bscTestnet`
 * (scripts/deploy-v3-bsc-testnet.ts) instead.
 */
console.error(
  'scripts/redeploy-orders.ts targeted legacy v2 (4-arg createOrder).\n' +
    'Use `npm run deploy:v3:bscTestnet` (scripts/deploy-v3-bsc-testnet.ts) for Huntproof v3.',
);
process.exitCode = 1;
