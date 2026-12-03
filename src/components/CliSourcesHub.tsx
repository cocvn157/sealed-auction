import React, { useState } from 'react';
import { Copy, Check, Terminal, FileCode2, Download } from 'lucide-react';
import {
  BUILDER_ADDRESS,
  BUILDER_KEY_NAME,
  GNO_NETWORK_PRESETS,
  buildGnokeyCommands,
  type GnoNetworkKey,
} from '../engine/gnokeyCli';
import { GNO_SOURCE_FILES } from '../engine/gnoSources';
import { computeCommitment, type SealedAuctionRealm } from '../engine/sealedAuctionRealm';

interface CliSourcesHubProps {
  realm: SealedAuctionRealm;
  selectedRoundId: number;
}

export const CliSourcesHub: React.FC<CliSourcesHubProps> = ({
  realm,
  selectedRoundId,
}) => {
  const [network, setNetwork] = useState<GnoNetworkKey>('onyx-1');
  const [keyName, setKeyName] = useState(BUILDER_KEY_NAME);
  const [bidUgnot, setBidUgnot] = useState(420000);
  const [depositUgnot, setDepositUgnot] = useState(500000);
  const [salt, setSalt] = useState('tavern-seal-salt-2026');
  const [selectedFile, setSelectedFile] = useState(GNO_SOURCE_FILES[2].filename);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const commitment = computeCommitment(BUILDER_ADDRESS, selectedRoundId, bidUgnot, salt);
  const cmds = buildGnokeyCommands(
    network,
    keyName,
    selectedRoundId,
    commitment,
    bidUgnot,
    depositUgnot,
    salt,
    realm.blockHeight,
    realm.blockHeight + 20,
    realm.blockHeight + 40,
  );

  const activeSource =
    GNO_SOURCE_FILES.find((f) => f.filename === selectedFile) ?? GNO_SOURCE_FILES[0];

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  const handleDownloadProof = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      pkgPath: GNO_NETWORK_PRESETS[network].pkgPath,
      stats: realm.getStats(),
      rounds: realm.listAuctionViews(),
      audits: realm.listAudits(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sealed-auction-proof-${network}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const cmdBlocks = [
    { id: 'addpkg', title: '1. Deploy SealedAuction Realm (maketx addpkg)', cmd: cmds.addpkgPs },
    { id: 'create-fwd', title: '2a. Open Forward Auction (highest bid pays 2nd-highest)', cmd: cmds.createForwardPs },
    { id: 'create-rev', title: '2b. Open Reverse Procurement Auction (locks budget)', cmd: cmds.createReversePs },
    { id: 'commit', title: '3. Submit Salted SHA-256 Commitment + Collateral', cmd: cmds.commitBidPs },
    { id: 'reveal', title: '4. Reveal Preimage (Amount + Salt)', cmd: cmds.revealBidPs },
    { id: 'settle', title: '5. Settle Auction & Slash Unrevealed Bonds', cmd: cmds.settleAuctionPs },
    { id: 'withdraw', title: '6. Pull Bidder Refund / Claim Seller Proceeds', cmd: `${cmds.withdrawRefundPs}\n\n${cmds.claimProceedsPs}` },
    { id: 'query', title: '7. Query gnoweb Render & JSON State', cmd: `${cmds.qrenderPs}\n${cmds.qevalJsonPs}` },
  ];

  return (
    <div className="stack-md">
      <div className="panel stack-md">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <h2 className="panel-title">PowerShell gnokey CLI & Deployment Generator</h2>
            <p className="panel-subtitle">
              Copy-ready commands for {BUILDER_ADDRESS} on {GNO_NETWORK_PRESETS[network].label}
            </p>
          </div>

          <button type="button" className="btn btn-sm" onClick={handleDownloadProof}>
            <Download size={14} strokeWidth={1.5} />
            Export Audit Proof JSON
          </button>
        </div>

        <div className="form-grid-3">
          <div>
            <label className="field-label" htmlFor="cli-network">Target network</label>
            <select
              id="cli-network"
              className="select"
              value={network}
              onChange={(e) => setNetwork(e.target.value as GnoNetworkKey)}
            >
              {Object.values(GNO_NETWORK_PRESETS).map((n) => (
                <option key={n.key} value={n.key}>{n.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="cli-key">Builder key name</label>
            <input
              id="cli-key"
              className="input mono"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="cli-salt">Commitment salt (8..128 chars)</label>
            <input
              id="cli-salt"
              className="input mono"
              value={salt}
              onChange={(e) => setSalt(e.target.value)}
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div>
            <label className="field-label" htmlFor="cli-bid">Sealed bid amount (ugnot)</label>
            <input
              id="cli-bid"
              type="number"
              className="input mono"
              value={bidUgnot}
              onChange={(e) => setBidUgnot(Math.max(1, Number(e.target.value) || 0))}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="cli-dep">Attached collateral deposit (ugnot)</label>
            <input
              id="cli-dep"
              type="number"
              className="input mono"
              value={depositUgnot}
              onChange={(e) => setDepositUgnot(Math.max(1, Number(e.target.value) || 0))}
            />
          </div>
        </div>

        <div className="seal-box">
          Computed commitment: {commitment}
        </div>

        <div className="stack-sm">
          {cmdBlocks.map((block) => (
            <div key={block.id} className="stack-sm" style={{ gap: 6 }}>
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <span className="row-wrap" style={{ fontSize: 13, fontWeight: 500, gap: 6 }}>
                  <Terminal size={14} strokeWidth={1.5} color="var(--text-muted)" />
                  {block.title}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleCopy(block.id, block.cmd)}
                >
                  {copiedId === block.id ? (
                    <>
                      <Check size={13} strokeWidth={1.5} /> Copied
                    </>
                  ) : (
                    <>
                      <Copy size={13} strokeWidth={1.5} /> Copy
                    </>
                  )}
                </button>
              </div>
              <pre className="code-block">{block.cmd}</pre>
            </div>
          ))}
        </div>
      </div>

      <div className="panel stack-md">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <h2 className="panel-title">Gno v0.9 Realm Source Inspector</h2>
            <p className="panel-subtitle">
              Live embedded sources from gno/r/cocvn157/sealedauction/
            </p>
          </div>
          <div className="row-wrap">
            {GNO_SOURCE_FILES.map((file) => (
              <button
                key={file.filename}
                type="button"
                className={`btn btn-sm ${selectedFile === file.filename ? 'btn-primary' : ''}`}
                onClick={() => setSelectedFile(file.filename)}
              >
                <FileCode2 size={14} strokeWidth={1.5} />
                {file.filename}
              </button>
            ))}
          </div>
        </div>

        <div className="notice-bar">
          <span>
            <strong className="mono">{activeSource.path}</strong> — {activeSource.role}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => handleCopy('source', activeSource.content)}
          >
            {copiedId === 'source' ? 'Copied' : 'Copy file'}
          </button>
        </div>

        <pre className="code-block">{activeSource.content}</pre>
      </div>
    </div>
  );
};
