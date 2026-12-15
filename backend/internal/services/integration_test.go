package services

import (
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/finance-sh/finance-sh/internal/database"
	"github.com/finance-sh/finance-sh/internal/dto"
	"github.com/finance-sh/finance-sh/internal/entities"
	"github.com/finance-sh/finance-sh/internal/repositories"
	"github.com/finance-sh/finance-sh/pkg/cache"
	"github.com/finance-sh/finance-sh/pkg/crypto"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// These tests run the money rules against a real Postgres, given by
// TEST_DATABASE_URL (CI sets it). Without it they are skipped.

var testDB = sync.OnceValues(func() (*gorm.DB, error) {
	// The published development key; the test data has nothing to protect.
	if err := crypto.Init(""); err != nil {
		return nil, err
	}
	db, err := gorm.Open(postgres.Open(os.Getenv("TEST_DATABASE_URL")), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		return nil, err
	}
	return db, database.RunMigrations(db)
})

// testOrg is an organization of its own per test, so tests do not see each
// other's rows.
type testOrg struct {
	t        *testing.T
	id       uuid.UUID
	txs      *TransactionService
	cards    *CreditCardService
	goals    *GoalService
	accounts *AccountService
}

func newTestOrg(t *testing.T) *testOrg {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL não definida")
	}
	// The tests write to the database: never let them reach a real one.
	require.True(t, strings.HasSuffix(strings.SplitN(url, "?", 2)[0], "_test"), "o nome do banco precisa terminar em _test")
	db, err := testDB()
	require.NoError(t, err)

	user := entities.User{Name: "Teste", Email: uuid.NewString() + "@example.com", PasswordHash: "x"}
	require.NoError(t, db.Create(&user).Error)
	org := entities.Organization{Name: "Teste", Slug: uuid.NewString(), OwnerID: user.ID}
	require.NoError(t, db.Create(&org).Error)

	txs := repositories.NewTransactionRepository(db)
	accounts := repositories.NewAccountRepository(db)
	cards := repositories.NewCreditCardRepository(db)
	c := cache.New()
	return &testOrg{
		t:  t,
		id: org.ID,
		txs: NewTransactionService(txs, accounts, repositories.NewCategoryRepository(db), cards,
			repositories.NewContactRepository(db), repositories.NewTagRepository(db),
			repositories.NewAttachmentRepository(db), c),
		cards:    NewCreditCardService(cards, txs, accounts, c),
		goals:    NewGoalService(repositories.NewGoalRepository(db)),
		accounts: NewAccountService(accounts, txs, c),
	}
}

func (o *testOrg) account(initial int64) string {
	o.t.Helper()
	a, err := o.accounts.Create(o.id, dto.AccountRequest{Name: "Conta", Type: "bank", InitialBalance: initial})
	require.NoError(o.t, err)
	return a.ID
}

func (o *testOrg) balance(account string) int64 {
	o.t.Helper()
	a, err := o.accounts.Get(o.id, uuid.MustParse(account))
	require.NoError(o.t, err)
	return a.Balance
}

func (o *testOrg) create(req dto.TransactionRequest) *dto.TransactionDTO {
	o.t.Helper()
	if req.Description == "" {
		req.Description = "Teste"
	}
	if req.Date.IsZero() {
		req.Date = day(2026, 1, 10)
	}
	tx, err := o.txs.Create(o.id, req)
	require.NoError(o.t, err)
	return tx
}

// all returns the org's transactions, oldest first.
func (o *testOrg) all() []dto.TransactionDTO {
	o.t.Helper()
	list, _, err := o.txs.List(o.id, dto.TransactionFilter{PerPage: 100})
	require.NoError(o.t, err)
	for i, j := 0, len(list)-1; i < j; i, j = i+1, j-1 {
		list[i], list[j] = list[j], list[i]
	}
	return list
}

func day(y int, m time.Month, d int) time.Time { return time.Date(y, m, d, 0, 0, 0, 0, time.UTC) }

func TestBalanceCountsOnlyPaid(t *testing.T) {
	o := newTestOrg(t)
	a, b := o.account(-10000), o.account(0)

	o.create(dto.TransactionRequest{AccountID: a, Type: "income", Amount: 50000, Paid: true})
	expense := o.create(dto.TransactionRequest{AccountID: a, Type: "expense", Amount: 1234, Paid: true})
	o.create(dto.TransactionRequest{AccountID: a, Type: "expense", Amount: 99999})
	o.create(dto.TransactionRequest{AccountID: a, TransferAccountID: b, Type: "transfer", Amount: 20000, Paid: true})

	assert.EqualValues(t, -10000+50000-1234-20000, o.balance(a))
	assert.EqualValues(t, 20000, o.balance(b))

	_, err := o.txs.Unsettle(o.id, uuid.MustParse(expense.ID))
	require.NoError(t, err)
	assert.EqualValues(t, -10000+50000-20000, o.balance(a))
}

