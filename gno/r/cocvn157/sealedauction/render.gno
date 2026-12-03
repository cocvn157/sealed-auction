package sealedauction

import (
	"chain/runtime"
	"strconv"
	"strings"

	"gno.land/p/nt/ufmt/v0"
)

// Render serves deterministic gnoweb markdown views for:
//   - "" or "/"      : SealedAuction dashboard (rounds, TVL, audit summary)
//   - "round/<id>"   : Detailed round status, commit-reveal ledger, and clearing math
//   - "audit"        : Tamper-evident SHA-256 chained audit trail
//   - "safety"       : Cryptographic & accounting invariants
func Render(path string) string {
	clean := strings.Trim(strings.TrimSpace(path), "/")
	if clean == "" {
		return renderHome()
	}

	parts := strings.Split(clean, "/")
	switch {
	case len(parts) == 2 && parts[0] == "round":
		id, err := strconv.ParseUint(parts[1], 10, 64)
		if err != nil || id == 0 {
			return "# 404 — Invalid Round ID\n\nExpected `/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction:round/<id>`."
		}
		return renderRound(id)
	case len(parts) == 1 && parts[0] == "audit":
		return renderAudit()
	case len(parts) == 1 && parts[0] == "safety":
		return renderSafety()
	default:
		return "# 404 — Route Not Found\n\nAvailable routes: `/`, `round/<id>`, `audit`, `safety`."
	}
}

func renderHome() string {
	curHeight := runtime.ChainHeight()
	var sb strings.Builder
	sb.WriteString("# SealedAuction — Commit-Reveal Vickrey Auction Realm\n\n")
	sb.WriteString("Salted SHA-256 commit-reveal sealed-bid forward and reverse procurement auctions on Gno.land with second-price Vickrey clearing, anti-griefing bond forfeiture, and pull-based refund accounting.\n\n")

	sb.WriteString("| Metric | Value |\n")
	sb.WriteString("|---|---|\n")
	sb.WriteString(ufmt.Sprintf("| Chain / Height | `%s` @ `#%d` |\n", runtime.ChainID(), curHeight))
	sb.WriteString(ufmt.Sprintf("| Rounds / Commits | `%d` rounds · `%d` seals |\n", roundsByID.Size(), commitsByKey.Size()))
	sb.WriteString(ufmt.Sprintf("| Total Bidder Deposits | `%d ugnot` |\n", totalBidderDepositUgnot))
	sb.WriteString(ufmt.Sprintf("| Cleared Volume | `%d ugnot` |\n", totalClearedUgnot))
	sb.WriteString(ufmt.Sprintf("| Forfeited Griefing Bonds | `%d ugnot` |\n", totalForfeitedUgnot))
	sb.WriteString(ufmt.Sprintf("| Refunded to Bidders | `%d ugnot` |\n", totalRefundedUgnot))
	sb.WriteString(ufmt.Sprintf("| Currently Locked Escrow | `%d ugnot` |\n", totalLockedUgnot))
	sb.WriteString(ufmt.Sprintf("| Audit Chain Head | `%s` |\n\n", shortDigest(latestAuditDigest)))

	sb.WriteString("## Navigation\n\n")
	sb.WriteString("- [Audit Ledger (:audit)](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction:audit)\n")
	sb.WriteString("- [Security & Conservation Invariants (:safety)](/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction:safety)\n\n")

	sb.WriteString("## Auction Rounds\n\n")
	if roundsByID.Size() == 0 {
		sb.WriteString("_No auction rounds created yet. Call `CreateAuction` to open a sealed-bid round._\n\n")
	} else {
		sb.WriteString("| Round | Title | Mode | Status | Reserve | Deposits | Clearing | Windows | Detail |\n")
		sb.WriteString("|---|---|---|---|---|---|---|---|---|\n")
		roundsByID.ReverseIterate("", "", func(_ string, val any) bool {
			v := val.(*AuctionRound).toView(curHeight)
			clearingText := "pending"
			if v.Settled {
				clearingText = strconv.FormatInt(v.ClearingPriceUgnot, 10) + " ugnot"
			}
			sb.WriteString(ufmt.Sprintf(
				"| #%d | %s | `%s` | `%s` | %d | %d | %s | C:#%d-%d / R:#%d | [View](:round/%d) |\n",
				v.ID,
				v.Title,
				string(v.Mode),
				string(v.Status),
				v.ReserveUgnot,
				v.TotalDepositsUgnot,
				clearingText,
				v.CommitStartHeight,
				v.CommitEndHeight,
				v.RevealEndHeight,
				v.ID,
			))
			return false
		})
		sb.WriteString("\n")
	}

	sb.WriteString("## Recent Audit Trail\n\n")
	sb.WriteString(renderAuditTable(6))
	return sb.String()
}

