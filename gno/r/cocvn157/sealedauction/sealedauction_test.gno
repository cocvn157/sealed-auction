package sealedauction

import (
	"chain"
	"chain/banker"
	"chain/runtime"
	"strings"
	"testing"
)

const (
	sellerAddr = address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
	aliceAddr  = address("g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj")
	bobAddr    = address("g10p5yt46ypn5wey48zqevauwjlyaghh5vtdz7yg")
	carolAddr  = address("g1ecely4gjy0yl6s9kt409ll330q9hk2lj9ls3ec")
)

func realmAddr() address {
	return chain.PackageAddress("gno.land/r/g1fhl5xrwkjy3enekd3puz5w8j2d4252uwhewdf4/sealedauction")
}

func assertPanics(t *testing.T, label string, fn func()) {
	t.Helper()
	if rec := revive(fn); rec == nil {
		t.Fatalf("expected panic for %s, but succeeded", label)
	}
}

func prepSend(addr address, ugnot int64) {
	testing.SetOriginCaller(addr)
	if ugnot > 0 {
		coins := chain.NewCoins(chain.NewCoin("ugnot", ugnot))
		testing.SetOriginSend(coins)
		testing.IssueCoins(realmAddr(), coins)
	} else {
		testing.SetOriginSend(chain.Coins{})
	}
}