func TestTransferNeedsAnotherAccount(t *testing.T) {
	o := newTestOrg(t)
	a := o.account(0)
	for _, to := range []string{"", a} {
		_, err := o.txs.Create(o.id, dto.TransactionRequest{
			AccountID: a, TransferAccountID: to, Type: "transfer", Amount: 100, Description: "x", Date: day(2026, 1, 1),
		})
		assert.ErrorIs(t, err, ErrInvalidTransfer)
	}
}

func TestAccountOfAnotherOrgIsRefused(t *testing.T) {
	foreign := newTestOrg(t).account(0)
	o := newTestOrg(t)
	_, err := o.txs.Create(o.id, dto.TransactionRequest{
		AccountID: foreign, Type: "expense", Amount: 100, Description: "x", Date: day(2026, 1, 1),
	})
	assert.ErrorIs(t, err, ErrAccountNotInOrg)
}

func TestInstallmentsSplitAndPayFirst(t *testing.T) {
	o := newTestOrg(t)
	a := o.account(0)
	o.create(dto.TransactionRequest{
		AccountID: a, Type: "expense", Amount: 10000, Installments: 3, Paid: true, Date: day(2026, 1, 31),
	})

	list := o.all()
	require.Len(t, list, 3)
	dates := []time.Time{day(2026, 1, 31), day(2026, 2, 28), day(2026, 3, 31)}
	for i, want := range []int64{3334, 3333, 3333} {
		assert.Equal(t, want, list[i].Amount)
		assert.True(t, dates[i].Equal(list[i].Date), "parcela %d em %s", i+1, list[i].Date)
		assert.Equal(t, i == 0, list[i].Paid, "parcela %d", i+1)
		assert.Equal(t, i == 0, list[i].PaidAt != nil, "data de pagamento da parcela %d", i+1)
	}
	assert.EqualValues(t, -3334, o.balance(a))
}

func TestInstallmentsUnpaid(t *testing.T) {
	o := newTestOrg(t)
	a := o.account(0)
	o.create(dto.TransactionRequest{AccountID: a, Type: "expense", Amount: 10000, Installments: 2})
	for _, tx := range o.all() {
		assert.False(t, tx.Paid)
	}
	assert.Zero(t, o.balance(a))
}

func TestInstallmentsTooSmall(t *testing.T) {
	o := newTestOrg(t)
	_, err := o.txs.Create(o.id, dto.TransactionRequest{
		AccountID: o.account(0), Type: "expense", Amount: 2, Installments: 3, Description: "x", Date: day(2026, 1, 1),
	})
	assert.ErrorIs(t, err, ErrInstallmentTooSmall)
	assert.Empty(t, o.all())
}

func TestCardInvoicePaysItsInstallment(t *testing.T) {
	o := newTestOrg(t)
	a := o.account(100000)
	card, err := o.cards.Create(o.id, dto.CreditCardRequest{Name: "Cartão", Limit: 500000, ClosingDay: 5, DueDay: 15})
	require.NoError(t, err)
	cardID := uuid.MustParse(card.ID)

	// Bought after the closing day: the first installment is in February's invoice.
	o.create(dto.TransactionRequest{
		AccountID: a, CreditCardID: card.ID, Type: "expense", Amount: 10000, Installments: 2, Paid: true, Date: day(2026, 1, 10),
	})
	for _, tx := range o.all() {
		assert.False(t, tx.Paid, "no cartão, quem paga a parcela é a fatura")
	}
	assert.EqualValues(t, 100000, o.balance(a))

	inv, err := o.cards.PayInvoice(o.id, cardID, "2026-02", dto.InvoicePayRequest{AccountID: a})
	require.NoError(t, err)
	assert.Equal(t, "paid", inv.Status)
	assert.EqualValues(t, 95000, o.balance(a))

	_, err = o.cards.UnpayInvoice(o.id, cardID, "2026-02")
	require.NoError(t, err)
	assert.EqualValues(t, 100000, o.balance(a))
}

func TestGoalContributions(t *testing.T) {
	o := newTestOrg(t)
	g, err := o.goals.Create(o.id, dto.GoalRequest{Name: "Reserva", TargetAmount: 100000, CurrentAmount: 5000})
	require.NoError(t, err)
	id := uuid.MustParse(g.ID)

	// Simultaneous contributions must all be kept.
	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := o.goals.Contribute(o.id, id, 100)
			assert.NoError(t, err)
		}()
	}
	wg.Wait()
	g, err = o.goals.Get(o.id, id)
	require.NoError(t, err)
	assert.EqualValues(t, 7000, g.CurrentAmount)

	_, err = o.goals.Contribute(o.id, id, -7001)
	assert.ErrorIs(t, err, ErrGoalWithdrawal)
	g, err = o.goals.Contribute(o.id, id, -7000)
	require.NoError(t, err)
	assert.Zero(t, g.CurrentAmount)

	_, err = o.goals.Contribute(newTestOrg(t).id, id, 100)
	assert.ErrorIs(t, err, repositories.ErrNotFound, "meta de outra organização")
}
