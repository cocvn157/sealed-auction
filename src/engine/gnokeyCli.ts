export type GnoNetworkKey = 'onyx-1' | 'test-latest' | 'gnoland-1';

export interface GnoNetworkPreset {
  key: GnoNetworkKey;
  label: string;
  chainId: string;
  rpc: string;
  faucetUrl: string;
  pkgPath: string;
}

export const BUILDER_ADDRESS = 'g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4';
export const BUILDER_KEY_NAME = 'tavern-builder';

export const GNO_NETWORK_PRESETS: Record<GnoNetworkKey, GnoNetworkPreset> = {
  'onyx-1': {
    key: 'onyx-1',
    label: 'Onyx Testnet (onyx-1)',
    chainId: 'onyx-1',
    rpc: 'https://rpc.onyx.testnets.gno.land:443',
    faucetUrl: 'https://faucet.gno.land',
    pkgPath: `gno.land/r/${BUILDER_ADDRESS}/sealedauction`,
  },
  'test-latest': {
    key: 'test-latest',
    label: 'Gno Staging (test12 / latest)',
    chainId: 'test12',
    rpc: 'https://rpc.test12.testnets.gno.land:443',
    faucetUrl: 'https://faucet.gno.land',
    pkgPath: `gno.land/r/${BUILDER_ADDRESS}/sealedauction`,
  },
  'gnoland-1': {
    key: 'gnoland-1',
    label: 'Gno.land Mainnet (gnoland-1)',
    chainId: 'gnoland-1',
    rpc: 'https://rpc.gno.land:443',
    faucetUrl: 'https://gno.land',
    pkgPath: `gno.land/r/${BUILDER_ADDRESS}/sealedauction`,
  },
};

export interface GnokeyCommands {
  addpkgPs: string;
  createForwardPs: string;
  createReversePs: string;
  commitBidPs: string;
  revealBidPs: string;
  settleAuctionPs: string;
  withdrawRefundPs: string;
  claimProceedsPs: string;
  qrenderPs: string;
  qevalJsonPs: string;
}

export function buildGnokeyCommands(
  network: GnoNetworkKey,
  keyName = BUILDER_KEY_NAME,
  roundId = 1,
  commitmentHex = 'a8b7c6d5e4f30123456789abcdef0123456789abcdef0123456789abcdef0123',
  bidUgnot = 420000,
  depositUgnot = 500000,
  salt = 'tavern-seal-salt-2026',
  commitStart = 104300,
  commitEnd = 104330,
  revealEnd = 104360,
): GnokeyCommands {
  const net = GNO_NETWORK_PRESETS[network];
  const flags = `-gas-fee 100000ugnot -gas-wanted 8000000 -chainid "${net.chainId}" -remote "${net.rpc}"`;

  const addpkgPs = [
    `gnokey maketx addpkg \``,
    `  -pkgpath "${net.pkgPath}" \``,
    `  -pkgdir ".\\gno\\r\\cocvn157\\sealedauction" \``,
    `  -max-deposit "50000000ugnot" \``,
    `  ${flags} \``,
    `  ${keyName}`,
  ].join('\n');

  const createForwardPs = [
    `gnokey maketx call \``,
    `  -pkgpath "${net.pkgPath}" \``,
    `  -func "CreateAuction" \``,
    `  -args "Validator Allocation Lot #1" \``,
    `  -args "Second-price Vickrey treasury lot" \``,
    `  -args "FORWARD" \``,
    `  -args "100000" -args "100000" \``,
    `  -args "${commitStart}" -args "${commitEnd}" -args "${revealEnd}" \``,
    `  ${flags} \``,
    `  ${keyName}`,
  ].join('\n');

  const createReversePs = [
    `gnokey maketx call \``,
    `  -pkgpath "${net.pkgPath}" \``,
    `  -func "CreateAuction" \``,
    `  -args "Gno Indexer Security Tender" \``,
    `  -args "Reverse procurement auction with 600k ugnot budget ceiling" \``,
    `  -args "REVERSE" \``,
    `  -args "600000" -args "50000" \``,
    `  -args "${commitStart}" -args "${commitEnd}" -args "${revealEnd}" \``,
    `  -send "600000ugnot" \``,
    `  ${flags} \``,
    `  ${keyName}`,
  ].join('\n');

  const commitBidPs = [
    `gnokey maketx call \``,
    `  -pkgpath "${net.pkgPath}" \``,
    `  -func "CommitBid" \``,
    `  -args "${roundId}" \``,
    `  -args "${commitmentHex}" \``,
    `  -send "${depositUgnot}ugnot" \``,
    `  ${flags} \``,
    `  bidder-key`,
  ].join('\n');

  const revealBidPs = [
    `gnokey maketx call \``,
    `  -pkgpath "${net.pkgPath}" \``,
    `  -func "RevealBid" \``,
    `  -args "${roundId}" \``,
    `  -args "${bidUgnot}" \``,
    `  -args "${salt}" \``,
    `  ${flags} \``,
    `  bidder-key`,
  ].join('\n');

  const settleAuctionPs = [
    `gnokey maketx call \``,
    `  -pkgpath "${net.pkgPath}" \``,
    `  -func "SettleAuction" \``,
    `  -args "${roundId}" \``,
    `  ${flags} \``,
    `  ${keyName}`,
  ].join('\n');

  const withdrawRefundPs = [
    `gnokey maketx call \``,
    `  -pkgpath "${net.pkgPath}" \``,
    `  -func "WithdrawRefund" \``,
    `  -args "${roundId}" \``,
    `  ${flags} \``,
    `  bidder-key`,
  ].join('\n');

  const claimProceedsPs = [
    `gnokey maketx call \``,
    `  -pkgpath "${net.pkgPath}" \``,
    `  -func "ClaimProceeds" \``,
    `  -args "${roundId}" \``,
    `  ${flags} \``,
    `  ${keyName}`,
  ].join('\n');

  const qrenderPs = `gnokey query -remote "${net.rpc}" vm/qrender -data "${net.pkgPath}:"`;
  const qevalJsonPs = `gnokey query -remote "${net.rpc}" vm/qeval -data "${net.pkgPath}.GetAuctionJSON(${roundId})"`;

  return {
    addpkgPs,
    createForwardPs,
    createReversePs,
    commitBidPs,
    revealBidPs,
    settleAuctionPs,
    withdrawRefundPs,
    claimProceedsPs,
    qrenderPs,
    qevalJsonPs,
  };
}
