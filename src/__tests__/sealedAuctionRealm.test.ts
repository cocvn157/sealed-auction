import { describe, it, expect } from 'vitest';
import { sha256Hex } from '../engine/sha256';
import { isValidGnoAddress } from '../engine/bech32';
import { buildGnokeyCommands, BUILDER_ADDRESS } from '../engine/gnokeyCli';
import {
  SealedAuctionRealm,
  DEMO_ADDRESSES,
  computeCommitment,
  createSeededSealedAuctionRealm,
} from '../engine/sealedAuctionRealm';

function setupForwardRound(sim: SealedAuctionRealm, reserve = 100000, minDep = 100000) {
  const h = sim.blockHeight;
  return sim.createAuction(
    { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
    'Validator Slot #1',
    'Forward Vickrey test round',
    'FORWARD',
    reserve,
    minDep,
    h,
    h + 10,
    h + 20,
  );
}

describe('SHA-256 & Bech32 Primitives', () => {
  it('computes NIST FIPS 180-4 empty string SHA-256', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('computes NIST FIPS 180-4 abc SHA-256', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('produces deterministic domain-separated commitments', () => {
    const c1 = computeCommitment(DEMO_ADDRESSES.alice, 1, 420000, 'salt-12345');
    const c2 = computeCommitment(` ${DEMO_ADDRESSES.alice} `, 1, 420000, 'salt-12345');
    const c3 = computeCommitment(DEMO_ADDRESSES.bob, 1, 420000, 'salt-12345');
    expect(c1).toHaveLength(64);
    expect(c1).toBe(c2);
    expect(c1).not.toBe(c3);
  });

  it('prevents commitment replay across round IDs', () => {
    const r1 = computeCommitment(DEMO_ADDRESSES.alice, 1, 300000, 'same-salt-99');
    const r2 = computeCommitment(DEMO_ADDRESSES.alice, 2, 300000, 'same-salt-99');
    expect(r1).not.toBe(r2);
  });

  it('validates real Gno g1 Bech32 addresses', () => {
    expect(isValidGnoAddress(DEMO_ADDRESSES.seller)).toBe(true);
    expect(isValidGnoAddress(DEMO_ADDRESSES.alice)).toBe(true);
    expect(isValidGnoAddress(DEMO_ADDRESSES.bob)).toBe(true);
    expect(isValidGnoAddress(DEMO_ADDRESSES.carol)).toBe(true);
    expect(isValidGnoAddress(DEMO_ADDRESSES.dave)).toBe(true);
  });

  it('rejects malformed or wrong-checksum addresses', () => {
    expect(isValidGnoAddress('')).toBe(false);
    expect(isValidGnoAddress('g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf5')).toBe(false);
    expect(isValidGnoAddress('cosmos1fhl5xrwkjy3enekd3puz5w8j2d4252uw')).toBe(false);
    expect(isValidGnoAddress(DEMO_ADDRESSES.alice.toUpperCase().slice(0, 10) + DEMO_ADDRESSES.alice.slice(10))).toBe(false);
  });
});

describe('SealedAuction Creation & EOA Guards', () => {
  it('rejects CodeRealm / MsgRun calls on CreateAuction', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    expect(() =>
      sim.createAuction(
        { address: DEMO_ADDRESSES.seller, isUserCall: false, sentUgnot: 0 },
        'MITM',
        'Note',
        'FORWARD',
        100000,
        100000,
        1000,
        1010,
        1020,
      ),
    ).toThrow(/EOA/);
  });

  it('rejects invalid title lengths', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    expect(() =>
      sim.createAuction(
        { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
        'ab',
        'Note',
        'FORWARD',
        100000,
        100000,
        1000,
        1010,
        1020,
      ),
    ).toThrow(/title/);
  });

  it('rejects invalid mode', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    expect(() =>
      sim.createAuction(
        { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
        'Invalid Mode',
        '',
        'DUTCH',
        100000,
        100000,
        1000,
        1010,
        1020,
      ),
    ).toThrow(/FORWARD or REVERSE/);
  });

  it('rejects attached ugnot on FORWARD auction creation', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    expect(() =>
      sim.createAuction(
        { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 1000 },
        'Forward Lot',
        '',
        'FORWARD',
        100000,
        100000,
        1000,
        1010,
        1020,
      ),
    ).toThrow(/does not accept attached ugnot/);
  });

  it('requires exact reserveUgnot escrow on REVERSE auction creation', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    expect(() =>
      sim.createAuction(
        { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 400000 },
        'Reverse Tender',
        '',
        'REVERSE',
        500000,
        50000,
        1000,
        1010,
        1020,
      ),
    ).toThrow(/exact attached ugnot/);
  });

  it('rejects invalid block window ordering', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    expect(() =>
      sim.createAuction(
        { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
        'Bad Window',
        '',
        'FORWARD',
        100000,
        100000,
        1000,
        1000,
        1020,
      ),
    ).toThrow(/commitEndHeight/);
  });
});

