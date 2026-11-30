const assert = require('assert');
const {
  calculateMonthlyPayment,
  computeScheduleFromData,
} = require('../services/amortizationService');

const makeLoan = (overrides = {}) => ({
  _id: 'test-loan',
  name: 'Test Loan',
  principal: 2500000,
  annualInterestRate: 8.35,
  termMonths: 180,
  startDate: new Date('2025-07-01'),
  ...overrides,
});

function assertPrincipalConserved(res, expectedPrincipal, label) {
  let sumPrin = 0;
  let sumExtra = 0;
  for (const row of res.schedule) {
    assert.ok(row.closingBalance >= 0, `${label}: negative closing balance at period ${row.period}`);
    const delta = Number((row.openingBalance - row.closingBalance).toFixed(2));
    const paid = Number((row.principalComponent + row.extraPayment).toFixed(2));
    assert.ok(
      Math.abs(delta - paid) <= 0.05,
      `${label}: period ${row.period} balance delta ${delta} != principal+extra ${paid}`
    );
    sumPrin += row.principalComponent;
    sumExtra += row.extraPayment;
  }
  const totalReduced = Number((sumPrin + sumExtra).toFixed(2));
  assert.ok(
    Math.abs(totalReduced - expectedPrincipal) <= 0.1,
    `${label}: total principal reduced ${totalReduced} != ${expectedPrincipal}`
  );
  assert.strictEqual(res.summary.remainingBalance, 0, `${label}: must close at 0`);
}

// 1. First-day-of-period prepayment reduces principal BEFORE interest calculation
{
  const loan = makeLoan({ principal: 1000000, annualInterestRate: 12, termMonths: 120, startDate: new Date('2025-01-01') });
  // Period 2 is 2025-02-01 to 2025-03-01. Prepayment on exact first day 2025-02-01.
  const res = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-02-01'), amount: 200000, impactMode: 'REDUCE_TENURE' },
  ]);
  const p2 = res.schedule[1];
  const expectedBalanceBeforeInterest = p2.openingBalance - 200000;
  const expectedInterest = Number((expectedBalanceBeforeInterest * 0.01).toFixed(2));
  assert.strictEqual(
    p2.interest,
    expectedInterest,
    `Day-0 prepayment must reduce principal before interest (${p2.interest} vs ${expectedInterest})`
  );
  assertPrincipalConserved(res, 1000000, 'Day-0 prepayment');
  console.log('PASS 1: Day-0 prepayment deducted before period interest');
}

// 2. Mid-period prepayment uses prorated balance before and after transaction
{
  const loan = makeLoan({ principal: 1000000, annualInterestRate: 12, termMonths: 120, startDate: new Date('2025-01-01') });
  const day0Res = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-03-01'), amount: 200000, impactMode: 'REDUCE_TENURE' },
  ]);
  const midRes = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-03-16'), amount: 200000, impactMode: 'REDUCE_TENURE' },
  ]);
  const noPrepayRes = computeScheduleFromData(loan, []);

  const day0Int = day0Res.schedule[2].interest;
  const midInt = midRes.schedule[2].interest;
  const fullInt = noPrepayRes.schedule[2].interest;

  assert.ok(
    day0Int < midInt && midInt < fullInt,
    `Mid-period interest (${midInt}) must be strictly between day-0 (${day0Int}) and no-prepay (${fullInt})`
  );
  assertPrincipalConserved(midRes, 1000000, 'Mid-period prepayment');
  console.log(`PASS 2: Mid-period interest prorated cleanly (${day0Int} < ${midInt} < ${fullInt})`);
}

// 3. Multiple prepayments in the same period
{
  const loan = makeLoan({ principal: 1200000, annualInterestRate: 10, termMonths: 120, startDate: new Date('2025-01-01') });
  const res = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-03-01'), amount: 50000, impactMode: 'REDUCE_TENURE' },
    { type: 'EXTRA_PAYMENT', date: new Date('2025-03-10'), amount: 75000, impactMode: 'REDUCE_TENURE' },
    { type: 'EXTRA_PAYMENT', date: new Date('2025-03-20'), amount: 25000, impactMode: 'REDUCE_TENURE' },
  ]);
  assert.strictEqual(res.schedule[2].extraPayment, 150000, 'All 3 prepayments in period 3 must sum to 150000');
  assertPrincipalConserved(res, 1200000, 'Multiple same-period prepayments');
  console.log('PASS 3: Multiple prepayments in same period applied chronologically');
}

// 4. DAILY_365 vs MONTHLY_REST interest calculation method
{
  const loanMonthly = makeLoan({ principal: 1000000, annualInterestRate: 10, termMonths: 60, interestCalculationMethod: 'MONTHLY_REST' });
  const loanDaily = makeLoan({ principal: 1000000, annualInterestRate: 10, termMonths: 60, interestCalculationMethod: 'DAILY_365' });
  const resMonthly = computeScheduleFromData(loanMonthly, []);
  const resDaily = computeScheduleFromData(loanDaily, []);
  // July has 31 days: 31/365 vs 1/12 (30.4167/365) -> daily interest in July is higher
  assert.ok(resDaily.schedule[0].interest > resMonthly.schedule[0].interest);
  assertPrincipalConserved(resDaily, 1000000, 'DAILY_365');
  console.log('PASS 4: DAILY_365 and MONTHLY_REST both supported');
}

