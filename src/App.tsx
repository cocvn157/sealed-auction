import React, { useMemo, useState } from 'react';
import {
  Stamp,
  Gavel,
  FileText,
  ShieldCheck,
  Terminal,
  RotateCcw,
} from 'lucide-react';
import { createSeededSealedAuctionRealm } from './engine/sealedAuctionRealm';
import { AuctionWorkbench } from './components/AuctionWorkbench';
import { RenderExplorer } from './components/RenderExplorer';
import { SafetyLab } from './components/SafetyLab';
import { CliSourcesHub } from './components/CliSourcesHub';

type TabKey = 'workbench' | 'render' | 'safety' | 'cli';

export const App: React.FC = () => {
  const [realm, setRealm] = useState(() => createSeededSealedAuctionRealm());
  const [revision, setRevision] = useState(0);
  const [activeTab, setActiveTab] = useState<TabKey>('workbench');
  const [selectedRoundId, setSelectedRoundId] = useState<number>(1);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const stats = useMemo(() => {
    void revision;
    return realm.getStats();
  }, [realm, revision]);

  const handleMutate = () => setRevision((r) => r + 1);

  const handleReset = () => {
    const fresh = createSeededSealedAuctionRealm();
    setRealm(fresh);
    setSelectedRoundId(1);
    setRevision((r) => r + 1);
    setNotice({
      type: 'success',
      text: 'Reset simulator to seeded onyx-1 rounds (#1 Reveal Open, #2 Settled Reverse, #3 Commit Open).',
    });
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              <Stamp size={17} strokeWidth={1.5} />
            </div>
            <div>
              <h1 className="brand-title">SealedAuction</h1>
              <p className="brand-subtitle">
                Commit-Reveal Vickrey Sealed-Bid Auction Realm · Gno.land v0.9
              </p>
            </div>
          </div>

          <div className="topbar-meta">
            <span className="meta-chip mono">
              <span className="status-dot" />
              {stats.chainId} · #{stats.blockHeight.toLocaleString('en-US')}
            </span>
            <span className="meta-chip mono">
              gno.land/r/g1fhl5...wdf4/sealedauction
            </span>
            <button type="button" className="btn btn-sm" onClick={handleReset}>
              <RotateCcw size={13} strokeWidth={1.5} />
              Reset Seed
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        <section className="stats-grid" aria-label="Realm accounting overview">
          <div className="stat-card">
            <span className="stat-label">Auction rounds & seals</span>
            <span className="stat-value tabular">
              {stats.roundCount} rounds · {stats.commitCount} seals
            </span>
            <span className="stat-meta">Forward & reverse Vickrey lots</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Bidder collateral locked</span>
            <span className="stat-value mono">
              {stats.totalBidderDepositUgnot.toLocaleString('en-US')} ugnot
            </span>
            <span className="stat-meta">
              {stats.totalLockedUgnot.toLocaleString('en-US')} ugnot currently in escrow
            </span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Vickrey cleared volume</span>
            <span className="stat-value mono">
              {stats.totalClearedUgnot.toLocaleString('en-US')} ugnot
            </span>
            <span className="stat-meta">Second-price clearing settlements</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Forfeited / refunded</span>
            <span className="stat-value mono">
              {stats.totalForfeitedUgnot.toLocaleString('en-US')} / {stats.totalRefundedUgnot.toLocaleString('en-US')}
            </span>
            <span className="stat-meta mono">
              Head {stats.latestAuditDigest.slice(0, 10)}...
            </span>
          </div>
        </section>

        <nav className="nav-bar" aria-label="Workbench navigation">
          <div className="tab-list" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'workbench'}
              className={`tab-btn ${activeTab === 'workbench' ? 'active' : ''}`}
              onClick={() => setActiveTab('workbench')}
            >
              <Gavel size={15} strokeWidth={1.5} />
              Auction Desk
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'render'}
              className={`tab-btn ${activeTab === 'render' ? 'active' : ''}`}
              onClick={() => setActiveTab('render')}
            >
              <FileText size={15} strokeWidth={1.5} />
              gnoweb Render()
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'safety'}
              className={`tab-btn ${activeTab === 'safety' ? 'active' : ''}`}
              onClick={() => setActiveTab('safety')}
            >
              <ShieldCheck size={15} strokeWidth={1.5} />
              Safety Lab
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'cli'}
              className={`tab-btn ${activeTab === 'cli' ? 'active' : ''}`}
              onClick={() => setActiveTab('cli')}
            >
              <Terminal size={15} strokeWidth={1.5} />
              gnokey CLI & Sources
            </button>
          </div>
        </nav>

        {notice && (
          <div className={`notice-bar ${notice.type}`} role="status">
            <span>{notice.text}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setNotice(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'workbench' && (
          <AuctionWorkbench
            realm={realm}
            selectedRoundId={selectedRoundId}
            onSelectRound={setSelectedRoundId}
            onMutate={handleMutate}
            onFeedback={(type, text) => setNotice({ type, text })}
          />
        )}

        {activeTab === 'render' && (
          <RenderExplorer realm={realm} selectedRoundId={selectedRoundId} />
        )}

        {activeTab === 'safety' && <SafetyLab />}

        {activeTab === 'cli' && (
          <CliSourcesHub realm={realm} selectedRoundId={selectedRoundId} />
        )}
      </main>
    </div>
  );
};

export default App;