describe('Commit-Reveal Lifecycle & Security', () => {
  it('rejects seller self-bidding', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim);
    const h = computeCommitment(DEMO_ADDRESSES.seller, id, 200000, 'seller-salt-1');
    expect(() =>
      sim.commitBid({ address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 200000 }, id, h),
    ).toThrow(/cannot bid in own round/);
  });

  it('rejects duplicate commitments from same bidder', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim);
    const h = computeCommitment(DEMO_ADDRESSES.alice, id, 200000, 'alice-salt-1');
    sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 250000 }, id, h);
    expect(() =>
      sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 250000 }, id, h),
    ).toThrow(/already committed/);
  });

  it('rejects malformed non-64-hex commitment', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim);
    expect(() =>
      sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 250000 }, id, 'not-a-hash'),
    ).toThrow(/64-character/);
  });

  it('rejects commit deposit below reserve floor in FORWARD mode', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim, 200000, 100000);
    const h = computeCommitment(DEMO_ADDRESSES.alice, id, 250000, 'alice-salt-1');
    expect(() =>
      sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 150000 }, id, h),
    ).toThrow(/reserveUgnot/);
  });

  it('rejects commit before CommitStartHeight and after CommitEndHeight', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = sim.createAuction(
      { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
      'Scheduled Lot',
      '',
      'FORWARD',
      100000,
      100000,
      1005,
      1010,
      1020,
    );
    const h = computeCommitment(DEMO_ADDRESSES.alice, id, 200000, 'alice-salt-1');
    expect(() =>
      sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 200000 }, id, h),
    ).toThrow(/not opened/);

    sim.advanceBlocks(11); // height 1011 > 1010
    expect(() =>
      sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 200000 }, id, h),
    ).toThrow(/closed/);
  });

  it('rejects premature reveal during commit window', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim);
    const h = computeCommitment(DEMO_ADDRESSES.alice, id, 200000, 'alice-salt-1');
    sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 200000 }, id, h);
    expect(() =>
      sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 200000, 'alice-salt-1'),
    ).toThrow(/before commit window closes/);
  });

  it('rejects wrong salt, wrong bid amount, and short salt', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim);
    const h = computeCommitment(DEMO_ADDRESSES.alice, id, 200000, 'alice-salt-1');
    sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 300000 }, id, h);
    sim.advanceBlocks(11);

    expect(() =>
      sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 200000, 'short'),
    ).toThrow(/8..128/);
    expect(() =>
      sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 200000, 'wrong-salt-11'),
    ).toThrow(/commitment verification failed/);
    expect(() =>
      sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 210000, 'alice-salt-1'),
    ).toThrow(/commitment verification failed/);
  });

  it('rejects revealed bid exceeding locked deposit in FORWARD mode', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim);
    const h = computeCommitment(DEMO_ADDRESSES.alice, id, 500000, 'alice-salt-1');
    sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 300000 }, id, h);
    sim.advanceBlocks(11);
    expect(() =>
      sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 500000, 'alice-salt-1'),
    ).toThrow(/exceeds locked commit deposit/);
  });

  it('rejects double reveal and late reveal after RevealEndHeight', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim);
    const hA = computeCommitment(DEMO_ADDRESSES.alice, id, 250000, 'alice-salt-1');
    const hB = computeCommitment(DEMO_ADDRESSES.bob, id, 210000, 'bob-salt-222');
    sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 250000 }, id, hA);
    sim.commitBid({ address: DEMO_ADDRESSES.bob, isUserCall: true, sentUgnot: 250000 }, id, hB);

    sim.advanceBlocks(11);
    sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 250000, 'alice-salt-1');
    expect(() =>
      sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 250000, 'alice-salt-1'),
    ).toThrow(/already revealed/);

    sim.advanceBlocks(10); // height 1021 > revealEnd 1020
    expect(() =>
      sim.revealBid({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id, 210000, 'bob-salt-222'),
    ).toThrow(/expired/);
  });
});

