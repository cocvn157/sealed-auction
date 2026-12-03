import { isValidGnoAddress } from './bech32';
import { sha256Hex } from './sha256';

export const DENOM_UGNOT = 'ugnot';
export const MAX_TITLE_LEN = 96;
export const MAX_NOTE_LEN = 280;
export const MIN_SALT_LEN = 8;
export const MAX_SALT_LEN = 128;
export const MAX_INT64 = 9223372036854775807n;
export const GENESIS_AUDIT_DIGEST =
  '0000000000000000000000000000000000000000000000000000000000000000';

export type AuctionMode = 'FORWARD' | 'REVERSE';
export type AuctionStatus =
  | 'UPCOMING'
  | 'COMMIT_OPEN'
  | 'REVEAL_OPEN'
  | 'READY_TO_SETTLE'
  | 'SETTLED';

export interface CallerContext {
  address: string;
  isUserCall: boolean;
  sentUgnot?: number;
}

export interface BidCommit {
  roundId: number;
  bidder: string;
  commitmentHex: string;
  depositUgnot: number;
  committedHeight: number;
  revealed: boolean;
  bidAmountUgnot: number;
  revealHeight: number;
  revealSeq: number;
  forfeited: boolean;
  refundableUgnot: number;
  refundClaimed: boolean;
}

export interface AuctionRound {
  id: number;
  title: string;
  note: string;
  mode: AuctionMode;
  seller: string;
  reserveUgnot: number;
  minDepositUgnot: number;
  commitStartHeight: number;
  commitEndHeight: number;
  revealEndHeight: number;
  createdAtBlk: number;
  settled: boolean;
  settledAtBlk: number;
  winner: string;
  winningBidUgnot: number;
  clearingPriceUgnot: number;
  sellerEscrowUgnot: number;
  totalDepositsUgnot: number;
  forfeitedUgnot: number;
  refundableUgnot: number;
  winnerPaidFromDepositUgnot: number;
  sellerClaimableUgnot: number;
  winnerClaimableUgnot: number;
  totalWithdrawnUgnot: number;
  commitCount: number;
  revealedCount: number;
  forfeitedCount: number;
  nextRevealSeq: number;
  commitKeys: string[];
}

export interface AuctionView extends AuctionRound {
  status: AuctionStatus;
  commits: BidCommit[];
}

export interface AuditEntry {
  seq: number;
  height: number;
  action: string;
  roundId: number;
  actor: string;
  amountUgnot: number;
  note: string;
  prevDigest: string;
  digest: string;
}

export interface RealmStats {
  chainId: string;
  blockHeight: number;
  roundCount: number;
  commitCount: number;
  auditCount: number;
  totalBidderDepositUgnot: number;
  totalForfeitedUgnot: number;
  totalRefundedUgnot: number;
  totalClearedUgnot: number;
  totalLockedUgnot: number;
  latestAuditDigest: string;
}

export const DEMO_ADDRESSES = {
  seller: 'g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4',
  alice: 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj',
  bob: 'g10p5yt46ypn5wey48zqevauwjlyaghh5vtdz7yg',
  carol: 'g1ecely4gjy0yl6s9kt409ll330q9hk2lj9ls3ec',
  dave: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5',
} as const;

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    throw new Error(msg);
  }
}

function assertSafeInt(n: number, label: string): number {
  assert(Number.isInteger(n), `${label} must be an integer`);
  assert(n >= 0, `negative ugnot amount not permitted (${label})`);
  assert(BigInt(n) <= MAX_INT64, `int64 overflow in ugnot accounting (${label})`);
  return n;
}

function safeAdd(a: number, b: number): number {
  assertSafeInt(a, 'a');
  assertSafeInt(b, 'b');
  const sum = BigInt(a) + BigInt(b);
  assert(sum <= MAX_INT64, 'int64 overflow in ugnot accounting');
  return Number(sum);
}

function safeSub(a: number, b: number): number {
  assertSafeInt(a, 'a');
  assertSafeInt(b, 'b');
  assert(a >= b, 'int64 underflow in ugnot accounting');
  return a - b;
}

function isValidHex64(hex: string): boolean {
  return /^[0-9a-f]{64}$/.test(hex);
}

function shortDigest(d: string): string {
  if (d.length <= 16) return d;
  return `${d.slice(0, 10)}...${d.slice(-6)}`;
}

