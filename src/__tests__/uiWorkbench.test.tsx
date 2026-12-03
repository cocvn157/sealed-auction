import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { App } from '../App';

describe('SealedAuction Workbench UI', () => {
  it('renders header, summary KPIs, and seeded round #1', () => {
    render(<App />);
    expect(screen.getByText('SealedAuction')).toBeInTheDocument();
    expect(screen.getByText(/3 rounds · 5 seals/)).toBeInTheDocument();
    expect(screen.getByText(/Round #1 — Onyx Validator Delegation Slot #12/)).toBeInTheDocument();
  });

  it('switches between seeded rounds and displays Reverse settled clearing', () => {
    render(<App />);
    fireEvent.click(screen.getByText(/#2 Gno RPC Indexer Security Audit/));
    expect(screen.getByText(/Round #2 — Gno RPC Indexer Security Audit/)).toBeInTheDocument();
    expect(screen.getByText(/Conservation invariant verified/)).toBeInTheDocument();
  });

  it('advances block clock and settles Round #1 with second-price clearing & slash', () => {
    render(<App />);
    // Round 1 is in REVEAL_OPEN at #104321, revealEnd=104325 -> Advance to next phase (+5 blks -> 104326)
    fireEvent.click(screen.getByRole('button', { name: /Advance to next phase/ }));
    expect(screen.getAllByText(/READY_TO_SETTLE/).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: /Settle Vickrey/ }));
    expect(screen.getByText(/clears at 360[,.]000 ugnot/)).toBeInTheDocument();
    expect(screen.getByText(/FORFEITED/)).toBeInTheDocument();
  });

  it('allows creating a new FORWARD round and committing a sealed bid', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /New Round/ }));
    fireEvent.change(screen.getByLabelText('Auction title'), {
      target: { value: 'Treasury Liquidity Lot #9' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create FORWARD Auction/ }));
    expect(screen.getByText(/Round #4 — Treasury Liquidity Lot #9/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Commit Seal/ }));
    expect(screen.getByText(/Committed seal/)).toBeInTheDocument();
  });

  it('reveals a bid in Round #3 after committing and advancing to Reveal window', () => {
    render(<App />);
    fireEvent.click(screen.getByText(/#3 Gnome Tavern Genesis Seal Lot #3/));
    fireEvent.click(screen.getByRole('button', { name: /Commit Seal/ }));
    fireEvent.click(screen.getByRole('button', { name: /Advance to next phase/ }));
    fireEvent.click(screen.getByRole('button', { name: /Reveal Bid/ }));
    expect(screen.getByText(/Revealed 260[,.]000 ugnot/)).toBeInTheDocument();
  });

  it('renders gnoweb Render() explorer tabs (Home, Audit, Safety, JSON)', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /gnoweb Render/ }));
    expect(screen.getByText(/gnoweb Render\(path\) & Query Explorer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Audit \(:audit\)/ }));
    expect(screen.getByText(/Tamper-Evident Audit Ledger/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /GetAuctionJSON/ }));
    expect(screen.getByText(/"clearingPriceUgnot"/)).toBeInTheDocument();
  });

  it('runs all 6 vectors in the Adversarial Safety Lab', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /Safety Lab/ }));
    expect(screen.getByText(/6\/6 invariants verified/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Re-run all checks/ }));
    expect(screen.getAllByText('GUARDED')).toHaveLength(6);
  });

  it('displays PowerShell gnokey CLI commands and Gno realm source files', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /gnokey CLI & Sources/ }));
    expect(screen.getByText(/PowerShell gnokey CLI & Deployment Generator/)).toBeInTheDocument();
    expect(screen.getByText(/1\. Deploy SealedAuction Realm/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /sealedauction_test\.gno/ }));
    expect(screen.getByText(/TestForwardVickreyCommitRevealForfeitAndWithdraw/)).toBeInTheDocument();
  });

  it('resets seeded state cleanly when clicking Reset Seed', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /\+5 blks/ }));
    fireEvent.click(screen.getByRole('button', { name: /Reset Seed/ }));
    expect(screen.getByText(/Reset simulator to seeded onyx-1 rounds/)).toBeInTheDocument();
  });
});