describe('Vickrey Clearing, Tie-Breaking & Refund Conservation', () => {
  it('clears forward Vickrey at second-highest bid and slashes unrevealed griefing bonds', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim, 100000, 100000);
    sim.commitBid(
      { address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 500000 },
      id,
      computeCommitment(DEMO_ADDRESSES.alice, id, 420000, 'alice-salt-1'),
    );
    sim.commitBid(
      { address: DEMO_ADDRESSES.bob, isUserCall: true, sentUgnot: 350000 },
      id,
      computeCommitment(DEMO_ADDRESSES.bob, id, 310000, 'bob-salt-222'),
    );
    sim.commitBid(
      { address: DEMO_ADDRESSES.carol, isUserCall: true, sentUgnot: 150000 },
      id,
      computeCommitment(DEMO_ADDRESSES.carol, id, 400000, 'carol-salt-3'),
    );

    sim.advanceBlocks(11);
    sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 420000, 'alice-salt-1');
    sim.revealBid({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id, 310000, 'bob-salt-222');

    sim.advanceBlocks(10);
    const settled = sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    expect(settled.winner).toBe(DEMO_ADDRESSES.alice);
    expect(settled.clearingPriceUgnot).toBe(310000);

    const view = sim.getAuctionView(id);
    expect(view.totalDepositsUgnot).toBe(1000000);
    expect(view.forfeitedUgnot).toBe(150000);
    expect(view.winnerPaidFromDepositUgnot).toBe(310000);
    expect(view.refundableUgnot).toBe(540000);
    expect(view.totalDepositsUgnot - view.forfeitedUgnot - view.winnerPaidFromDepositUgnot).toBe(
      view.refundableUgnot,
    );

    expect(sim.withdrawRefund({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id)).toBe(190000);
    expect(sim.withdrawRefund({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id)).toBe(350000);
    expect(() => sim.withdrawRefund({ address: DEMO_ADDRESSES.carol, isUserCall: true }, id)).toThrow(/forfeited/);
    expect(sim.claimProceeds({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id)).toBe(460000);
    expect(sim.getStats().totalLockedUgnot).toBe(0);
  });

  it('falls back to reserve price for single revealed bidder', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim, 250000, 250000);
    sim.commitBid(
      { address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 400000 },
      id,
      computeCommitment(DEMO_ADDRESSES.alice, id, 400000, 'single-salt-1'),
    );
    sim.advanceBlocks(11);
    sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 400000, 'single-salt-1');
    sim.advanceBlocks(10);

    const res = sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    expect(res.winner).toBe(DEMO_ADDRESSES.alice);
    expect(res.clearingPriceUgnot).toBe(250000);
    expect(sim.withdrawRefund({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id)).toBe(150000);
  });

  it('settles cleanly with 0 revealed bids and forfeits unrevealed bonds to creator', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim, 100000, 100000);
    sim.commitBid(
      { address: DEMO_ADDRESSES.carol, isUserCall: true, sentUgnot: 120000 },
      id,
      computeCommitment(DEMO_ADDRESSES.carol, id, 120000, 'carol-salt-1'),
    );
    sim.advanceBlocks(21);
    const res = sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    expect(res.winner).toBe('');
    expect(res.clearingPriceUgnot).toBe(0);
    expect(sim.claimProceeds({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id)).toBe(120000);
  });

  it('breaks tied forward bids strictly by earliest RevealSeq', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim, 100000, 100000);
    sim.commitBid(
      { address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 300000 },
      id,
      computeCommitment(DEMO_ADDRESSES.alice, id, 300000, 'alice-tie-1'),
    );
    sim.commitBid(
      { address: DEMO_ADDRESSES.bob, isUserCall: true, sentUgnot: 300000 },
      id,
      computeCommitment(DEMO_ADDRESSES.bob, id, 300000, 'bob-tie-222'),
    );

    sim.advanceBlocks(11);
    // Bob reveals first
    sim.revealBid({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id, 300000, 'bob-tie-222');
    sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 300000, 'alice-tie-1');
    sim.advanceBlocks(10);

    const res = sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    expect(res.winner).toBe(DEMO_ADDRESSES.bob);
    expect(res.clearingPriceUgnot).toBe(300000);
  });

  it('runs full REVERSE procurement auction with second-lowest clearing and budget surplus refund', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = sim.createAuction(
      { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 700000 },
      'DAO Security Tender',
      'Lowest quote wins',
      'REVERSE',
      700000,
      50000,
      1000,
      1010,
      1020,
    );
    sim.commitBid(
      { address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 50000 },
      id,
      computeCommitment(DEMO_ADDRESSES.alice, id, 450000, 'alice-rev-1'),
    );
    sim.commitBid(
      { address: DEMO_ADDRESSES.bob, isUserCall: true, sentUgnot: 50000 },
      id,
      computeCommitment(DEMO_ADDRESSES.bob, id, 520000, 'bob-rev-222'),
    );
    sim.commitBid(
      { address: DEMO_ADDRESSES.carol, isUserCall: true, sentUgnot: 50000 },
      id,
      computeCommitment(DEMO_ADDRESSES.carol, id, 600000, 'carol-rev-3'),
    );

    sim.advanceBlocks(11);
    sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 450000, 'alice-rev-1');
    sim.revealBid({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id, 520000, 'bob-rev-222');
    // Carol skips reveal -> 50k bond forfeited

    sim.advanceBlocks(10);
    const res = sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    expect(res.winner).toBe(DEMO_ADDRESSES.alice);
    expect(res.clearingPriceUgnot).toBe(520000);

    const view = sim.getAuctionView(id);
    expect(view.totalDepositsUgnot - view.forfeitedUgnot).toBe(view.refundableUgnot);
    expect(sim.withdrawRefund({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id)).toBe(50000);
    expect(sim.withdrawRefund({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id)).toBe(50000);
    expect(sim.claimProceeds({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id)).toBe(520000);
    // Seller gets (700k - 520k) + 50k forfeited = 230k
    expect(sim.claimProceeds({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id)).toBe(230000);
    expect(sim.getStats().totalLockedUgnot).toBe(0);
  });

  it('rejects settlement before revealEndHeight and double settlement', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim);
    sim.advanceBlocks(15);
    expect(() => sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id)).toThrow(
      /before reveal window ends/,
    );
    sim.advanceBlocks(10);
    sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    expect(() => sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id)).toThrow(
      /already settled/,
    );
  });

  it('rejects WithdrawRefund double-claim and CodeRealm withdrawal', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim);
    sim.commitBid(
      { address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 300000 },
      id,
      computeCommitment(DEMO_ADDRESSES.alice, id, 250000, 'alice-salt-1'),
    );
    sim.advanceBlocks(11);
    sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 250000, 'alice-salt-1');
    sim.advanceBlocks(10);
    sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);

    expect(() => sim.withdrawRefund({ address: DEMO_ADDRESSES.alice, isUserCall: false }, id)).toThrow(/EOA/);
    expect(sim.withdrawRefund({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id)).toBe(200000);
    expect(() => sim.withdrawRefund({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id)).toThrow(
      /already withdrawn/,
    );
  });
});

