import React from 'react';
import type { AuctionView } from '../engine/sealedAuctionRealm';

interface AuctionDiagramProps {
  round: AuctionView;
}

function shortAddr(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}..${addr.slice(-4)}`;
}

export const AuctionDiagram: React.FC<AuctionDiagramProps> = ({ round }) => {
  const width = 640;
  const height = 228;
  const padLeft = 56;
  const padRight = 24;
  const padTop = 28;
  const padBottom = 40;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const maxVal = Math.max(
    round.reserveUgnot,
    ...round.commits.map((c) => Math.max(c.depositUgnot, c.bidAmountUgnot)),
    1000,
  );

  const yFor = (val: number) => padTop + chartH - (val / maxVal) * chartH;
  const reserveY = yFor(round.reserveUgnot);
  const clearingY = round.clearingPriceUgnot > 0 ? yFor(round.clearingPriceUgnot) : null;

  const count = Math.max(round.commits.length, 1);
  const slotW = chartW / count;
  const barW = Math.min(54, Math.max(22, slotW * 0.48));

  return (
    <div
      style={{
        border: '1px solid var(--border)',
        borderRadius: 12,
        backgroundColor: 'var(--surface-raised)',
        padding: 16,
      }}
    >
      <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
          Seal Collateral vs. Revealed Bid & Vickrey Clearing
        </span>
        <div className="row-wrap" style={{ gap: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
          <span className="row-wrap" style={{ gap: 4 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                backgroundColor: 'rgba(143, 81, 13, 0.22)',
                border: '1px solid #8f510d',
                display: 'inline-block',
              }}
            />
            Deposit lock
          </span>
          <span className="row-wrap" style={{ gap: 4 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                backgroundColor: '#156b45',
                display: 'inline-block',
              }}
            />
            Revealed bid
          </span>
          <span className="row-wrap" style={{ gap: 4 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                backgroundColor: '#9e2a2b',
                display: 'inline-block',
              }}
            />
            Forfeited
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label="Vickrey clearing and sealed collateral chart"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const val = Math.round(maxVal * t);
          const y = yFor(val);
          return (
            <g key={t}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="rgba(25,26,28,0.08)"
                strokeDasharray={t === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
                fill="#737780"
              >
                {val >= 1000 ? `${Math.round(val / 1000)}k` : val}
              </text>
            </g>
          );
        })}

        {/* Reserve Price Line */}
        <line
          x1={padLeft}
          y1={reserveY}
          x2={width - padRight}
          y2={reserveY}
          stroke="#737780"
          strokeWidth="1.5"
          strokeDasharray="5 4"
        />
        <text
          x={width - padRight}
          y={reserveY - 6}
          textAnchor="end"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
          fill="#4e525a"
          stroke="#faf9f6"
          strokeWidth="4"
          paintOrder="stroke"
        >
          {round.mode === 'FORWARD' ? 'Reserve floor' : 'Budget ceiling'}: {round.reserveUgnot.toLocaleString('en-US')}
        </text>

        {/* Clearing Price Line */}
        {clearingY !== null && (
          <g>
            <line
              x1={padLeft}
              y1={clearingY}
              x2={width - padRight}
              y2={clearingY}
              stroke="#8f510d"
              strokeWidth="2"
            />
            <text
              x={padLeft + 6}
              y={clearingY - 6}
              textAnchor="start"
              fontSize="10.5"
              fontWeight="600"
              fontFamily="IBM Plex Mono, monospace"
              fill="#8f510d"
            >
              Vickrey clearing: {round.clearingPriceUgnot.toLocaleString('en-US')} ugnot
            </text>
          </g>
        )}

        {round.commits.length === 0 ? (
          <text
            x={padLeft + chartW / 2}
            y={padTop + chartH / 2}
            textAnchor="middle"
            fontSize="12"
            fill="#737780"
          >
            No sealed commitments submitted yet
          </text>
        ) : (
          round.commits.map((c, idx) => {
            const centerX = padLeft + slotW * idx + slotW / 2;
            const depY = yFor(c.depositUgnot);
            const depH = Math.max(4, padTop + chartH - depY);
            const isWinner = round.winner === c.bidder;

            return (
              <g key={c.bidder}>
                {/* Locked deposit bar */}
                <rect
                  x={centerX - barW / 2}
                  y={depY}
                  width={barW}
                  height={depH}
                  rx={4}
                  fill={c.forfeited ? 'rgba(158, 42, 43, 0.16)' : 'rgba(143, 81, 13, 0.14)'}
                  stroke={c.forfeited ? '#9e2a2b' : '#8f510d'}
                  strokeWidth={isWinner ? 2 : 1}
                />

                {/* Revealed bid inner bar */}
                {c.revealed && (
                  <rect
                    x={centerX - barW / 2 + 5}
                    y={yFor(c.bidAmountUgnot)}
                    width={Math.max(8, barW - 10)}
                    height={Math.max(4, padTop + chartH - yFor(c.bidAmountUgnot))}
                    rx={3}
                    fill={isWinner ? '#8f510d' : '#156b45'}
                  />
                )}

                <text
                  x={centerX}
                  y={height - 18}
                  textAnchor="middle"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                  fill={isWinner ? '#8f510d' : '#4e525a'}
                  fontWeight={isWinner ? '600' : '400'}
                >
                  {shortAddr(c.bidder)}
                </text>
                <text
                  x={centerX}
                  y={height - 6}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontFamily="IBM Plex Mono, monospace"
                  fill={c.forfeited ? '#9e2a2b' : '#737780'}
                >
                  {c.forfeited
                    ? 'Forfeited'
                    : c.revealed
                      ? `${c.bidAmountUgnot.toLocaleString('en-US')}`
                      : 'Sealed'}
                </text>
              </g>
            );
          })
        )}
      </svg>
    </div>
  );
};