// 5. Contractual EMI preserved separately from theoretical EMI
{
  const loan = makeLoan({
    principal: 2500000,
    annualInterestRate: 8.35,
    termMonths: 180,
    contractualEmi: 24500, // user/lender rounded EMI
  });
  const res = computeScheduleFromData(loan, []);
  const theoretical = calculateMonthlyPayment(2500000, 8.35, 180).toNumber();
  assert.strictEqual(res.summary.initialEmi, 24500, 'Schedule must use contractual EMI');
  assert.strictEqual(res.summary.contractualEmi, 24500);
  assert.strictEqual(res.summary.emiSource, 'CONTRACTUAL');
  assert.ok(Math.abs(res.summary.theoreticalEmi - theoretical) < 0.01);
  assert.strictEqual(res.schedule[0].emiFixed, 24500);
  assertPrincipalConserved(res, 2500000, 'Contractual EMI');
  console.log('PASS 5: Contractual EMI preserved without auto-replacement');
}

// 6. Repeated REDUCE_EMI recasting never extends maturity date
{
  const loan = makeLoan({ principal: 3000000, annualInterestRate: 9.0, termMonths: 240, startDate: new Date('2025-01-01') });
  const res = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-06-01'), amount: 200000, impactMode: 'REDUCE_EMI' },
    { type: 'EXTRA_PAYMENT', date: new Date('2026-06-01'), amount: 200000, impactMode: 'REDUCE_EMI' },
    { type: 'EXTRA_PAYMENT', date: new Date('2027-06-01'), amount: 200000, impactMode: 'REDUCE_EMI' },
    { type: 'EXTRA_PAYMENT', date: new Date('2028-06-01'), amount: 200000, impactMode: 'REDUCE_EMI' },
  ]);
  assert.strictEqual(res.schedule.length, 240, 'Repeated REDUCE_EMI must stay at exact 240 months');
  assert.strictEqual(res.summary.emiRecastCount, 4);
  assert.ok(res.summary.emiHistory[3].newEmi < res.summary.emiHistory[0].newEmi);
  assertPrincipalConserved(res, 3000000, 'Repeated REDUCE_EMI');
  console.log('PASS 6: Repeated REDUCE_EMI (4 recasts) kept exact 240-month maturity');
}

// 7. Final EMI is partial when remaining balance < regular EMI
{
  const loan = makeLoan({ principal: 100000, annualInterestRate: 10, termMonths: 12, contractualEmi: 9000, startDate: new Date('2025-01-01') });
  const res = computeScheduleFromData(loan, []);
  const lastRow = res.schedule[res.schedule.length - 1];
  assert.ok(lastRow.totalPayment < 9000, `Final instalment (${lastRow.totalPayment}) must be partial (< 9000)`);
  assert.strictEqual(lastRow.closingBalance, 0);
  assertPrincipalConserved(res, 100000, 'Partial Final EMI');
  console.log(`PASS 7: Final EMI partial (${lastRow.totalPayment} < 9000) & closes at 0`);
}

// 8. Planned vs completed vs cancelled events (using deterministic asOfDate)
{
  const loan = makeLoan({ principal: 1000000, annualInterestRate: 9, termMonths: 120, startDate: new Date('2025-01-01') });
  const asOfDate = new Date('2025-04-15');
  const res = computeScheduleFromData(
    loan,
    [
      { type: 'EXTRA_PAYMENT', date: new Date('2025-02-01'), amount: 100000, impactMode: 'REDUCE_TENURE' }, // Completed
      { type: 'EXTRA_PAYMENT', date: new Date('2025-10-01'), amount: 150000, impactMode: 'REDUCE_TENURE' }, // Planned
      { type: 'EXTRA_PAYMENT', date: new Date('2025-03-01'), amount: 50000, status: 'CANCELLED', impactMode: 'REDUCE_TENURE' }, // Cancelled
    ],
    { asOfDate }
  );
  assert.strictEqual(res.summary.completedExtraPayments, 100000, 'Completed extra must be 100000');
  assert.strictEqual(res.summary.plannedExtraPayments, 150000, 'Planned extra must be 150000');
  assert.strictEqual(res.summary.totalExtraPayments, 250000, 'Cancelled event must not be applied');
  // Actual balance as of 2025-04-15 should reflect the 100k completed payment, NOT the 150k future payment
  assert.ok(res.summary.actualOutstandingBalance < 900000 && res.summary.actualOutstandingBalance > 850000);
  assertPrincipalConserved(res, 1000000, 'Planned vs Completed');
  console.log('PASS 8: Planned, Completed, and Cancelled events handled accurately');
}

// 9. Rate change + same-period prepayment + editing/removing recalculation
{
  const loan = makeLoan({ principal: 2500000, annualInterestRate: 8.35, termMonths: 180, startDate: new Date('2025-07-01') });
  const base = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-12-01'), amount: 199954, impactMode: 'REDUCE_TENURE' },
    { type: 'RATE_CHANGE', date: new Date('2026-01-01'), newAnnualInterestRate: 8.1 },
  ]);
  const edited = computeScheduleFromData(loan, [
    { type: 'EXTRA_PAYMENT', date: new Date('2025-12-01'), amount: 250000, impactMode: 'REDUCE_TENURE' },
    { type: 'RATE_CHANGE', date: new Date('2026-01-01'), newAnnualInterestRate: 8.1 },
  ]);
  assert.ok(edited.summary.totalInterest < base.summary.totalInterest);
  assert.strictEqual(edited.schedule[5].rateAnnualPct, 8.35);
  assert.strictEqual(edited.schedule[6].rateAnnualPct, 8.1);
  assertPrincipalConserved(edited, 2500000, 'Rate change + edit');
  console.log('PASS 9: Rate change and event edit recalculate entire schedule');
}

console.log('\nALL 9 AMORTIZATION TEST SUITES PASSED!');
