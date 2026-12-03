package sealedauction

import (
	"strconv"
	"strings"
)

const (
	DenomUgnot     = "ugnot"
	MaxTitleLen    = 96
	MaxNoteLen     = 280
	MinSaltLen     = 8
	MaxSaltLen     = 128
	MaxInt64 int64 = 1<<63 - 1
)

type AuctionMode string

const (
	// ModeForward: highest sealed bid wins, clears at second-highest revealed bid (or reserve floor).
	ModeForward AuctionMode = "FORWARD"
	// ModeReverse: lowest sealed procurement quote wins, clears at second-lowest revealed quote (or reserve ceiling).
	ModeReverse AuctionMode = "REVERSE"
)

type AuctionStatus string

const (
	StatusUpcoming AuctionStatus = "UPCOMING"
	StatusCommit   AuctionStatus = "COMMIT_OPEN"
	StatusReveal   AuctionStatus = "REVEAL_OPEN"
	StatusReady    AuctionStatus = "READY_TO_SETTLE"
	StatusSettled  AuctionStatus = "SETTLED"
)

type BidCommit struct {
	RoundID         uint64
	Bidder          address
	CommitmentHex   string
	DepositUgnot    int64
	CommittedHeight int64
	Revealed        bool
	BidAmountUgnot  int64
	RevealHeight    int64
	RevealSeq       uint64
	Forfeited       bool
	RefundableUgnot int64
	RefundClaimed   bool
}

type AuctionRound struct {
	ID                         uint64
	Title                      string
	Note                       string
	Mode                       AuctionMode
	Seller                     address
	ReserveUgnot               int64
	MinDepositUgnot            int64
	CommitStartHeight          int64
	CommitEndHeight            int64
	RevealEndHeight            int64
	CreatedAtBlk               int64
	Settled                    bool
	SettledAtBlk               int64
	Winner                     address
	WinningBidUgnot            int64
	ClearingPriceUgnot         int64
	SellerEscrowUgnot          int64
	TotalDepositsUgnot         int64
	ForfeitedUgnot             int64
	RefundableUgnot            int64
	WinnerPaidFromDepositUgnot int64
	SellerClaimableUgnot       int64
	WinnerClaimableUgnot       int64
	TotalWithdrawnUgnot        int64
	CommitCount                int
	RevealedCount              int
	ForfeitedCount             int
	NextRevealSeq              uint64
	CommitKeys                 []string
}

type AuditEntry struct {
	Seq         uint64
	Height      int64
	Action      string
	RoundID     uint64
	Actor       address
	AmountUgnot int64
	Note        string
	PrevDigest  string
	Digest      string
}

type BidCommitView struct {
	RoundID         uint64
	Bidder          address
	CommitmentHex   string
	DepositUgnot    int64
	CommittedHeight int64
	Revealed        bool
	BidAmountUgnot  int64
	RevealHeight    int64
	RevealSeq       uint64
	Forfeited       bool
	RefundableUgnot int64
	RefundClaimed   bool
}

type AuctionView struct {
	ID                         uint64
	Title                      string
	Note                       string
	Mode                       AuctionMode
	Status                     AuctionStatus
	Seller                     address
	ReserveUgnot               int64
	MinDepositUgnot            int64
	CommitStartHeight          int64
	CommitEndHeight            int64
	RevealEndHeight            int64
	CreatedAtBlk               int64
	Settled                    bool
	SettledAtBlk               int64
	Winner                     address
	WinningBidUgnot            int64
	ClearingPriceUgnot         int64
	SellerEscrowUgnot          int64
	TotalDepositsUgnot         int64
	ForfeitedUgnot             int64
	RefundableUgnot            int64
	WinnerPaidFromDepositUgnot int64
	SellerClaimableUgnot       int64
	WinnerClaimableUgnot       int64
	TotalWithdrawnUgnot        int64
	CommitCount                int
	RevealedCount              int
	ForfeitedCount             int
}

type RealmStats struct {
	ChainID                 string
	BlockHeight             int64
	RoundCount              int
	CommitCount             int
	AuditCount              int
	TotalBidderDepositUgnot int64
	TotalForfeitedUgnot     int64
	TotalRefundedUgnot      int64
	TotalClearedUgnot       int64
	TotalLockedUgnot        int64
	LatestAuditDigest       string
}