func renderRound(id uint64) string {
	val := roundsByID.Get(padUint64Key(id))
	r, ok := val.(*AuctionRound)
	if !ok || r == nil {
		return ufmt.Sprintf("# 404 — Round #%d Not Found\n\n[Back to SealedAuction](:)", id)
	}
	v := r.toView(runtime.ChainHeight())

	var sb strings.Builder
	sb.WriteString(ufmt.Sprintf("# Round #%d — %s\n\n", v.ID, v.Title))
	if v.Note != "" {
		sb.WriteString(v.Note + "\n\n")
	}

	winText := "_None_"
	if v.Winner.IsValid() {
		winText = "`" + v.Winner.String() + "`"
	}

	sb.WriteString("| Field | Value |\n")
	sb.WriteString("|---|---|\n")
	sb.WriteString(ufmt.Sprintf("| Mode / Status | `%s` · `%s` |\n", string(v.Mode), string(v.Status)))
	sb.WriteString(ufmt.Sprintf("| Creator | `%s` |\n", v.Seller.String()))
	sb.WriteString(ufmt.Sprintf("| Reserve Price | `%d ugnot` |\n", v.ReserveUgnot))
	sb.WriteString(ufmt.Sprintf("| Minimum Commit Deposit | `%d ugnot` |\n", v.MinDepositUgnot))
	sb.WriteString(ufmt.Sprintf("| Commit Window | `#%d` to `#%d` |\n", v.CommitStartHeight, v.CommitEndHeight))
	sb.WriteString(ufmt.Sprintf("| Reveal Deadline | `#%d` |\n", v.RevealEndHeight))
	sb.WriteString(ufmt.Sprintf("| Total Bidder Deposits | `%d ugnot` (%d commits, %d revealed, %d forfeited) |\n", v.TotalDepositsUgnot, v.CommitCount, v.RevealedCount, v.ForfeitedCount))
	sb.WriteString(ufmt.Sprintf("| Forfeited Bonds | `%d ugnot` |\n", v.ForfeitedUgnot))
	sb.WriteString(ufmt.Sprintf("| Remaining Bidder Refundable | `%d ugnot` |\n", v.RefundableUgnot))
	sb.WriteString(ufmt.Sprintf("| Winner | %s |\n", winText))
	sb.WriteString(ufmt.Sprintf("| Winning Bid / Vickrey Clearing | `%d ugnot` / `%d ugnot` |\n", v.WinningBidUgnot, v.ClearingPriceUgnot))
	if v.Settled {
		sb.WriteString(ufmt.Sprintf("| Settled At Block | `#%d` |\n", v.SettledAtBlk))
	}
	sb.WriteString("\n")

	sb.WriteString("## Sealed Commitments & Reveals\n\n")
	if len(r.CommitKeys) == 0 {
		sb.WriteString("_No sealed commitments submitted yet._\n\n")
	} else {
		sb.WriteString("| Bidder | Seal Hash | Deposit | State | Revealed Bid | Order | Refundable |\n")
		sb.WriteString("|---|---|---|---|---|---|---|\n")
		for i := 0; i < len(r.CommitKeys); i++ {
			c := commitsByKey.Get(r.CommitKeys[i]).(*BidCommit)
			state := "SEALED"
			bidCol := "-"
			orderCol := "-"
			if c.Revealed {
				state = "REVEALED"
				bidCol = strconv.FormatInt(c.BidAmountUgnot, 10)
				orderCol = ufmt.Sprintf("#%d @ blk %d", c.RevealSeq, c.RevealHeight)
			} else if c.Forfeited {
				state = "FORFEITED"
			}
			refundCol := strconv.FormatInt(c.RefundableUgnot, 10)
			if c.RefundClaimed {
				refundCol = "CLAIMED"
			}
			sb.WriteString(ufmt.Sprintf(
				"| `%s` | `%s` | %d | `%s` | %s | %s | %s |\n",
				shortAddr(c.Bidder),
				shortDigest(c.CommitmentHex),
				c.DepositUgnot,
				state,
				bidCol,
				orderCol,
				refundCol,
			))
		}
		sb.WriteString("\n")
	}

	sb.WriteString("[Back to Dashboard](:) · [Audit Ledger](:audit)\n")
	return sb.String()
}

