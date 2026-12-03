package sealedauction

import (
	"chain"
	"chain/banker"
	"chain/runtime"
	"chain/runtime/unsafe"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"strings"

	"gno.land/p/nt/avl/v0"
	"gno.land/p/nt/seqid/v0"
	"gno.land/p/nt/ufmt/v0"
)

const genesisAuditDigest = "0000000000000000000000000000000000000000000000000000000000000000"

var (
	roundsByID              *avl.Tree // key: padUint64Key(roundID) -> *AuctionRound
	commitsByKey            *avl.Tree // key: commitKey(roundID, bidder) -> *BidCommit
	auditsBySeq             *avl.Tree // key: padUint64Key(seq) -> *AuditEntry
	nextRoundSeq            seqid.ID
	nextAuditSeq            seqid.ID
	latestAuditDigest       string
	totalBidderDepositUgnot int64
	totalForfeitedUgnot     int64
	totalRefundedUgnot      int64
	totalClearedUgnot       int64
	totalLockedUgnot        int64
)

func init() {
	roundsByID = avl.NewTree()
	commitsByKey = avl.NewTree()
	auditsBySeq = avl.NewTree()
	latestAuditDigest = genesisAuditDigest
}

// ComputeCommitment produces the canonical lowercase hex SHA-256 commitment:
// sha256("sealedauction:v1|" + bidder + "|" + roundID + "|" + amountUgnot + "|" + salt).
func ComputeCommitment(bidderStr string, roundID uint64, amountUgnot int64, salt string) string {
	cleanBidder := strings.TrimSpace(bidderStr)
	preimage := "sealedauction:v1|" +
		cleanBidder + "|" +
		strconv.FormatUint(roundID, 10) + "|" +
		strconv.FormatInt(amountUgnot, 10) + "|" +
		salt
	sum := sha256.Sum256([]byte(preimage))
	return hex.EncodeToString(sum[:])
}

// CreateAuction initializes a forward (highest-bid) or reverse (lowest-quote procurement)
// commit-reveal Vickrey auction round.
// For REVERSE auctions, the creator must attach exact ugnot == reserveUgnot as max-budget escrow.
func CreateAuction(
	cur realm,
	title string,
	note string,
	modeStr string,
	reserveUgnot int64,
	minDepositUgnot int64,
	commitStartHeight int64,
	commitEndHeight int64,
	revealEndHeight int64,
) uint64 {
	require(cur.Previous().IsUserCall(), "CreateAuction must be called directly by an EOA (maketx call)")
	seller := cur.Previous().Address()
	require(seller.IsValid(), "invalid seller address")

	cleanTitle := strings.TrimSpace(title)
	cleanNote := strings.TrimSpace(note)
	require(len(cleanTitle) >= 3 && len(cleanTitle) <= MaxTitleLen, "title must be 3..96 chars")
	require(len(cleanNote) <= MaxNoteLen, "note must be <= 280 chars")

	mode := AuctionMode(strings.ToUpper(strings.TrimSpace(modeStr)))
	require(mode == ModeForward || mode == ModeReverse, "mode must be FORWARD or REVERSE")

	require(reserveUgnot > 0, "reserveUgnot must be positive")
	require(minDepositUgnot > 0, "minDepositUgnot must be positive")

	curHeight := runtime.ChainHeight()
	require(commitStartHeight >= curHeight, "commitStartHeight must be >= current chain height")
	require(commitEndHeight > commitStartHeight, "commitEndHeight must exceed commitStartHeight")
	require(revealEndHeight > commitEndHeight, "revealEndHeight must exceed commitEndHeight")

	sent := unsafe.OriginSend()
	attached := sent.AmountOf(DenomUgnot)
	var sellerEscrow int64
	if mode == ModeReverse {
		require(attached == reserveUgnot, "REVERSE procurement auction requires exact attached ugnot == reserveUgnot budget")
		sellerEscrow = attached
		totalLockedUgnot = safeAddInt64(totalLockedUgnot, sellerEscrow)
	} else {
		require(attached == 0, "FORWARD auction creation does not accept attached ugnot")
	}

	roundID := uint64(nextRoundSeq.Next())
	round := &AuctionRound{
		ID:                roundID,
		Title:             cleanTitle,
		Note:              cleanNote,
		Mode:              mode,
		Seller:            seller,
		ReserveUgnot:      reserveUgnot,
		MinDepositUgnot:   minDepositUgnot,
		CommitStartHeight: commitStartHeight,
		CommitEndHeight:   commitEndHeight,
		RevealEndHeight:   revealEndHeight,
		CreatedAtBlk:      curHeight,
		SellerEscrowUgnot: sellerEscrow,
		CommitKeys:        make([]string, 0),
	}

	roundsByID.Set(padUint64Key(roundID), round)
	appendAudit("AUCTION_CREATED", roundID, seller, sellerEscrow, string(mode)+" | "+cleanTitle)

	chain.Emit(
		"AuctionCreated",
		"round_id", strconv.FormatUint(roundID, 10),
		"mode", string(mode),
		"seller", seller.String(),
		"reserve_ugnot", strconv.FormatInt(reserveUgnot, 10),
		"commit_end_height", strconv.FormatInt(commitEndHeight, 10),
		"reveal_end_height", strconv.FormatInt(revealEndHeight, 10),
	)
	return roundID
}

