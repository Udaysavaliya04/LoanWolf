const assert = require('assert');
const { computeScheduleFromData } = require('./services/amortizationService');

const makeLoan = (overrides = {}) => ({
  _id: 'test-loan',
  name: 'Test Loan',
  principal: 2500000,
  annualInterestRate: 8.5,
  termMonths: 240,
  startDate: new Date('2025-01-01'),
  ...overrides,
});

// 1. 0% Interest exactness
{
  const loan = makeLoan({ principal: 120000, annualInterestRate: 0, termMonths: 12 });
  const res = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-02-15'), amount: 20000, impactMode: 'REDUCE_EMI' },
  ]);
  assert.strictEqual(res.schedule.length, 12, 'Tenure must remain 12');
  assert.strictEqual(Math.round(res.schedule[2].emiFixed), 8000, 'Month 3 EMI must drop to 8000');
  assert.strictEqual(res.summary.remainingBalance, 0, 'Final balance must be 0');
  console.log('PASS 1: 0% interest exact recast');
}

// 2. Pure Reduce EMI vs Pure Reduce Tenure
{
  const loan = makeLoan();
  const emiRes = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-12-15'), amount: 300000, impactMode: 'REDUCE_EMI' },
  ]);
  const tenRes = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-12-15'), amount: 300000, impactMode: 'REDUCE_TENURE' },
  ]);
  assert.strictEqual(emiRes.schedule.length, 240, 'REDUCE_EMI must keep 240 months');
  assert.ok(emiRes.summary.finalRegularEmi < emiRes.summary.initialEmi, 'EMI must decrease');
  assert.ok(tenRes.schedule.length < 240, 'REDUCE_TENURE must shorten loan');
  assert.ok(
    tenRes.comparison.interestSaved > emiRes.comparison.interestSaved &&
      emiRes.comparison.interestSaved > 0,
    'Tenure cut saves more interest than EMI cut, both positive'
  );
  assert.strictEqual(emiRes.summary.remainingBalance, 0);
  console.log(
    `PASS 2: Reduce EMI (₹${Math.round(emiRes.summary.initialEmi)} -> ₹${Math.round(
      emiRes.summary.finalRegularEmi
    )}/mo, saved ₹${Math.round(emiRes.comparison.interestSaved)}) vs Reduce Tenure (${
      tenRes.schedule.length
    } mos, saved ₹${Math.round(tenRes.comparison.interestSaved)})`
  );
}

// 3. Mixed sequence: REDUCE_TENURE first, then REDUCE_EMI (must NOT re-extend tenure)
{
  const loan = makeLoan();
  const onlyTenure = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-12-15'), amount: 300000, impactMode: 'REDUCE_TENURE' },
  ]);
  const mixed = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-12-15'), amount: 300000, impactMode: 'REDUCE_TENURE' },
    { type: 'EXTRA_PAYMENT', date: new Date('2026-12-15'), amount: 200000, impactMode: 'REDUCE_EMI' },
  ]);
  assert.strictEqual(
    mixed.schedule.length,
    onlyTenure.schedule.length,
    'Mixed sequence must keep the shortened tenure from Month 12, not revert to 240'
  );
  assert.ok(mixed.summary.finalRegularEmi < mixed.summary.initialEmi);
  assert.strictEqual(mixed.summary.remainingBalance, 0);
  console.log(`PASS 3: Mixed sequence preserved shortened tenure (${mixed.schedule.length} mos) & cut EMI`);
}

// 4. Same-month RATE_CHANGE + REDUCE_EMI collision
{
  const loan = makeLoan();
  const res = computeScheduleFromData(loan, [
    { type: 'RATE_CHANGE', date: new Date('2026-12-05'), newAnnualInterestRate: 9.5 },
    { type: 'EXTRA_PAYMENT', date: new Date('2026-12-15'), amount: 200000, impactMode: 'REDUCE_EMI' },
  ]);
  assert.strictEqual(res.summary.remainingBalance, 0);
  assert.ok(res.schedule.every((r) => Number.isFinite(r.emiFixed) && Number.isFinite(r.closingBalance)));
  console.log(`PASS 4: Rate change + Reduce EMI collision resolved cleanly (${res.schedule.length} mos)`);
}

// 5. Negative amortization guard
{
  const loan = makeLoan({ annualInterestRate: 8.5, termMonths: 240 });
  const res = computeScheduleFromData(loan, [
    { type: 'RATE_CHANGE', date: new Date('2025-06-05'), newAnnualInterestRate: 16.0 },
    { type: 'EXTRA_PAYMENT', date: new Date('2025-12-15'), amount: 100000, impactMode: 'REDUCE_EMI' },
  ]);
  assert.strictEqual(res.summary.emiHistory[0].negativeAmortizationReset, true);
  assert.strictEqual(res.summary.remainingBalance, 0);
  console.log('PASS 5: Negative amortization guard prevented NaN and reset cleanly');
}

// 6. Full payoff via REDUCE_EMI prepayment
{
  const loan = makeLoan({ principal: 500000, annualInterestRate: 9, termMonths: 60 });
  const res = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-03-15'), amount: 600000, impactMode: 'REDUCE_EMI' },
  ]);
  assert.strictEqual(res.schedule.length, 3);
  assert.strictEqual(res.summary.remainingBalance, 0);
  assert.strictEqual(res.summary.emiRecastCount, 0);
  console.log('PASS 6: Full payoff clamped cleanly with zero recast crash');
}
