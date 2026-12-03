import React, { useState } from 'react';
import {
  Lock,
  Unlock,
  Gavel,
  Plus,
  ArrowRight,
  Coins,
  CheckCircle2,
} from 'lucide-react';
import {
  DEMO_ADDRESSES,
  computeCommitment,
  type AuctionMode,
  type AuctionStatus,
  type AuctionView,
  type SealedAuctionRealm,
} from '../engine/sealedAuctionRealm';
import { AuctionDiagram } from './AuctionDiagram';

interface AuctionWorkbenchProps {
  realm: SealedAuctionRealm;
  selectedRoundId: number;
  onSelectRound: (id: number) => void;
  onMutate: () => void;
  onFeedback: (type: 'success' | 'error', text: string) => void;
}

const ACTOR_OPTIONS = [
  { label: 'Seller / Buyer (tavern-builder)', address: DEMO_ADDRESSES.seller },
  { label: 'Bidder Alice (g1us84...njlj)', address: DEMO_ADDRESSES.alice },
  { label: 'Bidder Bob (g10p5y...z7yg)', address: DEMO_ADDRESSES.bob },
  { label: 'Bidder Carol (g1ecel...s3ec)', address: DEMO_ADDRESSES.carol },
  { label: 'Bidder Dave (g1jg8m...sqf5)', address: DEMO_ADDRESSES.dave },
];

function badgeClass(status: AuctionStatus): string {
  switch (status) {
    case 'COMMIT_OPEN':
      return 'badge badge-commit';
    case 'REVEAL_OPEN':
      return 'badge badge-reveal';
    case 'READY_TO_SETTLE':
      return 'badge badge-ready';
    case 'SETTLED':
      return 'badge badge-settled';
    default:
      return 'badge badge-neutral';
  }
}

function shortAddr(addr: string): string {
  if (!addr) return '-';
  if (addr.length <= 16) return addr;
  return `${addr.slice(0, 9)}...${addr.slice(-5)}`;
}