// CommitBid locks ugnot collateral and registers a salted SHA-256 commitment during the commit window.
// In FORWARD mode, deposit must be >= max(minDepositUgnot, reserveUgnot) and >= the eventual revealed bid.
// In REVERSE mode, deposit must be >= minDepositUgnot as an anti-griefing reveal bond.
func CommitBid(cur realm, roundID uint64, commitmentHex string) {
	require(cur.Previous().IsUserCall(), "CommitBid must be called directly by an EOA (maketx call)")
	bidder := cur.Previous().Address()
	require(bidder.IsValid(), "invalid bidder address")

	r := mustGetRound(roundID)
	require(!r.Settled, "auction round already settled")
	require(bidder != r.Seller, "auction creator cannot bid in own round")

	curHeight := runtime.ChainHeight()
	require(curHeight >= r.CommitStartHeight, "commit window has not opened yet")
	require(curHeight <= r.CommitEndHeight, "commit window has closed")

	cleanHex := strings.ToLower(strings.TrimSpace(commitmentHex))
	require(isValidHex64(cleanHex), "commitmentHex must be a 64-character lowercase SHA-256 hex digest")

	key := commitKey(roundID, bidder)
	require(!commitsByKey.Has(key), "bidder already committed to this round")

	sent := unsafe.OriginSend()
	deposit := sent.AmountOf(DenomUgnot)
	require(deposit >= r.MinDepositUgnot, "deposit below minDepositUgnot")
	if r.Mode == ModeForward {
		require(deposit >= r.ReserveUgnot, "FORWARD commit deposit must cover reserveUgnot floor")
	}

	c := &BidCommit{
		RoundID:         roundID,
		Bidder:          bidder,
		CommitmentHex:   cleanHex,
		DepositUgnot:    deposit,
		CommittedHeight: curHeight,
	}

	commitsByKey.Set(key, c)
	r.CommitKeys = append(r.CommitKeys, key)
	r.CommitCount++
	r.TotalDepositsUgnot = safeAddInt64(r.TotalDepositsUgnot, deposit)
	totalBidderDepositUgnot = safeAddInt64(totalBidderDepositUgnot, deposit)
	totalLockedUgnot = safeAddInt64(totalLockedUgnot, deposit)

	appendAudit("BID_COMMITTED", roundID, bidder, deposit, "seal="+cleanHex[:12])
	chain.Emit(
		"BidCommitted",
		"round_id", strconv.FormatUint(roundID, 10),
		"bidder", bidder.String(),
		"deposit_ugnot", strconv.FormatInt(deposit, 10),
		"commitment", cleanHex,
	)
}

