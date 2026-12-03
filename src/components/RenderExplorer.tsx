import React, { useState } from 'react';
import { Eye, FileJson } from 'lucide-react';
import type { SealedAuctionRealm } from '../engine/sealedAuctionRealm';
import { MarkdownRenderer } from './MarkdownRenderer';

interface RenderExplorerProps {
  realm: SealedAuctionRealm;
  selectedRoundId: number;
}

export const RenderExplorer: React.FC<RenderExplorerProps> = ({
  realm,
  selectedRoundId,
}) => {
  const [route, setRoute] = useState('');
  const [viewMode, setViewMode] = useState<'rendered' | 'markdown' | 'json'>('rendered');

  const quickRoutes = [
    { label: 'Home (:)', value: '' },
    { label: `Round #${selectedRoundId} (:round/${selectedRoundId})`, value: `round/${selectedRoundId}` },
    { label: 'Audit (:audit)', value: 'audit' },
    { label: 'Safety (:safety)', value: 'safety' },
  ];

  const markdown = realm.render(route);
  let jsonOutput = '';
  try {
    jsonOutput = JSON.stringify(JSON.parse(realm.getAuctionJSON(selectedRoundId)), null, 2);
  } catch {
    jsonOutput = '{}';
  }

  return (
    <div className="panel stack-md">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="panel-title">gnoweb Render(path) & Query Explorer</h2>
          <p className="panel-subtitle">
            Deterministic markdown output from sealedauction/render.gno and GetAuctionJSON({selectedRoundId})
          </p>
        </div>

        <div className="row-wrap">
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'rendered' ? 'btn-primary' : ''}`}
            onClick={() => setViewMode('rendered')}
          >
            <Eye size={14} strokeWidth={1.5} />
            Rendered
          </button>
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'markdown' ? 'btn-primary' : ''}`}
            onClick={() => setViewMode('markdown')}
          >
            Raw Markdown
          </button>
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'json' ? 'btn-primary' : ''}`}
            onClick={() => setViewMode('json')}
          >
            <FileJson size={14} strokeWidth={1.5} />
            GetAuctionJSON
          </button>
        </div>
      </div>

      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <div className="row-wrap">
          {quickRoutes.map((item) => (
            <button
              key={item.label}
              type="button"
              className={`btn btn-sm ${route === item.value && viewMode !== 'json' ? 'btn-primary' : ''}`}
              onClick={() => {
                setRoute(item.value);
                if (viewMode === 'json') setViewMode('rendered');
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="row-wrap" style={{ minWidth: 260 }}>
          <input
            aria-label="gnoweb route path"
            className="input mono"
            value={route}
            onChange={(e) => setRoute(e.target.value)}
            placeholder="round/1 or audit"
          />
        </div>
      </div>

      {viewMode === 'rendered' && (
        <MarkdownRenderer markdown={markdown} onNavigate={(next) => setRoute(next)} />
      )}
      {viewMode === 'markdown' && <pre className="code-block">{markdown}</pre>}
      {viewMode === 'json' && <pre className="code-block">{jsonOutput}</pre>}
    </div>
  );
};
