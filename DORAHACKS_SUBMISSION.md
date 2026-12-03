# DoraHacks Submission — SealedAuction (Gnome Tavern Hackathon | Gno.land)

- **Project Name:** SealedAuction
- **Tagline:** Commit-reveal Vickrey sealed-bid procurement & treasury auction realm on Gno.land with salted SHA-256 commitments, anti-griefing bond forfeiture, and strict pull-refund conservation.
- **GitHub Repository:** `https://github.com/cocvn157/sealed-auction`
- **Live Interactive Workbench:** `https://cocvn157.github.io/sealed-auction/`
- **Demo Video (MP4):** `https://cdn.jsdelivr.net/gh/cocvn157/sealed-auction@media/sealed-auction-demo.mp4`
- **Gno.land Realm Path (`onyx-1`):** `gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction`
- **Builder Key:** `g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4` (`@cocvn157`)
- **License:** MIT (`2026 Luu Quoc Trung (@cocvn157)`)

---

## Problem & Solution

On-chain DAO auctions and procurement tenders on transparent blockchains suffer from bid sniping, last-block front-running, and winner's curse. Naive commit-reveal schemes also fail when griefers commit dummy hashes and refuse to reveal after seeing rival bids.

**SealedAuction** provides:
1. **Domain-Separated SHA-256 Commit-Reveal (`CommitBid`, `RevealBid`)**
   - Salted commitment `sha256("sealedauction:v1|" + bidder + "|" + roundID + "|" + amount + "|" + salt)` prevents commitment copying across accounts or rounds.
   - Strict block-height phase locks (`CommitStartHeight..CommitEndHeight`, then `CommitEndHeight+1..RevealEndHeight`) block premature reveals and late reveals.
2. **Forward & Reverse Second-Price Vickrey Clearing (`SettleAuction`)**
   - **Forward:** Highest sealed bid wins and pays the second-highest revealed bid (falling back to `reserveUgnot` for a single valid reveal).
   - **Reverse Procurement:** DAO locks `reserveUgnot` max budget upfront; lowest supplier quote wins and receives the second-lowest revealed quote, refunding budget surplus to the DAO.
   - Equal bids break ties deterministically by earliest `RevealSeq`.
3. **Anti-Griefing Forfeiture & Strict Refund Conservation (`WithdrawRefund`, `ClaimProceeds`)**
   - Unrevealed commitments are forfeited 100% into `ForfeitedUgnot` at settlement.
   - Conservation verified on-chain (`sum(deposits) - forfeited - winnerPaidFromDeposit == refundable`), with Checks-Effects-Interactions pull withdrawals and `cur.Previous().IsUserCall()` EOA guards.
4. **Companion Workbench & Verification Suite**
   - Linux GitHub Actions CI building Gno `v1.8.0` and running `gno test -root-dir /tmp/gno -v .` cleanly.
   - Archival stone & brass workbench UI with SVG clearing diagram, `gnoweb Render(path)` & `GetAuctionJSON` explorer, 6-vector Adversarial Safety Lab, `49` Vitest tests, `tsc --noEmit` 0 errors, and copy-ready PowerShell `gnokey` commands for `onyx-1`.

---

## Exact `onyx-1` Deployment Commands (`tavern-builder`)

```powershell
gnokey maketx addpkg `
  -pkgpath "gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction" `
  -pkgdir ".\gno\r\cocvn157\sealedauction" `
  -max-deposit "50000000ugnot" `
  -gas-fee 100000ugnot -gas-wanted 8000000 `
  -chainid "onyx-1" -remote "https://rpc.onyx.testnets.gno.land:443" `
  tavern-builder
```