// RevealBid verifies sha256("sealedauction:v1|" + bidder + "|" + roundID + "|" + amount + "|" + salt)
// during the reveal window and records deterministic reveal order for tie-breaking.
func RevealBid(cur realm, roundID uint64, amountUgnot int64, salt string) {
	require(cur.Previous().IsUserCall(), "RevealBid must be called directly by an EOA")
	bidder := cur.Previous().Address()
	require(bidder.IsValid(), "invalid bidder address")

	r := mustGetRound(roundID)
	require(!r.Settled, "auction round already settled")

	curHeight := runtime.ChainHeight()
	require(curHeight > r.CommitEndHeight, "cannot reveal before commit window closes")
	require(curHeight <= r.RevealEndHeight, "reveal window has expired; deposit subject to forfeit")

	c := mustGetCommit(roundID, bidder)
	require(!c.Revealed, "bid already revealed")
	require(!c.Forfeited, "commitment already forfeited")
	require(len(salt) >= MinSaltLen && len(salt) <= MaxSaltLen, "salt must be 8..128 chars")
	require(amountUgnot > 0, "revealed bid amount must be positive")

	if r.Mode == ModeForward {
		require(amountUgnot >= r.ReserveUgnot, "FORWARD bid below reserveUgnot floor")
		require(amountUgnot <= c.DepositUgnot, "FORWARD bid exceeds locked commit deposit")
	} else {
		require(amountUgnot <= r.ReserveUgnot, "REVERSE quote exceeds max budget ceiling")
	}

	expected := ComputeCommitment(bidder.String(), roundID, amountUgnot, salt)
	require(expected == c.CommitmentHex, "commitment verification failed: wrong amount, bidder, or salt")

	r.NextRevealSeq++
	c.Revealed = true
	c.BidAmountUgnot = amountUgnot
	c.RevealHeight = curHeight
	c.RevealSeq = r.NextRevealSeq
	r.RevealedCount++

	appendAudit(
		"BID_REVEALED",
		roundID,
		bidder,
		amountUgnot,
		ufmt.Sprintf("seq=%d height=%d", c.RevealSeq, curHeight),
	)
	chain.Emit(
		"BidRevealed",
		"round_id", strconv.FormatUint(roundID, 10),
		"bidder", bidder.String(),
		"bid_ugnot", strconv.FormatInt(amountUgnot, 10),
		"reveal_seq", strconv.FormatUint(c.RevealSeq, 10),
	)
}