func TestForwardVickreyCommitRevealForfeitAndWithdraw(cur realm, t *testing.T) {
	h := runtime.ChainHeight()
	commitStart := h
	commitEnd := h + 10
	revealEnd := h + 20

	testing.SetRealm(testing.NewUserRealm(sellerAddr))
	prepSend(sellerAddr, 0)
	roundID := CreateAuction(
		cross(cur),
		"Treasury Validator Slot #4",
		"Forward second-price sealed auction",
		"FORWARD",
		100000,
		100000,
		commitStart,
		commitEnd,
		revealEnd,
	)

	// Seller cannot bid in own auction
	aliceHash := ComputeCommitment(aliceAddr.String(), roundID, 420000, "alice-salt-9911")
	bobHash := ComputeCommitment(bobAddr.String(), roundID, 310000, "bob-salt-7722")
	carolHash := ComputeCommitment(carolAddr.String(), roundID, 500000, "carol-grief-3344")

	testing.SetRealm(testing.NewUserRealm(sellerAddr))
	prepSend(sellerAddr, 200000)
	assertPanics(t, "seller self-bid", func() {
		CommitBid(cross(cur), roundID, aliceHash)
	})

	// Alice commits 500,000 ugnot for a 420,000 bid; Bob commits 350,000 for 310,000; Carol commits 150,000 and never reveals
	testing.SetRealm(testing.NewUserRealm(aliceAddr))
	prepSend(aliceAddr, 500000)
	CommitBid(cross(cur), roundID, aliceHash)

	testing.SetRealm(testing.NewUserRealm(bobAddr))
	prepSend(bobAddr, 350000)
	CommitBid(cross(cur), roundID, bobHash)

	testing.SetRealm(testing.NewUserRealm(carolAddr))
	prepSend(carolAddr, 150000)
	CommitBid(cross(cur), roundID, carolHash)

	// Premature reveal during commit window must panic
	testing.SetRealm(testing.NewUserRealm(aliceAddr))
	prepSend(aliceAddr, 0)
	assertPanics(t, "premature reveal", func() {
		RevealBid(cross(cur), roundID, 420000, "alice-salt-9911")
	})

	// Move into reveal window
	testing.SkipHeights(11)

	// Wrong salt rejection
	assertPanics(t, "wrong salt reveal", func() {
		RevealBid(cross(cur), roundID, 420000, "wrong-salt-0000")
	})

	// Valid reveals for Alice and Bob; Carol skips reveal
	RevealBid(cross(cur), roundID, 420000, "alice-salt-9911")
	testing.SetRealm(testing.NewUserRealm(bobAddr))
	prepSend(bobAddr, 0)
	RevealBid(cross(cur), roundID, 310000, "bob-salt-7722")

	// Settle before revealEndHeight must panic
	assertPanics(t, "premature settle", func() {
		SettleAuction(cross(cur), roundID)
	})

	// Move past revealEndHeight -> late reveal must fail; Settle succeeds
	testing.SkipHeights(10)
	testing.SetRealm(testing.NewUserRealm(carolAddr))
	prepSend(carolAddr, 0)
	assertPanics(t, "late reveal after revealEndHeight", func() {
		RevealBid(cross(cur), roundID, 500000, "carol-grief-3344")
	})

	testing.SetRealm(testing.NewUserRealm(sellerAddr))
	prepSend(sellerAddr, 0)
	winner, clearing := SettleAuction(cross(cur), roundID)
	if winner != aliceAddr {
		t.Fatalf("expected Alice winner, got %s", winner.String())
	}
	if clearing != 310000 {
		t.Fatalf("expected second-price clearing 310000, got %d", clearing)
	}

	v := GetAuctionView(roundID)
	// Total deposits: 500k + 350k + 150k = 1,000,000. Forfeited (Carol): 150,000.
	// Clearing paid from Alice's deposit: 310,000.
	// Refundable: (500k - 310k) + 350k = 190k + 350k = 540,000 == 1,000,000 - 150,000 - 310,000!
	if v.TotalDepositsUgnot != 1000000 || v.ForfeitedUgnot != 150000 || v.RefundableUgnot != 540000 {
		t.Fatalf("unexpected accounting: %+v", v)
	}

	// Alice withdraws 190,000 excess; second withdraw must panic
	aliceBefore := banker.NewReadonlyBanker().GetCoin(aliceAddr, "ugnot")
	testing.SetRealm(testing.NewUserRealm(aliceAddr))
	prepSend(aliceAddr, 0)
	aliceRefund := WithdrawRefund(cross(cur), roundID)
	if aliceRefund != 190000 {
		t.Fatalf("expected Alice refund 190000, got %d", aliceRefund)
	}
	aliceAfter := banker.NewReadonlyBanker().GetCoin(aliceAddr, "ugnot")
	if aliceAfter-aliceBefore != 190000 {
		t.Fatalf("expected Alice balance +190000, got %d", aliceAfter-aliceBefore)
	}
	assertPanics(t, "double refund withdraw Alice", func() {
		WithdrawRefund(cross(cur), roundID)
	})

	// Bob withdraws full 350,000; Carol forfeited cannot withdraw
	testing.SetRealm(testing.NewUserRealm(bobAddr))
	prepSend(bobAddr, 0)
	bobRefund := WithdrawRefund(cross(cur), roundID)
	if bobRefund != 350000 {
		t.Fatalf("expected Bob refund 350000, got %d", bobRefund)
	}
	testing.SetRealm(testing.NewUserRealm(carolAddr))
	prepSend(carolAddr, 0)
	assertPanics(t, "forfeited Carol withdraw", func() {
		WithdrawRefund(cross(cur), roundID)
	})

	// Seller claims 310,000 clearing + 150,000 forfeited = 460,000
	sellerBefore := banker.NewReadonlyBanker().GetCoin(sellerAddr, "ugnot")
	testing.SetRealm(testing.NewUserRealm(sellerAddr))
	prepSend(sellerAddr, 0)
	proceeds := ClaimProceeds(cross(cur), roundID)
	if proceeds != 460000 {
		t.Fatalf("expected seller proceeds 460000, got %d", proceeds)
	}
	sellerAfter := banker.NewReadonlyBanker().GetCoin(sellerAddr, "ugnot")
	if sellerAfter-sellerBefore != 460000 {
		t.Fatalf("expected seller balance +460000, got %d", sellerAfter-sellerBefore)
	}
	assertPanics(t, "double ClaimProceeds", func() {
		ClaimProceeds(cross(cur), roundID)
	})

	// Render("") & GetAuctionJSON checks
	homeMd := Render("")
	if !strings.Contains(homeMd, "Treasury Validator Slot #4") || !strings.Contains(homeMd, "SETTLED") {
		t.Fatalf("Render('') missing expected round output")
	}
	roundMd := Render("round/" + "1")
	if !strings.Contains(roundMd, "FORFEITED") || !strings.Contains(roundMd, "310000") {
		t.Fatalf("Render('round/1') missing expected details")
	}
	jsonOut := GetAuctionJSON(roundID)
	if !strings.Contains(jsonOut, `"clearingPriceUgnot":310000`) || !strings.Contains(jsonOut, `"forfeitedUgnot":150000`) {
		t.Fatalf("unexpected GetAuctionJSON output: %s", jsonOut)
	}
}