function shortAddr(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 8)}...${addr.slice(-4)}`;
}

export function computeCommitment(
  bidder: string,
  roundId: number,
  amountUgnot: number,
  salt: string,
): string {
  const cleanBidder = bidder.trim();
  const preimage = `sealedauction:v1|${cleanBidder}|${roundId}|${amountUgnot}|${salt}`;
  return sha256Hex(preimage);
}

export function getAuctionStatusAt(round: AuctionRound, height: number): AuctionStatus {
  if (round.settled) return 'SETTLED';
  if (height < round.commitStartHeight) return 'UPCOMING';
  if (height <= round.commitEndHeight) return 'COMMIT_OPEN';
  if (height <= round.revealEndHeight) return 'REVEAL_OPEN';
  return 'READY_TO_SETTLE';
}

export class SealedAuctionRealm {
  public readonly chainId: string;
  public blockHeight: number;
  private rounds = new Map<number, AuctionRound>();
  private commits = new Map<string, BidCommit>();
  private audits: AuditEntry[] = [];
  private balances = new Map<string, number>();
  private nextRoundId = 1;
  private nextAuditSeq = 1;
  private latestAuditDigest = GENESIS_AUDIT_DIGEST;

  private totalBidderDepositUgnot = 0;
  private totalForfeitedUgnot = 0;
  private totalRefundedUgnot = 0;
  private totalClearedUgnot = 0;
  private totalLockedUgnot = 0;

  constructor(chainId = 'onyx-1', initialHeight = 104300) {
    this.chainId = chainId;
    this.blockHeight = initialHeight;
  }

  public advanceBlocks(blocks: number): number {
    assert(Number.isInteger(blocks) && blocks > 0, 'blocks must be positive integer');
    this.blockHeight += blocks;
    return this.blockHeight;
  }

  public setBlockHeight(height: number): number {
    assert(Number.isInteger(height) && height >= this.blockHeight, 'cannot rewind block height');
    this.blockHeight = height;
    return this.blockHeight;
  }

  public getBalance(addr: string): number {
    return this.balances.get(addr) ?? 0;
  }

  private creditBalance(addr: string, amount: number): void {
    const prev = this.balances.get(addr) ?? 0;
    this.balances.set(addr, safeAdd(prev, amount));
  }

  private commitKey(roundId: number, bidder: string): string {
    return `${roundId}:${bidder}`;
  }

  private appendAudit(
    action: string,
    roundId: number,
    actor: string,
    amountUgnot: number,
    note: string,
  ): void {
    const seq = this.nextAuditSeq++;
    const prev = this.latestAuditDigest;
    const payload = `${prev}|${seq}|${this.blockHeight}|${action}|${roundId}|${actor}|${amountUgnot}|${note}`;
    const digest = sha256Hex(payload);
    this.audits.push({
      seq,
      height: this.blockHeight,
      action,
      roundId,
      actor,
      amountUgnot,
      note,
      prevDigest: prev,
      digest,
    });
    this.latestAuditDigest = digest;
  }

  public createAuction(
    ctx: CallerContext,
    title: string,
    note: string,
    modeRaw: string,
    reserveUgnot: number,
    minDepositUgnot: number,
    commitStartHeight: number,
    commitEndHeight: number,
    revealEndHeight: number,
  ): number {
    assert(ctx.isUserCall, 'CreateAuction must be called directly by an EOA (maketx call)');
    assert(isValidGnoAddress(ctx.address), 'invalid seller address');

    const cleanTitle = title.trim();
    const cleanNote = note.trim();
    assert(cleanTitle.length >= 3 && cleanTitle.length <= MAX_TITLE_LEN, 'title must be 3..96 chars');
    assert(cleanNote.length <= MAX_NOTE_LEN, 'note must be <= 280 chars');

    const upperMode = modeRaw.trim().toUpperCase();
    assert(upperMode === 'FORWARD' || upperMode === 'REVERSE', 'mode must be FORWARD or REVERSE');
    const mode = upperMode as AuctionMode;

    assertSafeInt(reserveUgnot, 'reserveUgnot');
    assert(reserveUgnot > 0, 'reserveUgnot must be positive');
    assertSafeInt(minDepositUgnot, 'minDepositUgnot');
    assert(minDepositUgnot > 0, 'minDepositUgnot must be positive');

    assert(Number.isInteger(commitStartHeight) && commitStartHeight >= this.blockHeight, 'commitStartHeight must be >= current chain height');
    assert(Number.isInteger(commitEndHeight) && commitEndHeight > commitStartHeight, 'commitEndHeight must exceed commitStartHeight');
    assert(Number.isInteger(revealEndHeight) && revealEndHeight > commitEndHeight, 'revealEndHeight must exceed commitEndHeight');

    const attached = ctx.sentUgnot ?? 0;
    assertSafeInt(attached, 'attached');
    let sellerEscrow = 0;
    if (mode === 'REVERSE') {
      assert(attached === reserveUgnot, 'REVERSE procurement auction requires exact attached ugnot == reserveUgnot budget');
      sellerEscrow = attached;
      this.totalLockedUgnot = safeAdd(this.totalLockedUgnot, sellerEscrow);
    } else {
      assert(attached === 0, 'FORWARD auction creation does not accept attached ugnot');
    }

    const roundId = this.nextRoundId++;
    const round: AuctionRound = {
      id: roundId,
      title: cleanTitle,
      note: cleanNote,
      mode,
      seller: ctx.address,
      reserveUgnot,
      minDepositUgnot,
      commitStartHeight,
      commitEndHeight,
      revealEndHeight,
      createdAtBlk: this.blockHeight,
      settled: false,
      settledAtBlk: 0,
      winner: '',
      winningBidUgnot: 0,
      clearingPriceUgnot: 0,
      sellerEscrowUgnot: sellerEscrow,
      totalDepositsUgnot: 0,
      forfeitedUgnot: 0,
      refundableUgnot: 0,
      winnerPaidFromDepositUgnot: 0,
      sellerClaimableUgnot: 0,
      winnerClaimableUgnot: 0,
      totalWithdrawnUgnot: 0,
      commitCount: 0,
      revealedCount: 0,
      forfeitedCount: 0,
      nextRevealSeq: 0,
      commitKeys: [],
    };

    this.rounds.set(roundId, round);
    this.appendAudit('AUCTION_CREATED', roundId, ctx.address, sellerEscrow, `${mode} | ${cleanTitle}`);
    return roundId;
  }

  public commitBid(ctx: CallerContext, roundId: number, commitmentHex: string): void {
    assert(ctx.isUserCall, 'CommitBid must be called directly by an EOA (maketx call)');
    assert(isValidGnoAddress(ctx.address), 'invalid bidder address');

    const r = this.mustGetRound(roundId);
    assert(!r.settled, 'auction round already settled');
    assert(ctx.address !== r.seller, 'auction creator cannot bid in own round');

    assert(this.blockHeight >= r.commitStartHeight, 'commit window has not opened yet');
    assert(this.blockHeight <= r.commitEndHeight, 'commit window has closed');

    const cleanHex = commitmentHex.trim().toLowerCase();
    assert(isValidHex64(cleanHex), 'commitmentHex must be a 64-character lowercase SHA-256 hex digest');

    const key = this.commitKey(roundId, ctx.address);
    assert(!this.commits.has(key), 'bidder already committed to this round');

    const deposit = ctx.sentUgnot ?? 0;
    assertSafeInt(deposit, 'deposit');
    assert(deposit >= r.minDepositUgnot, 'deposit below minDepositUgnot');
    if (r.mode === 'FORWARD') {
      assert(deposit >= r.reserveUgnot, 'FORWARD commit deposit must cover reserveUgnot floor');
    }

    const commit: BidCommit = {
      roundId,
      bidder: ctx.address,
      commitmentHex: cleanHex,
      depositUgnot: deposit,
      committedHeight: this.blockHeight,
      revealed: false,
      bidAmountUgnot: 0,
      revealHeight: 0,
      revealSeq: 0,
      forfeited: false,
      refundableUgnot: 0,
      refundClaimed: false,
    };

    this.commits.set(key, commit);
    r.commitKeys.push(key);
    r.commitCount++;
    r.totalDepositsUgnot = safeAdd(r.totalDepositsUgnot, deposit);
    this.totalBidderDepositUgnot = safeAdd(this.totalBidderDepositUgnot, deposit);
    this.totalLockedUgnot = safeAdd(this.totalLockedUgnot, deposit);

    this.appendAudit('BID_COMMITTED', roundId, ctx.address, deposit, `seal=${cleanHex.slice(0, 12)}`);
  }

  public revealBid(ctx: CallerContext, roundId: number, amountUgnot: number, salt: string): void {
    assert(ctx.isUserCall, 'RevealBid must be called directly by an EOA');
    assert(isValidGnoAddress(ctx.address), 'invalid bidder address');

    const r = this.mustGetRound(roundId);
    assert(!r.settled, 'auction round already settled');
    assert(this.blockHeight > r.commitEndHeight, 'cannot reveal before commit window closes');
    assert(this.blockHeight <= r.revealEndHeight, 'reveal window has expired; deposit subject to forfeit');

    const c = this.mustGetCommit(roundId, ctx.address);
    assert(!c.revealed, 'bid already revealed');
    assert(!c.forfeited, 'commitment already forfeited');
    assert(salt.length >= MIN_SALT_LEN && salt.length <= MAX_SALT_LEN, 'salt must be 8..128 chars');
    assertSafeInt(amountUgnot, 'amountUgnot');
    assert(amountUgnot > 0, 'revealed bid amount must be positive');

    if (r.mode === 'FORWARD') {
      assert(amountUgnot >= r.reserveUgnot, 'FORWARD bid below reserveUgnot floor');
      assert(amountUgnot <= c.depositUgnot, 'FORWARD bid exceeds locked commit deposit');
    } else {
      assert(amountUgnot <= r.reserveUgnot, 'REVERSE quote exceeds max budget ceiling');
    }

    const expected = computeCommitment(ctx.address, roundId, amountUgnot, salt);
    assert(expected === c.commitmentHex, 'commitment verification failed: wrong amount, bidder, or salt');

    r.nextRevealSeq++;
    c.revealed = true;
    c.bidAmountUgnot = amountUgnot;
    c.revealHeight = this.blockHeight;
    c.revealSeq = r.nextRevealSeq;
    r.revealedCount++;

    this.appendAudit(
      'BID_REVEALED',
      roundId,
      ctx.address,
      amountUgnot,
      `seq=${c.revealSeq} height=${this.blockHeight}`,
    );
  }

  public settleAuction(ctx: CallerContext, roundId: number): { winner: string; clearingPriceUgnot: number } {
    assert(ctx.isUserCall, 'SettleAuction must be called directly by an EOA');
    const r = this.mustGetRound(roundId);
    assert(!r.settled, 'auction round already settled');
    assert(this.blockHeight > r.revealEndHeight, 'cannot settle before reveal window ends');

    const revealed: BidCommit[] = [];
    let forfeitedTotal = 0;
    let forfeitedCount = 0;

    for (const key of r.commitKeys) {
      const c = this.commits.get(key);
      assert(Boolean(c), 'corrupt commit entry');
      if (c!.revealed) {
        revealed.push(c!);
      } else {
        c!.forfeited = true;
        c!.refundableUgnot = 0;
        forfeitedTotal = safeAdd(forfeitedTotal, c!.depositUgnot);
        forfeitedCount++;
      }
    }

    revealed.sort((a, b) => {
      if (a.bidAmountUgnot !== b.bidAmountUgnot) {
        return r.mode === 'FORWARD'
          ? b.bidAmountUgnot - a.bidAmountUgnot
          : a.bidAmountUgnot - b.bidAmountUgnot;
      }
      return a.revealSeq - b.revealSeq;
    });

    let winner = '';
    let winningBid = 0;
    let clearingPrice = 0;
    let winnerPaidFromDeposit = 0;
    let sellerClaimable = 0;
    let winnerClaimable = 0;
    let refundableTotal = 0;

    if (revealed.length === 0) {
      sellerClaimable = r.mode === 'REVERSE'
        ? safeAdd(r.sellerEscrowUgnot, forfeitedTotal)
        : forfeitedTotal;
    } else {
      const winCommit = revealed[0];
      winner = winCommit.bidder;
      winningBid = winCommit.bidAmountUgnot;
      clearingPrice = revealed.length >= 2 ? revealed[1].bidAmountUgnot : r.reserveUgnot;

      if (r.mode === 'FORWARD') {
        assert(clearingPrice >= r.reserveUgnot && clearingPrice <= winCommit.depositUgnot, 'invalid forward clearing price');
        winnerPaidFromDeposit = clearingPrice;
        winCommit.refundableUgnot = safeSub(winCommit.depositUgnot, clearingPrice);
        refundableTotal = safeAdd(refundableTotal, winCommit.refundableUgnot);

        for (let i = 1; i < revealed.length; i++) {
          revealed[i].refundableUgnot = revealed[i].depositUgnot;
          refundableTotal = safeAdd(refundableTotal, revealed[i].refundableUgnot);
        }
        sellerClaimable = safeAdd(clearingPrice, forfeitedTotal);
        const expectedRefundable = safeSub(safeSub(r.totalDepositsUgnot, forfeitedTotal), winnerPaidFromDeposit);
        assert(refundableTotal === expectedRefundable, 'forward deposit conservation mismatch');
      } else {
        assert(clearingPrice > 0 && clearingPrice <= r.sellerEscrowUgnot, 'invalid reverse clearing price');
        for (const item of revealed) {
          item.refundableUgnot = item.depositUgnot;
          refundableTotal = safeAdd(refundableTotal, item.refundableUgnot);
        }
        winnerClaimable = clearingPrice;
        const surplusBudget = safeSub(r.sellerEscrowUgnot, clearingPrice);
        sellerClaimable = safeAdd(surplusBudget, forfeitedTotal);
        const expectedRefundable = safeSub(r.totalDepositsUgnot, forfeitedTotal);
        assert(refundableTotal === expectedRefundable, 'reverse deposit conservation mismatch');
      }
    }

    r.settled = true;
    r.settledAtBlk = this.blockHeight;
    r.winner = winner;
    r.winningBidUgnot = winningBid;
    r.clearingPriceUgnot = clearingPrice;
    r.forfeitedUgnot = forfeitedTotal;
    r.forfeitedCount = forfeitedCount;
    r.refundableUgnot = refundableTotal;
    r.winnerPaidFromDepositUgnot = winnerPaidFromDeposit;
    r.sellerClaimableUgnot = sellerClaimable;
    r.winnerClaimableUgnot = winnerClaimable;

    this.totalForfeitedUgnot = safeAdd(this.totalForfeitedUgnot, forfeitedTotal);
    this.totalClearedUgnot = safeAdd(this.totalClearedUgnot, clearingPrice);

    this.appendAudit(
      'AUCTION_SETTLED',
      roundId,
      ctx.address,
      clearingPrice,
      `winner=${winner || 'NONE'} clearing=${clearingPrice} forfeited=${forfeitedTotal} refundable=${refundableTotal}`,
    );

    return { winner, clearingPriceUgnot: clearingPrice };
  }

  public withdrawRefund(ctx: CallerContext, roundId: number): number {
    assert(ctx.isUserCall, 'WithdrawRefund must be called directly by an EOA');
    assert(isValidGnoAddress(ctx.address), 'invalid caller address');

    const r = this.mustGetRound(roundId);
    assert(r.settled, 'auction round not yet settled');

    const c = this.mustGetCommit(roundId, ctx.address);
    assert(!c.forfeited, 'unrevealed commitment bond was forfeited');
    assert(!c.refundClaimed, 'refund already withdrawn');

    const amount = c.refundableUgnot;
    assert(amount > 0, 'no refundable ugnot remaining');

    c.refundClaimed = true;
    c.refundableUgnot = 0;
    r.refundableUgnot = safeSub(r.refundableUgnot, amount);
    r.totalWithdrawnUgnot = safeAdd(r.totalWithdrawnUgnot, amount);
    this.totalRefundedUgnot = safeAdd(this.totalRefundedUgnot, amount);
    this.totalLockedUgnot = safeSub(this.totalLockedUgnot, amount);

    this.appendAudit('REFUND_WITHDRAWN', roundId, ctx.address, amount, r.title);
    this.creditBalance(ctx.address, amount);
    return amount;
  }

  public claimProceeds(ctx: CallerContext, roundId: number): number {
    assert(ctx.isUserCall, 'ClaimProceeds must be called directly by an EOA');
    assert(isValidGnoAddress(ctx.address), 'invalid caller address');

    const r = this.mustGetRound(roundId);
    assert(r.settled, 'auction round not yet settled');

    let amount = 0;
    if (ctx.address === r.seller && r.sellerClaimableUgnot > 0) {
      amount = r.sellerClaimableUgnot;
      r.sellerClaimableUgnot = 0;
    } else if (r.mode === 'REVERSE' && ctx.address === r.winner && r.winnerClaimableUgnot > 0) {
      amount = r.winnerClaimableUgnot;
      r.winnerClaimableUgnot = 0;
    } else {
      throw new Error('no claimable proceeds for caller');
    }

    r.totalWithdrawnUgnot = safeAdd(r.totalWithdrawnUgnot, amount);
    this.totalLockedUgnot = safeSub(this.totalLockedUgnot, amount);

    this.appendAudit('PROCEEDS_CLAIMED', roundId, ctx.address, amount, r.title);
    this.creditBalance(ctx.address, amount);
    return amount;
  }

  public getStats(): RealmStats {
    return {
      chainId: this.chainId,
      blockHeight: this.blockHeight,
      roundCount: this.rounds.size,
      commitCount: this.commits.size,
      auditCount: this.audits.length,
      totalBidderDepositUgnot: this.totalBidderDepositUgnot,
      totalForfeitedUgnot: this.totalForfeitedUgnot,
      totalRefundedUgnot: this.totalRefundedUgnot,
      totalClearedUgnot: this.totalClearedUgnot,
      totalLockedUgnot: this.totalLockedUgnot,
      latestAuditDigest: this.latestAuditDigest,
    };
  }

  public getAuctionView(roundId: number): AuctionView {
    const r = this.mustGetRound(roundId);
    const commits = r.commitKeys
      .map((key) => this.commits.get(key))
      .filter((item): item is BidCommit => Boolean(item))
      .map((item) => ({ ...item }));
    return {
      ...r,
      commitKeys: [...r.commitKeys],
      status: getAuctionStatusAt(r, this.blockHeight),
      commits,
    };
  }

  public listAuctionViews(): AuctionView[] {
    return Array.from(this.rounds.keys())
      .sort((a, b) => b - a)
      .map((id) => this.getAuctionView(id));
  }

  public listAudits(): AuditEntry[] {
    return [...this.audits].reverse().map((a) => ({ ...a }));
  }

  public getAuctionJSON(roundId: number): string {
    const v = this.getAuctionView(roundId);
    const payload = {
      id: v.id,
      title: v.title,
      note: v.note,
      mode: v.mode,
      status: v.status,
      seller: v.seller,
      reserveUgnot: v.reserveUgnot,
      minDepositUgnot: v.minDepositUgnot,
      commitStartHeight: v.commitStartHeight,
      commitEndHeight: v.commitEndHeight,
      revealEndHeight: v.revealEndHeight,
      settled: v.settled,
      settledAtBlk: v.settledAtBlk,
      winner: v.winner,
      winningBidUgnot: v.winningBidUgnot,
      clearingPriceUgnot: v.clearingPriceUgnot,
      sellerEscrowUgnot: v.sellerEscrowUgnot,
      totalDepositsUgnot: v.totalDepositsUgnot,
      forfeitedUgnot: v.forfeitedUgnot,
      refundableUgnot: v.refundableUgnot,
      winnerPaidFromDepositUgnot: v.winnerPaidFromDepositUgnot,
      sellerClaimableUgnot: v.sellerClaimableUgnot,
      winnerClaimableUgnot: v.winnerClaimableUgnot,
      totalWithdrawnUgnot: v.totalWithdrawnUgnot,
      commitCount: v.commitCount,
      revealedCount: v.revealedCount,
      forfeitedCount: v.forfeitedCount,
      commits: v.commits.map((c) => ({
        bidder: c.bidder,
        commitmentHex: c.commitmentHex,
        depositUgnot: c.depositUgnot,
        committedHeight: c.committedHeight,
        revealed: c.revealed,
        bidAmountUgnot: c.bidAmountUgnot,
        revealHeight: c.revealHeight,
        revealSeq: c.revealSeq,
        forfeited: c.forfeited,
        refundableUgnot: c.refundableUgnot,
        refundClaimed: c.refundClaimed,
      })),
    };
    return JSON.stringify(payload);
  }

  public render(path: string): string {
    const clean = path.trim().replace(/^\/+|\/+$/g, '');
    if (clean === '') {
      return this.renderHome();
    }
    const parts = clean.split('/');
    if (parts.length === 2 && parts[0] === 'round') {
      const id = Number.parseInt(parts[1], 10);
      if (!Number.isInteger(id) || id <= 0 || String(id) !== parts[1]) {
        return '# 404 — Invalid Round ID\n\nExpected `/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction:round/<id>`.';
      }
      return this.renderRound(id);
    }
    if (clean === 'audit') return this.renderAudit();
    if (clean === 'safety') return this.renderSafety();
    return '# 404 — Route Not Found\n\nAvailable routes: `/`, `round/<id>`, `audit`, `safety`.';
  }

  private renderHome(): string {
    const stats = this.getStats();
    const lines: string[] = [
      '# SealedAuction — Commit-Reveal Vickrey Auction Realm',
      '',
      'Salted SHA-256 commit-reveal sealed-bid forward and reverse procurement auctions on Gno.land with second-price Vickrey clearing, anti-griefing bond forfeiture, and pull-based refund accounting.',
      '',
      '| Metric | Value |',
      '|---|---|',
      `| Chain / Height | \`${stats.chainId}\` @ \`#${stats.blockHeight}\` |`,
      `| Rounds / Commits | \`${stats.roundCount}\` rounds · \`${stats.commitCount}\` seals |`,
      `| Total Bidder Deposits | \`${stats.totalBidderDepositUgnot} ugnot\` |`,
      `| Cleared Volume | \`${stats.totalClearedUgnot} ugnot\` |`,
      `| Forfeited Griefing Bonds | \`${stats.totalForfeitedUgnot} ugnot\` |`,
      `| Refunded to Bidders | \`${stats.totalRefundedUgnot} ugnot\` |`,
      `| Currently Locked Escrow | \`${stats.totalLockedUgnot} ugnot\` |`,
      `| Audit Chain Head | \`${shortDigest(stats.latestAuditDigest)}\` |`,
      '',
      '## Navigation',
      '',
      '- [Audit Ledger (:audit)](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction:audit)',
      '- [Security & Conservation Invariants (:safety)](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction:safety)',
      '',
      '## Auction Rounds',
      '',
    ];

    const views = this.listAuctionViews();
    if (views.length === 0) {
      lines.push('_No auction rounds created yet. Call `CreateAuction` to open a sealed-bid round._', '');
    } else {
      lines.push(
        '| Round | Title | Mode | Status | Reserve | Deposits | Clearing | Windows | Detail |',
        '|---|---|---|---|---|---|---|---|---|',
      );
      for (const v of views) {
        const clearingText = v.settled ? `${v.clearingPriceUgnot} ugnot` : 'pending';
        lines.push(
          `| #${v.id} | ${v.title} | \`${v.mode}\` | \`${v.status}\` | ${v.reserveUgnot} | ${v.totalDepositsUgnot} | ${clearingText} | C:#${v.commitStartHeight}-${v.commitEndHeight} / R:#${v.revealEndHeight} | [View](:round/${v.id}) |`,
        );
      }
      lines.push('');
    }

    lines.push('## Recent Audit Trail', '', ...this.renderAuditTableLines(6));
    return lines.join('\n');
  }

  private renderRound(id: number): string {
    const r = this.rounds.get(id);
    if (!r) {
      return `# 404 — Round #${id} Not Found\n\n[Back to SealedAuction](:)`;
    }
    const v = this.getAuctionView(id);
    const winText = v.winner ? `\`${v.winner}\`` : '_None_';
    const lines: string[] = [
      `# Round #${v.id} — ${v.title}`,
      '',
      ...(v.note ? [v.note, ''] : []),
      '| Field | Value |',
      '|---|---|',
      `| Mode / Status | \`${v.mode}\` · \`${v.status}\` |`,
      `| Creator | \`${v.seller}\` |`,
      `| Reserve Price | \`${v.reserveUgnot} ugnot\` |`,
      `| Minimum Commit Deposit | \`${v.minDepositUgnot} ugnot\` |`,
      `| Commit Window | \`#${v.commitStartHeight}\` to \`#${v.commitEndHeight}\` |`,
      `| Reveal Deadline | \`#${v.revealEndHeight}\` |`,
      `| Total Bidder Deposits | \`${v.totalDepositsUgnot} ugnot\` (${v.commitCount} commits, ${v.revealedCount} revealed, ${v.forfeitedCount} forfeited) |`,
      `| Forfeited Bonds | \`${v.forfeitedUgnot} ugnot\` |`,
      `| Remaining Bidder Refundable | \`${v.refundableUgnot} ugnot\` |`,
      `| Winner | ${winText} |`,
      `| Winning Bid / Vickrey Clearing | \`${v.winningBidUgnot} ugnot\` / \`${v.clearingPriceUgnot} ugnot\` |`,
      ...(v.settled ? [`| Settled At Block | \`#${v.settledAtBlk}\` |`] : []),
      '',
      '## Sealed Commitments & Reveals',
      '',
    ];

    if (v.commits.length === 0) {
      lines.push('_No sealed commitments submitted yet._', '');
    } else {
      lines.push(
        '| Bidder | Seal Hash | Deposit | State | Revealed Bid | Order | Refundable |',
        '|---|---|---|---|---|---|---|',
      );
      for (const c of v.commits) {
        let state = 'SEALED';
        let bidCol = '-';
        let orderCol = '-';
        if (c.revealed) {
          state = 'REVEALED';
          bidCol = String(c.bidAmountUgnot);
          orderCol = `#${c.revealSeq} @ blk ${c.revealHeight}`;
        } else if (c.forfeited) {
          state = 'FORFEITED';
        }
        const refundCol = c.refundClaimed ? 'CLAIMED' : String(c.refundableUgnot);
        lines.push(
          `| \`${shortAddr(c.bidder)}\` | \`${shortDigest(c.commitmentHex)}\` | ${c.depositUgnot} | \`${state}\` | ${bidCol} | ${orderCol} | ${refundCol} |`,
        );
      }
      lines.push('');
    }

    lines.push('[Back to Dashboard](:) · [Audit Ledger](:audit)');
    return lines.join('\n');
  }

  private renderAudit(): string {
    return [
      '# SealedAuction — Tamper-Evident Audit Ledger',
      '',
      `Chain head digest: \`${this.latestAuditDigest}\``,
      '',
      ...this.renderAuditTableLines(60),
      '',
      '[Back to Dashboard](:)',
    ].join('\n');
  }

  private renderAuditTableLines(limit: number): string[] {
    if (this.audits.length === 0) {
      return ['_No audit entries recorded._'];
    }
    const lines = [
      '| Seq | Block | Action | Round | Actor | Amount | Digest |',
      '|---|---|---|---|---|---|---|',
    ];
    for (const e of this.listAudits().slice(0, limit)) {
      lines.push(
        `| #${e.seq} | ${e.height} | \`${e.action}\` | #${e.roundId} | \`${shortAddr(e.actor)}\` | ${e.amountUgnot} | \`${shortDigest(e.digest)}\` |`,
      );
    }
    return lines;
  }

  private renderSafety(): string {
    return [
      '# SealedAuction — Cryptographic & Accounting Invariants',
      '',
      '1. **Domain-Separated SHA-256 Seal:** `sha256("sealedauction:v1|" + bidder + "|" + roundID + "|" + amountUgnot + "|" + salt)` binds the bidder address and round ID so commitments cannot be copied or replayed across accounts or rounds.',
      '2. **Phase-Locked Windows:** `CommitBid` runs only in `[CommitStartHeight, CommitEndHeight]`; `RevealBid` runs only in `(CommitEndHeight, RevealEndHeight]`; `SettleAuction` runs only after `RevealEndHeight`.',
      '3. **Anti-Griefing Bond Forfeiture:** Unrevealed commits are slashed 100% into `ForfeitedUgnot` at settlement, preventing no-show griefing attacks.',
      '4. **Strict Refund Conservation:** `sum(deposits) - forfeited - winnerPaidFromDeposit == sum(refundable)` is verified on-chain before marking a round settled.',
      '5. **Deterministic Tie-Breaking & Pull-Claim CEI:** Equal bids resolve strictly by earliest `RevealSeq`; `WithdrawRefund` and `ClaimProceeds` require EOA `IsUserCall()` and zero claimable state before `banker.SendCoins`.',
      '',
      '[Back to Dashboard](:)',
    ].join('\n');
  }

  private mustGetRound(roundId: number): AuctionRound {
    const r = this.rounds.get(roundId);
    assert(Boolean(r), 'auction round not found');
    return r!;
  }

  private mustGetCommit(roundId: number, bidder: string): BidCommit {
    const c = this.commits.get(this.commitKey(roundId, bidder));
    assert(Boolean(c), 'commitment not found for bidder in round');
    return c!;
  }
}