// SettleAuction closes a round after RevealEndHeight, slashes unrevealed commitment bonds,
// resolves Vickrey second-price clearing with deterministic earliest-reveal tie-breaking,
// and computes exact refundable balances.
func SettleAuction(cur realm, roundID uint64) (address, int64) {
	require(cur.Previous().IsUserCall(), "SettleAuction must be called directly by an EOA")
	caller := cur.Previous().Address()

	r := mustGetRound(roundID)
	require(!r.Settled, "auction round already settled")

	curHeight := runtime.ChainHeight()
	require(curHeight > r.RevealEndHeight, "cannot settle before reveal window ends")

	revealed := make([]*BidCommit, 0)
	var forfeitedTotal int64
	var forfeitedCount int

	for i := 0; i < len(r.CommitKeys); i++ {
		val := commitsByKey.Get(r.CommitKeys[i])
		c, ok := val.(*BidCommit)
		require(ok && c != nil, "corrupt commit entry")
		if c.Revealed {
			revealed = append(revealed, c)
		} else {
			c.Forfeited = true
			c.RefundableUgnot = 0
			forfeitedTotal = safeAddInt64(forfeitedTotal, c.DepositUgnot)
			forfeitedCount++
		}
	}

	sortCommitsVickrey(revealed, r.Mode)

	var winner address
	var winningBid int64
	var clearingPrice int64
	var winnerPaidFromDeposit int64
	var sellerClaimable int64
	var winnerClaimable int64
	var refundableTotal int64

	if len(revealed) == 0 {
		if r.Mode == ModeReverse {
			sellerClaimable = safeAddInt64(r.SellerEscrowUgnot, forfeitedTotal)
		} else {
			sellerClaimable = forfeitedTotal
		}
	} else {
		winCommit := revealed[0]
		winner = winCommit.Bidder
		winningBid = winCommit.BidAmountUgnot

		if len(revealed) >= 2 {
			clearingPrice = revealed[1].BidAmountUgnot
		} else {
			clearingPrice = r.ReserveUgnot
		}

		if r.Mode == ModeForward {
			require(clearingPrice >= r.ReserveUgnot && clearingPrice <= winCommit.DepositUgnot, "invalid forward clearing price")
			winnerPaidFromDeposit = clearingPrice
			winCommit.RefundableUgnot = safeSubInt64(winCommit.DepositUgnot, clearingPrice)
			refundableTotal = safeAddInt64(refundableTotal, winCommit.RefundableUgnot)

			for i := 1; i < len(revealed); i++ {
				revealed[i].RefundableUgnot = revealed[i].DepositUgnot
				refundableTotal = safeAddInt64(refundableTotal, revealed[i].RefundableUgnot)
			}
			sellerClaimable = safeAddInt64(clearingPrice, forfeitedTotal)

			// Exact deposit conservation: sum(deposits) - forfeited - clearingPrice == refundable
			expectedRefundable := safeSubInt64(safeSubInt64(r.TotalDepositsUgnot, forfeitedTotal), winnerPaidFromDeposit)
			require(refundableTotal == expectedRefundable, "forward deposit conservation mismatch")
		} else {
			require(clearingPrice > 0 && clearingPrice <= r.SellerEscrowUgnot, "invalid reverse clearing price")
			for i := 0; i < len(revealed); i++ {
				revealed[i].RefundableUgnot = revealed[i].DepositUgnot
				refundableTotal = safeAddInt64(refundableTotal, revealed[i].RefundableUgnot)
			}
			winnerClaimable = clearingPrice
			surplusBudget := safeSubInt64(r.SellerEscrowUgnot, clearingPrice)
			sellerClaimable = safeAddInt64(surplusBudget, forfeitedTotal)

			// Exact bond conservation: sum(deposits) - forfeited == refundable
			expectedRefundable := safeSubInt64(r.TotalDepositsUgnot, forfeitedTotal)
			require(refundableTotal == expectedRefundable, "reverse deposit conservation mismatch")
			require(safeAddInt64(winnerClaimable, sellerClaimable) == safeAddInt64(r.SellerEscrowUgnot, forfeitedTotal), "reverse escrow conservation mismatch")
		}
	}

	r.Settled = true
	r.SettledAtBlk = curHeight
	r.Winner = winner
	r.WinningBidUgnot = winningBid
	r.ClearingPriceUgnot = clearingPrice
	r.ForfeitedUgnot = forfeitedTotal
	r.ForfeitedCount = forfeitedCount
	r.RefundableUgnot = refundableTotal
	r.WinnerPaidFromDepositUgnot = winnerPaidFromDeposit
	r.SellerClaimableUgnot = sellerClaimable
	r.WinnerClaimableUgnot = winnerClaimable

	totalForfeitedUgnot = safeAddInt64(totalForfeitedUgnot, forfeitedTotal)
	totalClearedUgnot = safeAddInt64(totalClearedUgnot, clearingPrice)

	winStr := "NONE"
	if winner.IsValid() {
		winStr = winner.String()
	}
	appendAudit(
		"AUCTION_SETTLED",
		roundID,
		caller,
		clearingPrice,
		ufmt.Sprintf("winner=%s clearing=%d forfeited=%d refundable=%d", winStr, clearingPrice, forfeitedTotal, refundableTotal),
	)
	chain.Emit(
		"AuctionSettled",
		"round_id", strconv.FormatUint(roundID, 10),
		"winner", winStr,
		"winning_bid_ugnot", strconv.FormatInt(winningBid, 10),
		"clearing_price_ugnot", strconv.FormatInt(clearingPrice, 10),
		"forfeited_ugnot", strconv.FormatInt(forfeitedTotal, 10),
		"refundable_ugnot", strconv.FormatInt(refundableTotal, 10),
	)
	return winner, clearingPrice
}

// WithdrawRefund lets a validly revealed bidder pull their refundable deposit/surplus
// after auction settlement with Checks-Effects-Interactions double-claim protection.
func WithdrawRefund(cur realm, roundID uint64) int64 {
	require(cur.Previous().IsUserCall(), "WithdrawRefund must be called directly by an EOA")
	caller := cur.Previous().Address()
	require(caller.IsValid(), "invalid caller address")

	r := mustGetRound(roundID)
	require(r.Settled, "auction round not yet settled")

	c := mustGetCommit(roundID, caller)
	require(!c.Forfeited, "unrevealed commitment bond was forfeited")
	require(!c.RefundClaimed, "refund already withdrawn")

	amount := c.RefundableUgnot
	require(amount > 0, "no refundable ugnot remaining")

	// Checks-Effects-Interactions: commit state updates before banker.SendCoins
	c.RefundClaimed = true
	c.RefundableUgnot = 0
	r.RefundableUgnot = safeSubInt64(r.RefundableUgnot, amount)
	r.TotalWithdrawnUgnot = safeAddInt64(r.TotalWithdrawnUgnot, amount)
	totalRefundedUgnot = safeAddInt64(totalRefundedUgnot, amount)
	totalLockedUgnot = safeSubInt64(totalLockedUgnot, amount)

	appendAudit("REFUND_WITHDRAWN", roundID, caller, amount, r.Title)

	realmAddr := cur.Address()
	banker_ := banker.NewBanker(banker.BankerTypeRealmSend, cur)
	require(banker_.GetCoin(realmAddr, DenomUgnot) >= amount, "realm treasury deficit")
	banker_.SendCoins(realmAddr, caller, chain.NewCoins(chain.NewCoin(DenomUgnot, amount)))

	chain.Emit(
		"RefundWithdrawn",
		"round_id", strconv.FormatUint(roundID, 10),
		"bidder", caller.String(),
		"amount_ugnot", strconv.FormatInt(amount, 10),
	)
	return amount
}