func renderAudit() string {
	var sb strings.Builder
	sb.WriteString("# SealedAuction — Tamper-Evident Audit Ledger\n\n")
	sb.WriteString(ufmt.Sprintf("Chain head digest: `%s`\n\n", latestAuditDigest))
	sb.WriteString(renderAuditTable(60))
	sb.WriteString("\n[Back to Dashboard](:)\n")
	return sb.String()
}

func renderAuditTable(limit int) string {
	if auditsBySeq.Size() == 0 {
		return "_No audit entries recorded._\n"
	}
	var sb strings.Builder
	sb.WriteString("| Seq | Block | Action | Round | Actor | Amount | Digest |\n")
	sb.WriteString("|---|---|---|---|---|---|---|\n")
	count := 0
	auditsBySeq.ReverseIterate("", "", func(_ string, val any) bool {
		e := val.(*AuditEntry)
		sb.WriteString(ufmt.Sprintf(
			"| #%d | %d | `%s` | #%d | `%s` | %d | `%s` |\n",
			e.Seq,
			e.Height,
			e.Action,
			e.RoundID,
			shortAddr(e.Actor),
			e.AmountUgnot,
			shortDigest(e.Digest),
		))
		count++
		return count >= limit
	})
	return sb.String()
}

func renderSafety() string {
	var sb strings.Builder
	sb.WriteString("# SealedAuction — Cryptographic & Accounting Invariants\n\n")
	sb.WriteString("1. **Domain-Separated SHA-256 Seal:** `sha256(\"sealedauction:v1|\" + bidder + \"|\" + roundID + \"|\" + amountUgnot + \"|\" + salt)` binds the bidder address and round ID so commitments cannot be copied or replayed across accounts or rounds.\n")
	sb.WriteString("2. **Phase-Locked Windows:** `CommitBid` runs only in `[CommitStartHeight, CommitEndHeight]`; `RevealBid` runs only in `(CommitEndHeight, RevealEndHeight]`; `SettleAuction` runs only after `RevealEndHeight`.\n")
	sb.WriteString("3. **Anti-Griefing Bond Forfeiture:** Unrevealed commits are slashed 100% into `ForfeitedUgnot` at settlement, preventing no-show griefing attacks.\n")
	sb.WriteString("4. **Strict Refund Conservation:** `sum(deposits) - forfeited - winnerPaidFromDeposit == sum(refundable)` is verified on-chain before marking a round settled.\n")
	sb.WriteString("5. **Deterministic Tie-Breaking & Pull-Claim CEI:** Equal bids resolve strictly by earliest `RevealSeq`; `WithdrawRefund` and `ClaimProceeds` require EOA `IsUserCall()` and zero claimable state before `banker.SendCoins`.\n\n")
	sb.WriteString("[Back to Dashboard](:)\n")
	return sb.String()
}

func shortDigest(d string) string {
	if len(d) <= 16 {
		return d
	}
	return d[:10] + "..." + d[len(d)-6:]
}

func shortAddr(a address) string {
	s := a.String()
	if len(s) <= 14 {
		return s
	}
	return s[:8] + "..." + s[len(s)-4:]
}