export function createSeededSealedAuctionRealm(): SealedAuctionRealm {
  const realm = new SealedAuctionRealm('onyx-1', 104300);

  // Round #1: Forward Vickrey Auction in REVEAL_OPEN phase (ready for interactive demo reveal & settle!)
  const r1 = realm.createAuction(
    { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
    'Onyx Validator Delegation Slot #12',
    'Second-price sealed auction for 250k GNOT foundation delegation slot.',
    'FORWARD',
    100000,
    100000,
    104300,
    104310,
    104325,
  );
  realm.commitBid(
    { address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 550000 },
    r1,
    computeCommitment(DEMO_ADDRESSES.alice, r1, 480000, 'alice-onyx-2026'),
  );
  realm.commitBid(
    { address: DEMO_ADDRESSES.bob, isUserCall: true, sentUgnot: 400000 },
    r1,
    computeCommitment(DEMO_ADDRESSES.bob, r1, 360000, 'bob-onyx-2026'),
  );
  realm.commitBid(
    { address: DEMO_ADDRESSES.carol, isUserCall: true, sentUgnot: 150000 },
    r1,
    computeCommitment(DEMO_ADDRESSES.carol, r1, 410000, 'carol-grief-2026'),
  );

  // Round #2: Reverse Procurement Auction (completed & settled example showing second-lowest clearing + savings)
  const r2 = realm.createAuction(
    { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 800000 },
    'Gno RPC Indexer Security Audit',
    'Reverse sealed-bid procurement tender with 800k ugnot budget ceiling.',
    'REVERSE',
    800000,
    50000,
    104300,
    104310,
    104320,
  );
  realm.commitBid(
    { address: DEMO_ADDRESSES.bob, isUserCall: true, sentUgnot: 50000 },
    r2,
    computeCommitment(DEMO_ADDRESSES.bob, r2, 540000, 'bob-tender-salt-1'),
  );
  realm.commitBid(
    { address: DEMO_ADDRESSES.dave, isUserCall: true, sentUgnot: 50000 },
    r2,
    computeCommitment(DEMO_ADDRESSES.dave, r2, 620000, 'dave-tender-salt-2'),
  );

  // Advance into reveal window of Round #1 and #2
  realm.advanceBlocks(12); // height = 104312

  // Reveal Alice & Bob in Round #1 (Carol stays unrevealed to demonstrate griefing slash on settle)
  realm.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, r1, 480000, 'alice-onyx-2026');
  realm.revealBid({ address: DEMO_ADDRESSES.bob, isUserCall: true }, r1, 360000, 'bob-onyx-2026');

  // Reveal Bob & Dave in Round #2
  realm.revealBid({ address: DEMO_ADDRESSES.bob, isUserCall: true }, r2, 540000, 'bob-tender-salt-1');
  realm.revealBid({ address: DEMO_ADDRESSES.dave, isUserCall: true }, r2, 620000, 'dave-tender-salt-2');

  // Advance to 104321 so Round #2 (revealEnd=104320) can settle while Round #1 (revealEnd=104325) stays REVEAL_OPEN!
  realm.advanceBlocks(9); // height = 104321
  realm.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, r2);
  realm.withdrawRefund({ address: DEMO_ADDRESSES.dave, isUserCall: true }, r2);

  // Round #3: Fresh COMMIT_OPEN Forward round ready for new interactive commits!
  realm.createAuction(
    { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
    'Gnome Tavern Genesis Seal Lot #3',
    'Open commit window for live SHA-256 seal generation and submission.',
    'FORWARD',
    120000,
    120000,
    104321,
    104340,
    104360,
  );

  return realm;
}