// ClaimProceeds lets the auction creator (FORWARD proceeds + forfeited bonds, or REVERSE budget surplus + forfeited bonds)
// or the REVERSE winner (clearing price payout) pull settled proceeds with Checks-Effects-Interactions.
func ClaimProceeds(cur realm, roundID uint64) int64 {
	require(cur.Previous().IsUserCall(), "ClaimProceeds must be called directly by an EOA")
	caller := cur.Previous().Address()
	require(caller.IsValid(), "invalid caller address")

	r := mustGetRound(roundID)
	require(r.Settled, "auction round not yet settled")

	var amount int64
	if caller == r.Seller && r.SellerClaimableUgnot > 0 {
		amount = r.SellerClaimableUgnot
		r.SellerClaimableUgnot = 0
	} else if r.Mode == ModeReverse && caller == r.Winner && r.WinnerClaimableUgnot > 0 {
		amount = r.WinnerClaimableUgnot
		r.WinnerClaimableUgnot = 0
	} else {
		panic("no claimable proceeds for caller")
	}

	r.TotalWithdrawnUgnot = safeAddInt64(r.TotalWithdrawnUgnot, amount)
	totalLockedUgnot = safeSubInt64(totalLockedUgnot, amount)

	appendAudit("PROCEEDS_CLAIMED", roundID, caller, amount, r.Title)

	realmAddr := cur.Address()
	banker_ := banker.NewBanker(banker.BankerTypeRealmSend, cur)
	require(banker_.GetCoin(realmAddr, DenomUgnot) >= amount, "realm treasury deficit")
	banker_.SendCoins(realmAddr, caller, chain.NewCoins(chain.NewCoin(DenomUgnot, amount)))

	chain.Emit(
		"ProceedsClaimed",
		"round_id", strconv.FormatUint(roundID, 10),
		"recipient", caller.String(),
		"amount_ugnot", strconv.FormatInt(amount, 10),
	)
	return amount
}

// GetRealmStats returns a defensive value-type snapshot of global realm metrics.
func GetRealmStats() RealmStats {
	return RealmStats{
		ChainID:                 runtime.ChainID(),
		BlockHeight:             runtime.ChainHeight(),
		RoundCount:              roundsByID.Size(),
		CommitCount:             commitsByKey.Size(),
		AuditCount:              auditsBySeq.Size(),
		TotalBidderDepositUgnot: totalBidderDepositUgnot,
		TotalForfeitedUgnot:     totalForfeitedUgnot,
		TotalRefundedUgnot:      totalRefundedUgnot,
		TotalClearedUgnot:       totalClearedUgnot,
		TotalLockedUgnot:        totalLockedUgnot,
		LatestAuditDigest:       latestAuditDigest,
	}
}

// GetAuctionView returns a defensive value-type snapshot of a round at current block height.
func GetAuctionView(roundID uint64) AuctionView {
	return mustGetRound(roundID).toView(runtime.ChainHeight())
}

// GetCommitView returns a defensive value-type snapshot of a bidder's commitment in a round.
func GetCommitView(roundID uint64, bidderStr string) BidCommitView {
	bidder := address(strings.TrimSpace(bidderStr))
	require(bidder.IsValid(), "invalid bidder address")
	return mustGetCommit(roundID, bidder).toView()
}