describe('Seeded Realm, Render(), JSON & CLI Generator', () => {
  it('initializes seeded rounds across REVEAL_OPEN, SETTLED, and COMMIT_OPEN phases', () => {
    const sim = createSeededSealedAuctionRealm();
    const views = sim.listAuctionViews();
    expect(views.length).toBe(3);
    expect(sim.getAuctionView(1).status).toBe('REVEAL_OPEN');
    expect(sim.getAuctionView(2).status).toBe('SETTLED');
    expect(sim.getAuctionView(3).status).toBe('COMMIT_OPEN');
  });

  it('renders valid markdown for /, round/:id, audit, safety, and 404 routes', () => {
    const sim = createSeededSealedAuctionRealm();
    expect(sim.render('')).toContain('SealedAuction — Commit-Reveal Vickrey Auction Realm');
    expect(sim.render('round/1')).toContain('Onyx Validator Delegation Slot #12');
    expect(sim.render('round/2')).toContain('Gno RPC Indexer Security Audit');
    expect(sim.render('audit')).toContain('Tamper-Evident Audit Ledger');
    expect(sim.render('safety')).toContain('Domain-Separated SHA-256 Seal');
    expect(sim.render('round/999')).toContain('404');
    expect(sim.render('unknown')).toContain('404');
  });

  it('produces valid GetAuctionJSON payload with commits array', () => {
    const sim = createSeededSealedAuctionRealm();
    const parsed = JSON.parse(sim.getAuctionJSON(2));
    expect(parsed.id).toBe(2);
    expect(parsed.mode).toBe('REVERSE');
    expect(parsed.clearingPriceUgnot).toBe(620000);
    expect(parsed.commits).toHaveLength(2);
  });

  it('builds copy-ready PowerShell gnokey commands with builder address and realm path', () => {
    const cmds = buildGnokeyCommands('onyx-1');
    expect(cmds.addpkgPs).toContain(`gno.land/r/${BUILDER_ADDRESS}/sealedauction`);
    expect(cmds.addpkgPs).toContain('-chainid "onyx-1"');
    expect(cmds.createForwardPs).toContain('CreateAuction');
    expect(cmds.commitBidPs).toContain('CommitBid');
    expect(cmds.revealBidPs).toContain('RevealBid');
    expect(cmds.settleAuctionPs).toContain('SettleAuction');
    expect(cmds.withdrawRefundPs).toContain('WithdrawRefund');
    expect(cmds.claimProceedsPs).toContain('ClaimProceeds');
    expect(cmds.qevalJsonPs).toContain('GetAuctionJSON');
  });

  it('switches gnokey presets cleanly between test12 and gnoland-1', () => {
    const test12 = buildGnokeyCommands('test-latest');
    const mainnet = buildGnokeyCommands('gnoland-1');
    expect(test12.addpkgPs).toContain('-chainid "test12"');
    expect(mainnet.addpkgPs).toContain('-chainid "gnoland-1"');
    expect(mainnet.qrenderPs).toContain('https://rpc.gno.land:443');
  });
});

