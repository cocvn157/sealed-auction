import React, { useState } from 'react';
import { ShieldAlert, CheckCircle2, Play } from 'lucide-react';
import {
  SealedAuctionRealm,
  DEMO_ADDRESSES,
  computeCommitment,
} from '../engine/sealedAuctionRealm';

interface VectorResult {
  id: string;
  title: string;
  description: string;
  expected: string;
  passed: boolean;
  output: string;
}

function runSecurityVectors(): VectorResult[] {
  const vectors: VectorResult[] = [];

  // 1. CodeRealm MITM spoof on CommitBid
  {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = sim.createAuction(
      { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
      'Test Lot',
      'MITM test',
      'FORWARD',
      100000,
      100000,
      1000,
      1010,
      1020,
    );
    const hash = computeCommitment(DEMO_ADDRESSES.alice, id, 150000, 'salt-12345');
    let output = '';
    let blocked = false;
    try {
      sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: false, sentUgnot: 150000 }, id, hash);
    } catch (err) {
      blocked = true;
      output = (err as Error).message;
    }
    vectors.push({
      id: 'mitm-coderealm',
      title: 'Interrealm CodeRealm / MsgRun spoof',
      description: 'An intermediary realm calls CommitBid with spoofed OriginSend.',
      expected: 'Aborted by cur.Previous().IsUserCall() check',
      passed: blocked,
      output,
    });
  }

  // 2. Premature reveal during commit window
  {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = sim.createAuction(
      { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
      'Test Lot',
      'Premature reveal test',
      'FORWARD',
      100000,
      100000,
      1000,
      1010,
      1020,
    );
    const hash = computeCommitment(DEMO_ADDRESSES.alice, id, 150000, 'salt-12345');
    sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 150000 }, id, hash);
    let blocked = false;
    let output = '';
    try {
      sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 150000, 'salt-12345');
    } catch (err) {
      blocked = true;
      output = (err as Error).message;
    }
    vectors.push({
      id: 'premature-reveal',
      title: 'Premature reveal before CommitEndHeight',
      description: 'Bidder attempts to reveal bid before commit window closes.',
      expected: 'Aborted so rival bidders cannot front-run revealed amounts',
      passed: blocked,
      output,
    });
  }

  // 3. Wrong salt / tampered amount reveal
  {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = sim.createAuction(
      { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
      'Test Lot',
      'Salt mismatch test',
      'FORWARD',
      100000,
      100000,
      1000,
      1010,
      1020,
    );
    const hash = computeCommitment(DEMO_ADDRESSES.alice, id, 220000, 'real-salt-99');
    sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 250000 }, id, hash);
    sim.advanceBlocks(11);
    let blocked = false;
    let output = '';
    try {
      sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 220000, 'wrong-salt-00');
    } catch (err) {
      blocked = true;
      output = (err as Error).message;
    }
    vectors.push({
      id: 'wrong-salt',
      title: 'Wrong salt / tampered bid preimage',
      description: 'Bidder attempts to reveal with a mismatched salt or altered bid.',
      expected: 'Aborted by SHA-256 commitment verification',
      passed: blocked,
      output,
    });
  }

  // 4. Late reveal griefing -> 100% deposit forfeiture
  {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = sim.createAuction(
      { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
      'Test Lot',
      'Griefing slash test',
      'FORWARD',
      100000,
      100000,
      1000,
      1010,
      1020,
    );
    const hash = computeCommitment(DEMO_ADDRESSES.carol, id, 150000, 'carol-salt-88');
    sim.commitBid({ address: DEMO_ADDRESSES.carol, isUserCall: true, sentUgnot: 150000 }, id, hash);
    sim.advanceBlocks(21);
    let lateBlocked = false;
    try {
      sim.revealBid({ address: DEMO_ADDRESSES.carol, isUserCall: true }, id, 150000, 'carol-salt-88');
    } catch {
      lateBlocked = true;
    }
    sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    const view = sim.getAuctionView(id);
    const passed = lateBlocked && view.forfeitedUgnot === 150000 && view.refundableUgnot === 0;
    vectors.push({
      id: 'griefing-forfeit',
      title: 'No-show griefing bond forfeiture',
      description: 'Committer skips reveal window and tries to reveal/withdraw post-deadline.',
      expected: 'Late reveal rejected and 150,000 ugnot slashed to seller',
      passed,
      output: `forfeitedUgnot=${view.forfeitedUgnot}, refundableUgnot=${view.refundableUgnot}`,
    });
  }

  // 5. Double-claim refund protection
  {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = sim.createAuction(
      { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 0 },
      'Test Lot',
      'Double withdraw test',
      'FORWARD',
      100000,
      100000,
      1000,
      1010,
      1020,
    );
    const hA = computeCommitment(DEMO_ADDRESSES.alice, id, 300000, 'alice-salt-1');
    const hB = computeCommitment(DEMO_ADDRESSES.bob, id, 200000, 'bob-salt-222');
    sim.commitBid({ address: DEMO_ADDRESSES.alice, isUserCall: true, sentUgnot: 350000 }, id, hA);
    sim.commitBid({ address: DEMO_ADDRESSES.bob, isUserCall: true, sentUgnot: 250000 }, id, hB);
    sim.advanceBlocks(11);
    sim.revealBid({ address: DEMO_ADDRESSES.alice, isUserCall: true }, id, 300000, 'alice-salt-1');
    sim.revealBid({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id, 200000, 'bob-salt-222');
    sim.advanceBlocks(10);
    sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    const first = sim.withdrawRefund({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id);
    let secondBlocked = false;
    let output = '';
    try {
      sim.withdrawRefund({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id);
    } catch (err) {
      secondBlocked = true;
      output = `1st=${first} ugnot, 2nd=${(err as Error).message}`;
    }
    vectors.push({
      id: 'double-claim',
      title: 'Double refund withdrawal / reentrancy',
      description: 'Bidder invokes WithdrawRefund twice after losing an auction.',
      expected: 'First withdraws 250,000 ugnot; second aborts immediately via CEI flag',
      passed: first === 250000 && secondBlocked,
      output,
    });
  }

  // 6. Deterministic earliest-reveal tie-breaking
  {
    const sim = new SealedAuctionRealm('onyx-1', 1000);
    const id = sim.createAuction(
      { address: DEMO_ADDRESSES.seller, isUserCall: true, sentUgnot: 500000 },
      'Reverse Tender',
      'Tie-break test',
      'REVERSE',
      500000,
      50000,
      1000,
      1010,
      1020,
    );
    const hB = computeCommitment(DEMO_ADDRESSES.bob, id, 320000, 'bob-tie-salt');
    const hC = computeCommitment(DEMO_ADDRESSES.carol, id, 320000, 'carol-tie-salt');
    sim.commitBid({ address: DEMO_ADDRESSES.bob, isUserCall: true, sentUgnot: 50000 }, id, hB);
    sim.commitBid({ address: DEMO_ADDRESSES.carol, isUserCall: true, sentUgnot: 50000 }, id, hC);
    sim.advanceBlocks(11);
    sim.revealBid({ address: DEMO_ADDRESSES.carol, isUserCall: true }, id, 320000, 'carol-tie-salt');
    sim.revealBid({ address: DEMO_ADDRESSES.bob, isUserCall: true }, id, 320000, 'bob-tie-salt');
    sim.advanceBlocks(10);
    const settled = sim.settleAuction({ address: DEMO_ADDRESSES.seller, isUserCall: true }, id);
    vectors.push({
      id: 'tie-break',
      title: 'Deterministic earliest-reveal tie-breaking',
      description: 'Bob and Carol submit identical 320,000 ugnot quotes; Carol reveals first.',
      expected: 'Carol wins strictly by RevealSeq #1',
      passed: settled.winner === DEMO_ADDRESSES.carol && settled.clearingPriceUgnot === 320000,
      output: `winner=${settled.winner.slice(0, 10)}.. clearing=${settled.clearingPriceUgnot} ugnot`,
    });
  }

  return vectors;
}

export const SafetyLab: React.FC = () => {
  const [results, setResults] = useState<VectorResult[]>(() => runSecurityVectors());

  const passCount = results.filter((r) => r.passed).length;

  return (
    <div className="panel stack-md">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="panel-title">Adversarial Safety & Conservation Lab</h2>
          <p className="panel-subtitle">
            Six live invariant checks executed against the deterministic SealedAuction engine
          </p>
        </div>

        <div className="row-wrap">
          <span className="badge badge-settled">
            {passCount}/{results.length} invariants verified
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setResults(runSecurityVectors())}
          >
            <Play size={14} strokeWidth={1.5} />
            Re-run all checks
          </button>
        </div>
      </div>

      <div className="stack-sm">
        {results.map((item) => (
          <div
            key={item.id}
            style={{
              padding: 16,
              borderRadius: 12,
              border: '1px solid var(--border)',
              backgroundColor: 'var(--surface-raised)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div className="row-wrap" style={{ gap: 8 }}>
                {item.passed ? (
                  <CheckCircle2 size={16} strokeWidth={1.5} color="var(--emerald)" />
                ) : (
                  <ShieldAlert size={16} strokeWidth={1.5} color="var(--danger)" />
                )}
                <span style={{ fontWeight: 600, fontSize: 14 }}>{item.title}</span>
              </div>
              <span className={`badge ${item.passed ? 'badge-settled' : 'badge-forfeited'}`}>
                {item.passed ? 'GUARDED' : 'FAILED'}
              </span>
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{item.description}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Expected: {item.expected}
            </div>
            <div className="seal-box" style={{ padding: '8px 10px' }}>
              Result: {item.output}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