// GetAuctionJSON returns a deterministic JSON payload for an auction round and all its commitments.
func GetAuctionJSON(roundID uint64) string {
	r := mustGetRound(roundID)
	v := r.toView(runtime.ChainHeight())

	winStr := ""
	if v.Winner.IsValid() {
		winStr = v.Winner.String()
	}

	var sb strings.Builder
	sb.WriteString("{")
	sb.WriteString(`"id":` + strconv.FormatUint(v.ID, 10) + ",")
	sb.WriteString(`"title":"` + jsonEscape(v.Title) + `",`)
	sb.WriteString(`"note":"` + jsonEscape(v.Note) + `",`)
	sb.WriteString(`"mode":"` + string(v.Mode) + `",`)
	sb.WriteString(`"status":"` + string(v.Status) + `",`)
	sb.WriteString(`"seller":"` + v.Seller.String() + `",`)
	sb.WriteString(`"reserveUgnot":` + strconv.FormatInt(v.ReserveUgnot, 10) + ",")
	sb.WriteString(`"minDepositUgnot":` + strconv.FormatInt(v.MinDepositUgnot, 10) + ",")
	sb.WriteString(`"commitStartHeight":` + strconv.FormatInt(v.CommitStartHeight, 10) + ",")
	sb.WriteString(`"commitEndHeight":` + strconv.FormatInt(v.CommitEndHeight, 10) + ",")
	sb.WriteString(`"revealEndHeight":` + strconv.FormatInt(v.RevealEndHeight, 10) + ",")
	sb.WriteString(`"settled":` + strconv.FormatBool(v.Settled) + ",")
	sb.WriteString(`"settledAtBlk":` + strconv.FormatInt(v.SettledAtBlk, 10) + ",")
	sb.WriteString(`"winner":"` + winStr + `",`)
	sb.WriteString(`"winningBidUgnot":` + strconv.FormatInt(v.WinningBidUgnot, 10) + ",")
	sb.WriteString(`"clearingPriceUgnot":` + strconv.FormatInt(v.ClearingPriceUgnot, 10) + ",")
	sb.WriteString(`"sellerEscrowUgnot":` + strconv.FormatInt(v.SellerEscrowUgnot, 10) + ",")
	sb.WriteString(`"totalDepositsUgnot":` + strconv.FormatInt(v.TotalDepositsUgnot, 10) + ",")
	sb.WriteString(`"forfeitedUgnot":` + strconv.FormatInt(v.ForfeitedUgnot, 10) + ",")
	sb.WriteString(`"refundableUgnot":` + strconv.FormatInt(v.RefundableUgnot, 10) + ",")
	sb.WriteString(`"winnerPaidFromDepositUgnot":` + strconv.FormatInt(v.WinnerPaidFromDepositUgnot, 10) + ",")
	sb.WriteString(`"sellerClaimableUgnot":` + strconv.FormatInt(v.SellerClaimableUgnot, 10) + ",")
	sb.WriteString(`"winnerClaimableUgnot":` + strconv.FormatInt(v.WinnerClaimableUgnot, 10) + ",")
	sb.WriteString(`"totalWithdrawnUgnot":` + strconv.FormatInt(v.TotalWithdrawnUgnot, 10) + ",")
	sb.WriteString(`"commitCount":` + strconv.Itoa(v.CommitCount) + ",")
	sb.WriteString(`"revealedCount":` + strconv.Itoa(v.RevealedCount) + ",")
	sb.WriteString(`"forfeitedCount":` + strconv.Itoa(v.ForfeitedCount) + ",")
	sb.WriteString(`"commits":[`)

	for i := 0; i < len(r.CommitKeys); i++ {
		if i > 0 {
			sb.WriteString(",")
		}
		c := commitsByKey.Get(r.CommitKeys[i]).(*BidCommit)
		sb.WriteString("{")
		sb.WriteString(`"bidder":"` + c.Bidder.String() + `",`)
		sb.WriteString(`"commitmentHex":"` + c.CommitmentHex + `",`)
		sb.WriteString(`"depositUgnot":` + strconv.FormatInt(c.DepositUgnot, 10) + ",")
		sb.WriteString(`"committedHeight":` + strconv.FormatInt(c.CommittedHeight, 10) + ",")
		sb.WriteString(`"revealed":` + strconv.FormatBool(c.Revealed) + ",")
		sb.WriteString(`"bidAmountUgnot":` + strconv.FormatInt(c.BidAmountUgnot, 10) + ",")
		sb.WriteString(`"revealHeight":` + strconv.FormatInt(c.RevealHeight, 10) + ",")
		sb.WriteString(`"revealSeq":` + strconv.FormatUint(c.RevealSeq, 10) + ",")
		sb.WriteString(`"forfeited":` + strconv.FormatBool(c.Forfeited) + ",")
		sb.WriteString(`"refundableUgnot":` + strconv.FormatInt(c.RefundableUgnot, 10) + ",")
		sb.WriteString(`"refundClaimed":` + strconv.FormatBool(c.RefundClaimed))
		sb.WriteString("}")
	}

	sb.WriteString("]}")
	return sb.String()
}