func TestSingleBidderReserveFallbackAndDeterministicTieBreak(cur realm, t *testing.T) {
	// 1. Single bidder fallback clears at reserveUgnot
	h := runtime.ChainHeight()
	testing.SetRealm(testing.NewUserRealm(sellerAddr))
	prepSend(sellerAddr, 0)
	singleID := CreateAuction(
		cross(cur),
		"Single Bidder Reserve Lot",
		"Tests single-bidder Vickrey fallback to reserve floor",
		"FORWARD",
		250000,
		250000,
		h,
		h+5,
		h+10,
	)

	aliceHash := ComputeCommitment(aliceAddr.String(), singleID, 400000, "single-salt-1111")
	testing.SetRealm(testing.NewUserRealm(aliceAddr))
	prepSend(aliceAddr, 400000)
	CommitBid(cross(cur), singleID, aliceHash)

	testing.SkipHeights(6)
	testing.SetRealm(testing.NewUserRealm(aliceAddr))
	prepSend(aliceAddr, 0)
	RevealBid(cross(cur), singleID, 400000, "single-salt-1111")

	testing.SkipHeights(5)
	testing.SetRealm(testing.NewUserRealm(sellerAddr))
	prepSend(sellerAddr, 0)
	w1, c1 := SettleAuction(cross(cur), singleID)
	if w1 != aliceAddr || c1 != 250000 {
		t.Fatalf("expected single-bidder fallback to reserve 250000 for Alice, got %s / %d", w1.String(), c1)
	}
	testing.SetRealm(testing.NewUserRealm(aliceAddr))
	prepSend(aliceAddr, 0)
	if ref := WithdrawRefund(cross(cur), singleID); ref != 150000 {
		t.Fatalf("expected Alice excess refund 150000, got %d", ref)
	}

	// 2. Reverse procurement auction with deterministic tie-breaking (earliest RevealSeq wins)
	h2 := runtime.ChainHeight()
	testing.SetRealm(testing.NewUserRealm(sellerAddr))
	prepSend(sellerAddr, 600000)
	revID := CreateAuction(
		cross(cur),
		"Gno Indexer Audit Procurement",
		"Reverse lowest-quote auction with tie-break",
		"REVERSE",
		600000,
		50000,
		h2,
		h2+5,
		h2+10,
	)

	bobTieHash := ComputeCommitment(bobAddr.String(), revID, 380000, "bob-tie-salt-88")
	carolTieHash := ComputeCommitment(carolAddr.String(), revID, 380000, "carol-tie-salt-99")

	testing.SetRealm(testing.NewUserRealm(bobAddr))
	prepSend(bobAddr, 50000)
	CommitBid(cross(cur), revID, bobTieHash)
	testing.SetRealm(testing.NewUserRealm(carolAddr))
	prepSend(carolAddr, 50000)
	CommitBid(cross(cur), revID, carolTieHash)

	testing.SkipHeights(6)
	// Carol reveals BEFORE Bob -> Carol must win tie-break at RevealSeq=1
	testing.SetRealm(testing.NewUserRealm(carolAddr))
	prepSend(carolAddr, 0)
	RevealBid(cross(cur), revID, 380000, "carol-tie-salt-99")
	testing.SetRealm(testing.NewUserRealm(bobAddr))
	prepSend(bobAddr, 0)
	RevealBid(cross(cur), revID, 380000, "bob-tie-salt-88")

	testing.SkipHeights(5)
	testing.SetRealm(testing.NewUserRealm(sellerAddr))
	prepSend(sellerAddr, 0)
	w2, c2 := SettleAuction(cross(cur), revID)
	if w2 != carolAddr || c2 != 380000 {
		t.Fatalf("expected Carol tie-break win at 380000, got %s / %d", w2.String(), c2)
	}

	// Both suppliers recover full 50,000 anti-griefing bond; Carol claims 380,000 procurement payment; buyer recovers 220,000 surplus
	testing.SetRealm(testing.NewUserRealm(carolAddr))
	prepSend(carolAddr, 0)
	if rC := WithdrawRefund(cross(cur), revID); rC != 50000 {
		t.Fatalf("expected Carol bond refund 50000, got %d", rC)
	}
	if pC := ClaimProceeds(cross(cur), revID); pC != 380000 {
		t.Fatalf("expected Carol procurement payout 380000, got %d", pC)
	}
	testing.SetRealm(testing.NewUserRealm(bobAddr))
	prepSend(bobAddr, 0)
	if rB := WithdrawRefund(cross(cur), revID); rB != 50000 {
		t.Fatalf("expected Bob bond refund 50000, got %d", rB)
	}
	testing.SetRealm(testing.NewUserRealm(sellerAddr))
	prepSend(sellerAddr, 0)
	if pS := ClaimProceeds(cross(cur), revID); pS != 220000 {
		t.Fatalf("expected Buyer surplus refund 220000, got %d", pS)
	}

	// CodeRealm MITM guard check
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/evil/mitm"))
	testing.SetOriginSend(chain.NewCoins(chain.NewCoin("ugnot", 100000)))
	assertPanics(t, "CodeRealm CommitBid", func() {
		CommitBid(cross(cur), revID, bobTieHash)
	})
	assertPanics(t, "CodeRealm WithdrawRefund", func() {
		WithdrawRefund(cross(cur), revID)
	})

	if !strings.Contains(Render("audit"), "AUCTION_SETTLED") {
		t.Fatalf("expected audit route to include AUCTION_SETTLED")
	}
	if !strings.Contains(Render("safety"), "Anti-Griefing") {
		t.Fatalf("expected safety route to document Anti-Griefing")
	}
}
