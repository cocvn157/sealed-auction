# SealedAuction

**Commit-Reveal Vickrey Sealed-Bid Procurement & Treasury Auction Realm on Gno.land (`onyx-1` / `gnoland-1`).**

Built as an independent entry for **Gnome Tavern Hackathon | Gno.land** (`https://dorahacks.io/hackathon/gnome-tavern/detail`).

- **Live Workbench (GitHub Pages):** `https://cocvn157.github.io/sealed-auction/`
- **Demo Video (1280x720 MP4):** `https://cdn.jsdelivr.net/gh/cocvn157/sealed-auction@media/sealed-auction-demo.mp4`
- **Realm Path (`onyx-1`):** `gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction`
- **Linux Gno v1.8.0 CI:** [Gno Realm CI Workflow](https://github.com/cocvn157/sealed-auction/actions/workflows/gno-ci.yml)

![SealedAuction Workbench Screenshot](./demo/screenshot.png)

---

## Core Architecture

SealedAuction ships two synchronized deliverables:

1. **Idiomatic Gno v0.9 Realm (`gno/r/cocvn157/sealedauction/`)**
   - `gnomod.toml` — `module = "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction"`, `gno = "0.9"`.
   - `types.gno` — `AuctionRound`, `BidCommit`, `AuditEntry`, immutable snapshot views (`AuctionView`, `BidCommitView`, `RealmStats`), and overflow-safe `safeAddInt64` / `safeSubInt64` accounting.
   - `sealedauction.gno` — Crossing functions (`CreateAuction`, `CommitBid`, `RevealBid`, `SettleAuction`, `WithdrawRefund`, `ClaimProceeds`) supporting both **Forward** (highest bid pays second-highest price) and **Reverse** (lowest procurement quote wins, paid second-lowest quote from creator's escrowed budget) auctions, domain-separated SHA-256 commitment hashing (`sha256("sealedauction:v1|" + bidder + "|" + roundID + "|" + amount + "|" + salt)`), anti-griefing bond forfeiture, deterministic earliest-reveal tie-breaking, and `GetAuctionJSON` / `GetRealmStatsJSON` query endpoints.
   - `render.gno` — Deterministic `gnoweb` `Render(path)` router serving `/`, `round/<id>`, `audit`, and `safety`.
   - `sealedauction_test.gno` — Gno v1.8.0 unit tests verified on Linux GitHub Actions CI (`gno test -root-dir /tmp/gno -v .`), testing commit, wrong-salt rejection, premature reveal rejection, late reveal slash/forfeit, Vickrey second-price clearing, single-bidder reserve fallback, deterministic tie-breaking, refund withdrawal without double-claim, CodeRealm MITM aborts, `GetAuctionJSON`, and `Render("")`.

2. **Interactive Commit-Reveal & Vickrey Workbench (`src/`)**
   - **Auction Desk**: Live SHA-256 seal generator, Forward & Reverse round creator, block-height phase stepper, SVG Seal Collateral vs. Revealed Bid & Vickrey Clearing chart, deposit/forfeit/refund conservation ledger, and pull-claim withdrawal controls.
   - **`gnoweb Render(path)` & JSON Explorer**: Live rendered markdown and raw `GetAuctionJSON` inspector for `:`, `:round/<id>`, `:audit`, and `:safety`.
   - **Adversarial Safety Lab**: 6 executable attack vectors (`CodeRealm` MITM spoof, premature reveal, wrong salt/preimage, late-reveal bond forfeit, double refund claim, and deterministic `RevealSeq` tie-break).
   - **PowerShell `gnokey` CLI & Source Inspector**: Copy-ready `gnokey maketx addpkg`, `maketx call`, and `vm/qrender` / `vm/qeval` commands for `tavern-builder` on `onyx-1`, `test12`, and `gnoland-1`, plus JSON audit proof export.

---

## Security & Conservation Invariants

1. **Domain-Separated SHA-256 Commitment**: `sha256("sealedauction:v1|" + bidder + "|" + roundID + "|" + amount + "|" + salt)` binds bidder address and round ID so seals cannot be copied or replayed.
2. **EOA Payment Boundary (`cur.Previous().IsUserCall()` + `unsafe.OriginSend()`)**: Rejects intermediary code realms and `MsgRun` scripts on all state-mutating calls.
3. **Phase-Locked Windows**: `CommitBid` only in `[CommitStartHeight, CommitEndHeight]`; `RevealBid` only in `(CommitEndHeight, RevealEndHeight]`; `SettleAuction` only after `RevealEndHeight`.
4. **Anti-Griefing Bond Forfeiture**: Unrevealed commitments are slashed 100% into `ForfeitedUgnot` on settlement.
5. **Strict Refund Conservation**:
   - Forward: `sum(deposits) - forfeited - winnerClearingPaid == sum(refundable)`
   - Reverse: `sum(deposits) - forfeited == sum(refundable)` and `winnerClearing + sellerSurplus == sellerEscrow + forfeited`
6. **Checks-Effects-Interactions Pull Claims**: `WithdrawRefund` and `ClaimProceeds` mark `RefundClaimed` / zero claimable balances before calling `banker.NewBanker(banker.BankerTypeRealmSend, cur).SendCoins(...)`.

---

## Local Verification & `onyx-1` Deployment

### TypeScript Workbench & Vitest Suite

```powershell
npm.cmd install
npm.cmd run typecheck   # tsc --noEmit (0 errors)
npm.cmd test            # 49 Vitest unit & UI tests
npm.cmd run build       # Vite production build -> dist/
```

### Deploy & Call on `onyx-1` (`tavern-builder` / `g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4`)

```powershell
# 1. Deploy realm package
gnokey maketx addpkg `
  -pkgpath "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction" `
  -pkgdir ".\gno\r\cocvn157\sealedauction" `
  -max-deposit "50000000ugnot" `
  -gas-fee 100000ugnot -gas-wanted 8000000 `
  -chainid "onyx-1" -remote "https://rpc.onyx.testnets.gno.land:443" `
  tavern-builder

# 2. Open a Forward Vickrey Auction round
gnokey maketx call `
  -pkgpath "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction" `
  -func "CreateAuction" `
  -args "Validator Allocation Lot #1" `
  -args "Second-price Vickrey treasury lot" `
  -args "FORWARD" -args "100000" -args "100000" `
  -args "104300" -args "104330" -args "104360" `
  -gas-fee 100000ugnot -gas-wanted 8000000 `
  -chainid "onyx-1" -remote "https://rpc.onyx.testnets.gno.land:443" `
  tavern-builder

# 3. Query gnoweb Render() & JSON state
gnokey query -remote "https://rpc.onyx.testnets.gno.land:443" vm/qrender -data "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction:"
gnokey query -remote "https://rpc.onyx.testnets.gno.land:443" vm/qeval -data "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction.GetAuctionJSON(1)"
```

---

## License

[MIT](./LICENSE) — Copyright (c) 2026 Luu Quoc Trung (`@cocvn157`)