// GetRealmStatsJSON returns global realm accounting and chain metadata as JSON.
func GetRealmStatsJSON() string {
	s := GetRealmStats()
	var sb strings.Builder
	sb.WriteString("{")
	sb.WriteString(`"chainId":"` + jsonEscape(s.ChainID) + `",`)
	sb.WriteString(`"blockHeight":` + strconv.FormatInt(s.BlockHeight, 10) + ",")
	sb.WriteString(`"roundCount":` + strconv.Itoa(s.RoundCount) + ",")
	sb.WriteString(`"commitCount":` + strconv.Itoa(s.CommitCount) + ",")
	sb.WriteString(`"auditCount":` + strconv.Itoa(s.AuditCount) + ",")
	sb.WriteString(`"totalBidderDepositUgnot":` + strconv.FormatInt(s.TotalBidderDepositUgnot, 10) + ",")
	sb.WriteString(`"totalForfeitedUgnot":` + strconv.FormatInt(s.TotalForfeitedUgnot, 10) + ",")
	sb.WriteString(`"totalRefundedUgnot":` + strconv.FormatInt(s.TotalRefundedUgnot, 10) + ",")
	sb.WriteString(`"totalClearedUgnot":` + strconv.FormatInt(s.TotalClearedUgnot, 10) + ",")
	sb.WriteString(`"totalLockedUgnot":` + strconv.FormatInt(s.TotalLockedUgnot, 10) + ",")
	sb.WriteString(`"latestAuditDigest":"` + s.LatestAuditDigest + `"`)
	sb.WriteString("}")
	return sb.String()
}

// sortCommitsVickrey orders revealed commits deterministically by price then earliest RevealSeq.
func sortCommitsVickrey(list []*BidCommit, mode AuctionMode) {
	for i := 1; i < len(list); i++ {
		cur := list[i]
		j := i - 1
		for j >= 0 && beatsVickrey(cur, list[j], mode) {
			list[j+1] = list[j]
			j--
		}
		list[j+1] = cur
	}
}

func beatsVickrey(a, b *BidCommit, mode AuctionMode) bool {
	if a.BidAmountUgnot != b.BidAmountUgnot {
		if mode == ModeForward {
			return a.BidAmountUgnot > b.BidAmountUgnot
		}
		return a.BidAmountUgnot < b.BidAmountUgnot
	}
	return a.RevealSeq < b.RevealSeq
}

func mustGetRound(roundID uint64) *AuctionRound {
	r, ok := roundsByID.Get(padUint64Key(roundID)).(*AuctionRound)
	require(ok && r != nil, "auction round not found")
	return r
}

func mustGetCommit(roundID uint64, bidder address) *BidCommit {
	c, ok := commitsByKey.Get(commitKey(roundID, bidder)).(*BidCommit)
	require(ok && c != nil, "commitment not found for bidder in round")
	return c
}

func appendAudit(action string, roundID uint64, actor address, amountUgnot int64, note string) {
	seq := uint64(nextAuditSeq.Next())
	height := runtime.ChainHeight()
	prev := latestAuditDigest

	payload := ufmt.Sprintf(
		"%s|%d|%d|%s|%d|%s|%d|%s",
		prev,
		seq,
		height,
		action,
		roundID,
		actor.String(),
		amountUgnot,
		note,
	)
	sum := sha256.Sum256([]byte(payload))
	digest := hex.EncodeToString(sum[:])

	entry := &AuditEntry{
		Seq:         seq,
		Height:      height,
		Action:      action,
		RoundID:     roundID,
		Actor:       actor,
		AmountUgnot: amountUgnot,
		Note:        note,
		PrevDigest:  prev,
		Digest:      digest,
	}
	auditsBySeq.Set(padUint64Key(seq), entry)
	latestAuditDigest = digest
}