export const AuctionWorkbench: React.FC<AuctionWorkbenchProps> = ({
  realm,
  selectedRoundId,
  onSelectRound,
  onMutate,
  onFeedback,
}) => {
  const rounds = realm.listAuctionViews();
  const round: AuctionView =
    rounds.find((r) => r.id === selectedRoundId) ?? rounds[0];

  const [actorAddr, setActorAddr] = useState<string>(DEMO_ADDRESSES.alice);
  const [showCreate, setShowCreate] = useState(false);

  // Commit / Reveal form state
  const [secretBid, setSecretBid] = useState(260000);
  const [depositAmount, setDepositAmount] = useState(300000);
  const [salt, setSalt] = useState('sealed-salt-2026');

  // Create auction form state
  const [newTitle, setNewTitle] = useState('Treasury Grant Allocation #4');
  const [newNote, setNewNote] = useState('Salted commit-reveal Vickrey auction round.');
  const [newMode, setNewMode] = useState<AuctionMode>('FORWARD');
  const [newReserve, setNewReserve] = useState(100000);
  const [newMinDeposit, setNewMinDeposit] = useState(100000);
  const [newCommitSpan, setNewCommitSpan] = useState(15);
  const [newRevealSpan, setNewRevealSpan] = useState(15);

  const liveCommitment = round
    ? computeCommitment(actorAddr, round.id, secretBid, salt)
    : '';

  const myCommit = round?.commits.find((c) => c.bidder === actorAddr);

  const runAction = (fn: () => string) => {
    try {
      const msg = fn();
      onMutate();
      onFeedback('success', msg);
    } catch (err) {
      onFeedback('error', (err as Error).message);
    }
  };

  const handleCreateAuction = (e: React.FormEvent) => {
    e.preventDefault();
    runAction(() => {
      const start = realm.blockHeight;
      const commitEnd = start + newCommitSpan;
      const revealEnd = commitEnd + newRevealSpan;
      const id = realm.createAuction(
        {
          address: DEMO_ADDRESSES.seller,
          isUserCall: true,
          sentUgnot: newMode === 'REVERSE' ? newReserve : 0,
        },
        newTitle,
        newNote,
        newMode,
        newReserve,
        newMinDeposit,
        start,
        commitEnd,
        revealEnd,
      );
      onSelectRound(id);
      setShowCreate(false);
      return `Opened ${newMode} round #${id} (commit #${start}..#${commitEnd}, reveal -> #${revealEnd}).`;
    });
  };

  const handleCommit = () => {
    if (!round) return;
    runAction(() => {
      realm.commitBid(
        { address: actorAddr, isUserCall: true, sentUgnot: depositAmount },
        round.id,
        liveCommitment,
      );
      return `Committed seal ${liveCommitment.slice(0, 12)}... with ${depositAmount.toLocaleString('en-US')} ugnot collateral.`;
    });
  };

  const handleReveal = () => {
    if (!round) return;
    runAction(() => {
      realm.revealBid(
        { address: actorAddr, isUserCall: true },
        round.id,
        secretBid,
        salt,
      );
      return `Revealed ${secretBid.toLocaleString('en-US')} ugnot for ${shortAddr(actorAddr)} in round #${round.id}.`;
    });
  };

  const handleSettle = () => {
    if (!round) return;
    runAction(() => {
      const res = realm.settleAuction(
        { address: actorAddr, isUserCall: true },
        round.id,
      );
      return res.winner
        ? `Settled round #${round.id}: winner ${shortAddr(res.winner)} clears at ${res.clearingPriceUgnot.toLocaleString('en-US')} ugnot.`
        : `Settled round #${round.id} with 0 revealed bids.`;
    });
  };

  const handleWithdrawRefund = (bidder: string) => {
    if (!round) return;
    runAction(() => {
      const amt = realm.withdrawRefund({ address: bidder, isUserCall: true }, round.id);
      return `Withdrew ${amt.toLocaleString('en-US')} ugnot refund to ${shortAddr(bidder)}.`;
    });
  };

  const handleClaimProceeds = (claimer: string) => {
    if (!round) return;
    runAction(() => {
      const amt = realm.claimProceeds({ address: claimer, isUserCall: true }, round.id);
      return `Claimed ${amt.toLocaleString('en-US')} ugnot proceeds to ${shortAddr(claimer)}.`;
    });
  };

  const handleJumpNextPhase = () => {
    if (!round) return;
    runAction(() => {
      if (realm.blockHeight <= round.commitEndHeight) {
        const delta = round.commitEndHeight - realm.blockHeight + 1;
        realm.advanceBlocks(delta);
        return `Advanced +${delta} blocks into REVEAL_OPEN (#${realm.blockHeight}).`;
      }
      if (realm.blockHeight <= round.revealEndHeight) {
        const delta = round.revealEndHeight - realm.blockHeight + 1;
        realm.advanceBlocks(delta);
        return `Advanced +${delta} blocks past RevealEndHeight -> READY_TO_SETTLE (#${realm.blockHeight}).`;
      }
      realm.advanceBlocks(5);
      return `Advanced +5 blocks to #${realm.blockHeight}.`;
    });
  };

  if (!round) {
    return null;
  }

  const conservationRight =
    round.mode === 'FORWARD'
      ? round.totalDepositsUgnot - round.forfeitedUgnot - round.winnerPaidFromDepositUgnot
      : round.totalDepositsUgnot - round.forfeitedUgnot;

  return (
    <div className="two-col-asymmetric">
      {/* Left column: Round ledger + SVG clearing visualization + commits table */}
      <div className="stack-md">
        <div className="panel stack-md">
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <div>
              <h2 className="panel-title">
                Round #{round.id} — {round.title}
              </h2>
              <p className="panel-subtitle">{round.note}</p>
            </div>
            <div className="row-wrap">
              <span className="badge badge-neutral">{round.mode}</span>
              <span className={badgeClass(round.status)}>{round.status}</span>
            </div>
          </div>

          <div className="phase-rail">
            <div
              className={`phase-step ${
                round.status === 'COMMIT_OPEN'
                  ? 'active'
                  : realm.blockHeight > round.commitEndHeight
                    ? 'done'
                    : ''
              }`}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>1. Commit window</span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                #{round.commitStartHeight} - #{round.commitEndHeight}
              </span>
            </div>
            <div
              className={`phase-step ${
                round.status === 'REVEAL_OPEN'
                  ? 'active'
                  : realm.blockHeight > round.revealEndHeight
                    ? 'done'
                    : ''
              }`}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>2. Reveal window</span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                #{round.commitEndHeight + 1} - #{round.revealEndHeight}
              </span>
            </div>
            <div
              className={`phase-step ${
                round.status === 'SETTLED'
                  ? 'done'
                  : round.status === 'READY_TO_SETTLE'
                    ? 'active'
                    : ''
              }`}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>3. Vickrey settle</span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                &gt; #{round.revealEndHeight}
              </span>
            </div>
          </div>

          <AuctionDiagram round={round} />

          {/* Deposit & Refund Conservation Ledger */}
          <div
            className="notice-bar"
            style={{ flexWrap: 'wrap', backgroundColor: 'var(--surface-raised)' }}
          >
            <div className="row-wrap" style={{ gap: 16 }}>
              <span>
                Deposits: <strong className="mono">{round.totalDepositsUgnot.toLocaleString('en-US')}</strong>
              </span>
              <span>
                Forfeited: <strong className="mono">{round.forfeitedUgnot.toLocaleString('en-US')}</strong>
              </span>
              {round.mode === 'FORWARD' && (
                <span>
                  Clearing paid:{' '}
                  <strong className="mono">{round.winnerPaidFromDepositUgnot.toLocaleString('en-US')}</strong>
                </span>
              )}
              <span>
                Net bidder refundable:{' '}
                <strong className="mono">{conservationRight.toLocaleString('en-US')} ugnot</strong>
              </span>
            </div>

            {round.settled && (
              <span className="row-wrap" style={{ gap: 6, color: 'var(--emerald)', fontWeight: 500 }}>
                <CheckCircle2 size={14} strokeWidth={1.5} />
                Conservation invariant verified
              </span>
            )}
          </div>

          {/* Commitments Table */}
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Bidder</th>
                  <th>SHA-256 Seal</th>
                  <th className="num-col">Deposit</th>
                  <th>State</th>
                  <th className="num-col">Revealed Bid</th>
                  <th className="num-col">Refundable</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {round.commits.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                      No sealed commitments submitted to Round #{round.id} yet
                    </td>
                  </tr>
                ) : (
                  round.commits.map((c) => {
                    const isWinner = round.winner === c.bidder;
                    return (
                      <tr key={c.bidder}>
                        <td className="mono" style={{ fontSize: 12 }}>
                          {shortAddr(c.bidder)}
                          {isWinner ? ' (Winner)' : ''}
                        </td>
                        <td className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {c.commitmentHex.slice(0, 12)}...
                        </td>
                        <td className="num-col">{c.depositUgnot.toLocaleString('en-US')}</td>
                        <td>
                          {c.forfeited ? (
                            <span className="badge badge-forfeited">FORFEITED</span>
                          ) : c.revealed ? (
                            <span className="badge badge-settled">
                              REVEALED #{c.revealSeq}
                            </span>
                          ) : (
                            <span className="badge badge-commit">SEALED</span>
                          )}
                        </td>
                        <td className="num-col">
                          {c.revealed ? c.bidAmountUgnot.toLocaleString('en-US') : '-'}
                        </td>
                        <td className="num-col">
                          {c.refundClaimed
                            ? 'Claimed'
                            : c.refundableUgnot.toLocaleString('en-US')}
                        </td>
                        <td>
                          {round.settled && !c.forfeited && !c.refundClaimed && c.refundableUgnot > 0 ? (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => handleWithdrawRefund(c.bidder)}
                            >
                              Withdraw
                            </button>
                          ) : (
                            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Post-settlement Seller / Reverse Winner Proceeds Bar */}
          {round.settled && (round.sellerClaimableUgnot > 0 || round.winnerClaimableUgnot > 0) && (
            <div className="notice-bar success">
              <span>
                Settled proceeds ready for pull-claim:{' '}
                {round.sellerClaimableUgnot > 0 && (
                  <strong className="mono">
                    Creator={round.sellerClaimableUgnot.toLocaleString('en-US')} ugnot
                  </strong>
                )}
                {round.winnerClaimableUgnot > 0 && (
                  <strong className="mono" style={{ marginLeft: 12 }}>
                    Supplier={round.winnerClaimableUgnot.toLocaleString('en-US')} ugnot
                  </strong>
                )}
              </span>
              <div className="row-wrap">
                {round.sellerClaimableUgnot > 0 && (
                  <button
                    type="button"
                    className="btn btn-emerald btn-sm"
                    onClick={() => handleClaimProceeds(round.seller)}
                  >
                    <Coins size={14} strokeWidth={1.5} />
                    Claim Creator Proceeds
                  </button>
                )}
                {round.winnerClaimableUgnot > 0 && round.winner && (
                  <button
                    type="button"
                    className="btn btn-emerald btn-sm"
                    onClick={() => handleClaimProceeds(round.winner)}
                  >
                    <Coins size={14} strokeWidth={1.5} />
                    Claim Winner Payout
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right column: Round Picker + Block Clock + Interactive Seal/Reveal Desk */}
      <div className="stack-md">
        <div className="panel stack-sm">
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
            <h3 className="panel-title">Auction Rounds</h3>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowCreate((prev) => !prev)}
            >
              <Plus size={14} strokeWidth={1.5} />
              {showCreate ? 'Close' : 'New Round'}
            </button>
          </div>

          {showCreate && (
            <form
              onSubmit={handleCreateAuction}
              className="stack-sm"
              style={{
                padding: 12,
                borderRadius: 12,
                border: '1px solid var(--border)',
                backgroundColor: 'var(--surface-raised)',
                marginBottom: 8,
              }}
            >
              <div>
                <label className="field-label" htmlFor="new-title">Auction title</label>
                <input
                  id="new-title"
                  className="input"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="new-note">Description</label>
                <input
                  id="new-note"
                  className="input"
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                />
              </div>
              <div className="form-grid-2">
                <div>
                  <label className="field-label" htmlFor="new-mode">Mode</label>
                  <select
                    id="new-mode"
                    className="select"
                    value={newMode}
                    onChange={(e) => setNewMode(e.target.value as AuctionMode)}
                  >
                    <option value="FORWARD">FORWARD (highest wins)</option>
                    <option value="REVERSE">REVERSE (lowest wins)</option>
                  </select>
                </div>
                <div>
                  <label className="field-label" htmlFor="new-reserve">
                    {newMode === 'FORWARD' ? 'Reserve floor (ugnot)' : 'Max budget (ugnot)'}
                  </label>
                  <input
                    id="new-reserve"
                    type="number"
                    className="input mono"
                    value={newReserve}
                    onChange={(e) => setNewReserve(Number(e.target.value) || 0)}
                  />
                </div>
              </div>
              <div className="form-grid-3">
                <div>
                  <label className="field-label" htmlFor="new-mindep">Min deposit</label>
                  <input
                    id="new-mindep"
                    type="number"
                    className="input mono"
                    value={newMinDeposit}
                    onChange={(e) => setNewMinDeposit(Number(e.target.value) || 0)}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="new-cspan">Commit blks</label>
                  <input
                    id="new-cspan"
                    type="number"
                    className="input mono"
                    value={newCommitSpan}
                    onChange={(e) => setNewCommitSpan(Number(e.target.value) || 1)}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="new-rspan">Reveal blks</label>
                  <input
                    id="new-rspan"
                    type="number"
                    className="input mono"
                    value={newRevealSpan}
                    onChange={(e) => setNewRevealSpan(Number(e.target.value) || 1)}
                  />
                </div>
              </div>
              <button type="submit" className="btn btn-primary btn-sm">
                Create {newMode} Auction
              </button>
            </form>
          )}

          {rounds.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`round-item ${item.id === round.id ? 'selected' : ''}`}
              onClick={() => onSelectRound(item.id)}
            >
              <div className="row-wrap" style={{ justifyContent: 'space-between', width: '100%' }}>
                <span style={{ fontWeight: 600, fontSize: 13 }}>
                  #{item.id} {item.title}
                </span>
                <span className={badgeClass(item.status)}>{item.status}</span>
              </div>
              <div
                className="row-wrap mono"
                style={{ justifyContent: 'space-between', width: '100%', fontSize: 12, color: 'var(--text-secondary)' }}
              >
                <span>{item.mode} · {item.commitCount} seals</span>
                <span>
                  {item.settled
                    ? `Cleared ${item.clearingPriceUgnot.toLocaleString('en-US')}`
                    : `Reserve ${item.reserveUgnot.toLocaleString('en-US')}`}
                </span>
              </div>
            </button>
          ))}
        </div>

        {/* Block Height Clock & Phase Controls */}
        <div className="panel stack-sm">
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Chain Height Simulator</span>
            <span className="mono" style={{ fontSize: 13, fontWeight: 600 }}>
              #{realm.blockHeight.toLocaleString('en-US')}
            </span>
          </div>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                realm.advanceBlocks(1);
                onMutate();
              }}
            >
              +1 blk
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                realm.advanceBlocks(5);
                onMutate();
              }}
            >
              +5 blks
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleJumpNextPhase}
            >
              Advance to next phase
              <ArrowRight size={13} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Commit / Reveal / Settle Action Desk */}
        <div className="panel stack-md">
          <div>
            <h3 className="panel-title">Sealed Bid Desk</h3>
            <p className="panel-subtitle">
              Computes exact sha256(&quot;sealedauction:v1|bidder|round|amount|salt&quot;)
            </p>
          </div>

          <div>
            <label className="field-label" htmlFor="actor-select">Active EOA caller</label>
            <select
              id="actor-select"
              className="select mono"
              value={actorAddr}
              onChange={(e) => setActorAddr(e.target.value)}
            >
              {ACTOR_OPTIONS.map((opt) => (
                <option key={opt.address} value={opt.address}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-grid-2">
            <div>
              <label className="field-label" htmlFor="bid-amount">Secret bid (ugnot)</label>
              <input
                id="bid-amount"
                type="number"
                className="input mono"
                value={secretBid}
                onChange={(e) => setSecretBid(Math.max(1, Number(e.target.value) || 0))}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="deposit-amount">Collateral lock (ugnot)</label>
              <input
                id="deposit-amount"
                type="number"
                className="input mono"
                value={depositAmount}
                onChange={(e) => setDepositAmount(Math.max(1, Number(e.target.value) || 0))}
              />
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="bid-salt">Secret salt (8..128 chars)</label>
            <input
              id="bid-salt"
              className="input mono"
              value={salt}
              onChange={(e) => setSalt(e.target.value)}
            />
          </div>

          <div className="seal-box">
            Seal digest: {liveCommitment}
          </div>

          {myCommit && (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Active seal for {shortAddr(actorAddr)}: locked{' '}
              <strong className="mono">{myCommit.depositUgnot.toLocaleString('en-US')} ugnot</strong> (
              {myCommit.revealed ? `revealed ${myCommit.bidAmountUgnot.toLocaleString('en-US')}` : myCommit.forfeited ? 'forfeited' : 'sealed'}
              )
            </div>
          )}

          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-primary"
              disabled={round.status !== 'COMMIT_OPEN'}
              onClick={handleCommit}
            >
              <Lock size={14} strokeWidth={1.5} />
              Commit Seal
            </button>
            <button
              type="button"
              className="btn"
              disabled={round.status !== 'REVEAL_OPEN'}
              onClick={handleReveal}
            >
              <Unlock size={14} strokeWidth={1.5} />
              Reveal Bid
            </button>
            <button
              type="button"
              className="btn btn-emerald"
              disabled={round.status !== 'READY_TO_SETTLE'}
              onClick={handleSettle}
            >
              <Gavel size={14} strokeWidth={1.5} />
              Settle Vickrey
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