func (r *AuctionRound) statusAt(height int64) AuctionStatus {
	if r.Settled {
		return StatusSettled
	}
	if height < r.CommitStartHeight {
		return StatusUpcoming
	}
	if height <= r.CommitEndHeight {
		return StatusCommit
	}
	if height <= r.RevealEndHeight {
		return StatusReveal
	}
	return StatusReady
}

func (r *AuctionRound) toView(height int64) AuctionView {
	return AuctionView{
		ID:                         r.ID,
		Title:                      r.Title,
		Note:                       r.Note,
		Mode:                       r.Mode,
		Status:                     r.statusAt(height),
		Seller:                     r.Seller,
		ReserveUgnot:               r.ReserveUgnot,
		MinDepositUgnot:            r.MinDepositUgnot,
		CommitStartHeight:          r.CommitStartHeight,
		CommitEndHeight:            r.CommitEndHeight,
		RevealEndHeight:            r.RevealEndHeight,
		CreatedAtBlk:               r.CreatedAtBlk,
		Settled:                    r.Settled,
		SettledAtBlk:               r.SettledAtBlk,
		Winner:                     r.Winner,
		WinningBidUgnot:            r.WinningBidUgnot,
		ClearingPriceUgnot:         r.ClearingPriceUgnot,
		SellerEscrowUgnot:          r.SellerEscrowUgnot,
		TotalDepositsUgnot:         r.TotalDepositsUgnot,
		ForfeitedUgnot:             r.ForfeitedUgnot,
		RefundableUgnot:            r.RefundableUgnot,
		WinnerPaidFromDepositUgnot: r.WinnerPaidFromDepositUgnot,
		SellerClaimableUgnot:       r.SellerClaimableUgnot,
		WinnerClaimableUgnot:       r.WinnerClaimableUgnot,
		TotalWithdrawnUgnot:        r.TotalWithdrawnUgnot,
		CommitCount:                r.CommitCount,
		RevealedCount:              r.RevealedCount,
		ForfeitedCount:             r.ForfeitedCount,
	}
}

func (c *BidCommit) toView() BidCommitView {
	return BidCommitView{
		RoundID:         c.RoundID,
		Bidder:          c.Bidder,
		CommitmentHex:   c.CommitmentHex,
		DepositUgnot:    c.DepositUgnot,
		CommittedHeight: c.CommittedHeight,
		Revealed:        c.Revealed,
		BidAmountUgnot:  c.BidAmountUgnot,
		RevealHeight:    c.RevealHeight,
		RevealSeq:       c.RevealSeq,
		Forfeited:       c.Forfeited,
		RefundableUgnot: c.RefundableUgnot,
		RefundClaimed:   c.RefundClaimed,
	}
}

func padUint64Key(id uint64) string {
	raw := strconv.FormatUint(id, 10)
	if len(raw) >= 20 {
		return raw
	}
	zeros := "00000000000000000000"
	return zeros[:20-len(raw)] + raw
}

func commitKey(roundID uint64, bidder address) string {
	return padUint64Key(roundID) + ":" + bidder.String()
}

func isValidHex64(s string) bool {
	if len(s) != 64 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		isDigit := c >= '0' && c <= '9'
		isHex := c >= 'a' && c <= 'f'
		if !isDigit && !isHex {
			return false
		}
	}
	return true
}

func safeAddInt64(a, b int64) int64 {
	if a < 0 || b < 0 {
		panic("negative ugnot amount not permitted")
	}
	if a > MaxInt64-b {
		panic("int64 overflow in ugnot accounting")
	}
	return a + b
}

func safeSubInt64(a, b int64) int64 {
	if b < 0 || a < b {
		panic("int64 underflow in ugnot accounting")
	}
	return a - b
}

func jsonEscape(s string) string {
	var sb strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch c {
		case '"':
			sb.WriteString(`\"`)
		case '\\':
			sb.WriteString(`\\`)
		case '\n':
			sb.WriteString(`\n`)
		case '\r':
			sb.WriteString(`\r`)
		case '\t':
			sb.WriteString(`\t`)
		default:
			if c < 0x20 {
				sb.WriteString(" ")
			} else {
				sb.WriteByte(c)
			}
		}
	}
	return sb.String()
}

func require(cond bool, msg string) {
	if !cond {
		panic(msg)
	}
}