describe('Additional Conservation, Reverse Edge Cases & Audit Chain', () => {
  it('verifies continuous SHA-256 audit hash chaining across all mutations', () => {
    const sim = createSeededSealedAuctionRealm();
    const chronological = [...sim.listAudits()].reverse();
    expect(chronological.length).toBeGreaterThanOrEqual(10);
    for (let i = 1; i < chronological.length; i++) {
      expect(chronological[i].prevDigest).toBe(chronological[i - 1].digest);
      expect(chronological[i].seq).toBe(chronological[i - 1].seq + 1);
    }
  });

  it('rejects REVERSE quote exceeding max budget ceiling during reveal', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = sim.createAuction(
      { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 500000 },
      'Budget Ceiling Tender',
      '',
      'REVERSE',
      500000,
      50000,
      1000,
      1010,
      1020,
    );
    const h = computeCommitment(DEMO_ADDRESSES.alice, id, 550000, 'alice-over-1');
    sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 50000 }, id, h);
    sim.advanceBlocks(11);
    expect(() =>
      sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 550000, 'alice-over-1'),
    ).toThrow(/max budget ceiling/);
  });

  it('clears single-bidder REVERSE auction at max budget ceiling', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = sim.createAuction(
      { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 600000 },
      'Single Supplier Reverse',
      '',
      'REVERSE',
      600000,
      50000,
      1000,
      1010,
      1020,
    );
    const h = computeCommitment(DEMO_ADDRESSES.bob, id, 410000, 'bob-single-1');
    sim.commitBid({ address: DEMO_ADDRESSES.bob, isUserCall: true, sentUgnot: 50000 }, id, h);
    sim.advanceBlocks(11);
    sim.revealBid({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id, 410000, 'bob-single-1');
    sim.advanceBlocks(10);

    const res = sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    expect(res.winner).toBe(DEMO_ADDRESSES.bob);
    expect(res.clearingPriceUgnot).toBe(600000);
    expect(sim.claimProceeds({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id)).toBe(600000);
    expect(sim.withdrawRefund({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id)).toBe(50000);
    expect(() => sim.claimProceeds({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id)).toThrow(
      /no claimable proceeds/,
    );
  });

  it('rejects pre-settlement WithdrawRefund and stranger ClaimProceeds', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim);
    sim.commitBid(
      { address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 250000 },
      id,
      computeCommitment(DEMO_ADDRESSES.alice, id, 200000, 'alice-pre-1'),
    );
    expect(() => sim.withdrawRefund({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id)).toThrow(
      /not yet settled/,
    );
    sim.advanceBlocks(21);
    sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    expect(() => sim.claimProceeds({ address: DEMO_ADDRESSES.dave, isUserCall: true }, id)).toThrow(
      /no claimable proceeds/,
    );
  });

  it('rejects FORWARD bid below reserve floor even if deposit is larger', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim, 200000, 100000);
    const h = computeCommitment(DEMO_ADDRESSES.alice, id, 150000, 'alice-low-1');
    sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 250000 }, id, h);
    sim.advanceBlocks(11);
    expect(() =>
      sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 150000, 'alice-low-1'),
    ).toThrow(/below reserveUgnot floor/);
  });

  it('rejects seller ClaimProceeds double-claim and CodeRealm ClaimProceeds', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim, 100000, 100000);
    sim.commitBid(
      { address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 300000 },
      id,
      computeCommitment(DEMO_ADDRESSES.alice, id, 250000, 'alice-sal-1'),
    );
    sim.advanceBlocks(11);
    sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 250000, 'alice-sal-1');
    sim.advanceBlocks(10);
    sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);

    expect(() => sim.claimProceeds({ address: DEMO_ADDRESSES.seller, isUserCall: false }, id)).toThrow(/EOA/);
    expect(sim.claimProceeds({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id)).toBe(100000);
    expect(() => sim.claimProceeds({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id)).toThrow(
      /no claimable proceeds/,
    );
  });

  it('tracks winner balance and bidder refund balance accurately', () => {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = setupForwardRound(sim, 100000, 100000);
    sim.commitBid(
      { address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 450000 },
      id,
      computeCommitment(DEMO_ADDRESSES.alice, id, 400000, 'alice-bal-1'),
    );
    sim.commitBid(
      { address: DEMO_ADDRESSES.bob, isUserCall: true, sentUgnot: 280000 },
      id,
      computeCommitment(DEMO_ADDRESSES.bob, id, 250000, 'bob-bal-222'),
    );
    sim.advanceBlocks(11);
    sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 400000, 'alice-bal-1');
    sim.revealBid({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id, 250000, 'bob-bal-222');
    sim.advanceBlocks(10);
    sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);

    sim.withdrawRefund({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id);
    sim.withdrawRefund({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id);
    sim.claimProceeds({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);

    expect(sim.getBalance(DEMO_ADDRESSES.alice)).toBe(200000);
    expect(sim.getBalance(DEMO_ADDRESSES.bob)).toBe(280000);
    expect(sim.getBalance(DEMO_ADDRESSES.seller)).toBe(250000);
  });
});
