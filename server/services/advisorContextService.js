const Loan = require('../models/Loan');
const LoanEvent = require('../models/LoanEvent');
const { buildSchedule } = require('./amortizationService');

function fmtINR(num) {
  if (num == null || !Number.isFinite(num)) return 'N/A';
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}

function fmtDate(d) {
  if (!d) return 'N/A';
  const date = new Date(d);
  return Number.isNaN(date.getTime()) ? 'N/A' : date.toLocaleDateString('en-IN');
}

function fmtImpactMode(mode) {
  return mode === 'REDUCE_EMI' ? 'Reduce EMI (Recast)' : 'Reduce Tenure';
}

async function getDashboardMetrics(userId) {
  const loans = await Loan.find({ ownerId: userId });
  if (loans.length === 0) {
    return {
      totalDebt: 0,
      totalMonthlyEmi: 0,
      blendedInterestRate: 0,
      debtFreeDate: null,
      loanCount: 0,
    };
  }

  let totalDebt = 0;
  let totalMonthlyEmi = 0;
  let weightedRateSum = 0;
  let maxPayoffDate = null;

  for (const loan of loans) {
    const data = await buildSchedule(loan._id);
    const currentEntry = data.schedule.find((row) => row.tranType === 'Proj');
    const lastRow = data.schedule.length > 0 ? data.schedule[data.schedule.length - 1] : null;

    const currentBalance = currentEntry
      ? currentEntry.openingBalance
      : lastRow
        ? lastRow.closingBalance
        : 0;
    const currentRate = currentEntry
      ? currentEntry.rateAnnualPct
      : lastRow
        ? lastRow.rateAnnualPct
        : loan.annualInterestRate;
    const activeEmi =
      currentBalance > 0.01
        ? Number(currentEntry?.emiFixed ?? data.summary.currentEmi ?? 0)
        : 0;

    totalDebt += currentBalance;
    totalMonthlyEmi += activeEmi;
    weightedRateSum += currentBalance * currentRate;

    if (data.summary.payoffDate) {
      const d = new Date(data.summary.payoffDate);
      if (!maxPayoffDate || d > maxPayoffDate) maxPayoffDate = d;
    }
  }

  const blendedInterestRate = totalDebt > 0 ? weightedRateSum / totalDebt : 0;
  return {
    totalDebt,
    totalMonthlyEmi,
    blendedInterestRate,
    debtFreeDate: maxPayoffDate,
    loanCount: loans.length,
  };
}

function scheduleToTable(schedule, maxRows = 120) {
  const rows = schedule.slice(0, maxRows);
  const header =
    'Period | Type | From | To | Opening Bal | EMI | Interest | Principal | Extra | Closing Bal | Recast';
  const lines = rows.map((r) =>
    [
      r.period,
      r.tranType,
      fmtDate(r.fromDate),
      fmtDate(r.toDate),
      Math.round(r.openingBalance),
      Math.round(r.emiFixed ?? r.emi ?? 0),
      Math.round(r.interest),
      Math.round(r.principalComponent),
      Math.round(r.extraPayment || 0),
      Math.round(r.closingBalance),
      r.recastTriggered ? `Next EMI ${Math.round(r.emiAfterRecast)}` : '-',
    ].join(' | ')
  );
  return [header, ...lines].join('\n');
}

async function buildFullAdvisorContext(userId, options = {}) {
  const {
    activeLoanId = null,
    clientContextData = null,
    maxLoansForContext = 4,
    maxRowsForActiveLoan = 160,
    maxRowsForOtherLoan = 60,
  } = options;

  const loans = await Loan.find({ ownerId: userId }).sort({ createdAt: -1 });
  const dashboard = await getDashboardMetrics(userId);

  let context = '';

  // —— PORTFOLIO OVERVIEW ——
  context += '## PORTFOLIO OVERVIEW\n';
  context += `- Total outstanding debt: ${fmtINR(dashboard.totalDebt)}\n`;
  context += `- Total active monthly EMI across loans: ${fmtINR(dashboard.totalMonthlyEmi)}\n`;
  context += `- Blended interest rate: ${dashboard.blendedInterestRate.toFixed(2)}%\n`;
  context += `- Projected debt-free date: ${fmtDate(dashboard.debtFreeDate)}\n`;
  context += `- Number of loans: ${dashboard.loanCount}\n\n`;

  if (loans.length === 0) {
    context += 'User has no loans in the system.\n';
    return { context, dashboard, loans: [] };
  }

  // —— PER-LOAN: full schedule inputs + events + comparison ——
  const loansForContext =
    maxLoansForContext > 0 ? loans.slice(0, maxLoansForContext) : loans;

  for (const loan of loansForContext) {
    const events = await LoanEvent.find({ loanId: loan._id }).sort({ date: 1 }).lean();
    const fullData = await buildSchedule(loan._id);
    const { schedule, summary, baselineSummary, comparison } = fullData;
    const isActive = activeLoanId && loan._id.toString() === activeLoanId.toString();

    context += `---\n## LOAN: ${loan.name}${isActive ? ' (CURRENTLY VIEWED BY USER)' : ''}\n\n`;

    // Loan inputs
    context += '### Loan inputs\n';
    context += `- Principal: ${fmtINR(loan.principal)}\n`;
    context += `- Annual interest rate: ${loan.annualInterestRate}%\n`;
    context += `- Term: ${loan.termMonths} months\n`;
    context += `- Start date: ${fmtDate(loan.startDate)}\n\n`;

    // Events
    context += '### Events (extra payments & rate changes)\n';
    if (events.length === 0) {
      context += 'None.\n\n';
    } else {
      events.forEach((e) => {
        if (e.type === 'EXTRA_PAYMENT') {
          context += `- ${fmtDate(e.date)}: Extra payment ${fmtINR(e.amount)} [${fmtImpactMode(e.impactMode)}]${e.note ? ` — ${e.note}` : ''}\n`;
        } else {
          context += `- ${fmtDate(e.date)}: Rate change to ${e.newAnnualInterestRate}%${e.note ? ` — ${e.note}` : ''}\n`;
        }
      });
      context += '\n';
    }

    // Summary
    context += '### Schedule summary (with events applied)\n';
    context += `- Initial EMI: ${fmtINR(summary.initialEmi)}\n`;
    context += `- Current active EMI: ${fmtINR(summary.currentEmi)}\n`;
    context += `- Final regular EMI: ${fmtINR(summary.finalRegularEmi)}\n`;
    if (summary.emiRecastCount > 0) {
      context += `- Total EMI recasts: ${summary.emiRecastCount} (Monthly EMI reduced by ${fmtINR(summary.totalEmiReduction)}/month overall)\n`;
    }
    context += `- Total interest (lifetime): ${fmtINR(summary.totalInterest)}\n`;
    context += `- Total principal paid: ${fmtINR(summary.totalPrincipalPaid)}\n`;
    context += `- Total extra payments: ${fmtINR(summary.totalExtraPayments)}\n`;
    context += `- Total amount paid: ${fmtINR(summary.totalPaid)}\n`;
    context += `- Remaining balance: ${fmtINR(summary.remainingBalance)}\n`;
    context += `- Payoff date: ${fmtDate(summary.payoffDate)}\n\n`;

    if (Array.isArray(summary.emiHistory) && summary.emiHistory.length > 0) {
      context += '### EMI Recast History (Reduce EMI Prepayments)\n';
      summary.emiHistory.forEach((rec) => {
        context += `- Period ${rec.period} (${fmtDate(rec.date)}): Prepayment ${fmtINR(rec.prepaymentAmount)} lowered EMI from ${fmtINR(rec.previousEmi)} to ${fmtINR(rec.newEmi)} (saves ${fmtINR(rec.emiSavedPerMonth)}/month across ${rec.remainingMonths} remaining months${rec.negativeAmortizationReset ? '; negative amortization guard reset applied' : ''})\n`;
      });
      context += '\n';
    }

    // Baseline comparison
    if (baselineSummary && comparison) {
      context += '### Comparison vs original schedule (no prepayments)\n';
      context += `- Original total interest: ${fmtINR(comparison.interestOriginal)}\n`;
      context += `- Current total interest: ${fmtINR(comparison.interestWithEvents)}\n`;
      context += `- Interest saved: ${fmtINR(comparison.interestSaved)}\n`;
      context += `- Total paid saved: ${fmtINR(comparison.totalPaidSaved)}\n`;
      context += `- EMIs saved (tenure cut): ${comparison.monthsSaved} months\n`;
      if (comparison.monthlyEmiSaved > 0) {
        context += `- Monthly EMI cash-flow relief: ${fmtINR(comparison.monthlyEmiSaved)}/month\n`;
      }
      context += '\n';
    }

    context += '### Full amortization schedule (period-by-period)\n';
    const rowBudget = isActive ? maxRowsForActiveLoan : maxRowsForOtherLoan;
    context += scheduleToTable(schedule, rowBudget) + '\n\n';
  }

  if (loans.length > loansForContext.length) {
    context += `---\n## NOTE\n`;
    context += `- ${loans.length - loansForContext.length} additional loan(s) were omitted from detailed context for performance.\n\n`;
  }

  if (clientContextData && clientContextData.currentLoan) {
    context += '---\n## ACTIVE VIEW (user is currently on this loan in the UI)\n';
    context += `- Loan name: ${clientContextData.currentLoan.name}\n`;
    if (clientContextData.scheduleSummary) {
      const s = clientContextData.scheduleSummary;
      context += `- Summary from UI: Total interest ${fmtINR(s.totalInterest)}, Current EMI ${fmtINR(s.currentEmi)}, Payoff ${fmtDate(s.payoffDate)}\n`;
      if (s.totalEmiReduction > 0) {
        context += `- Monthly EMI relief from recasts: ${fmtINR(s.totalEmiReduction)}/month\n`;
      }
    }
    if (clientContextData.scheduleComparison) {
      context += `- Interest saved vs baseline: ${fmtINR(clientContextData.scheduleComparison.interestSaved)}, EMIs saved: ${clientContextData.scheduleComparison.monthsSaved}\n`;
    }
    if (clientContextData.events && clientContextData.events.length > 0) {
      context += '- Recent events from UI:\n';
      clientContextData.events.forEach((e) => {
        context += `  - ${fmtDate(e.date)}: ${
          e.type === 'EXTRA_PAYMENT'
            ? `Extra payment ${fmtINR(e.amount)} [${fmtImpactMode(e.impactMode)}]`
            : `Rate change ${e.newAnnualInterestRate}%`
        }\n`;
      });
    }
    if (clientContextData.dashboard) {
      context += `- Dashboard: Total debt ${fmtINR(clientContextData.dashboard.totalDebt)}, Active EMI ${fmtINR(clientContextData.dashboard.totalMonthlyEmi)}, Debt-free date ${fmtDate(clientContextData.dashboard.debtFreeDate)}\n`;
    }
    context += '\n';
  }

  return { context, dashboard, loans };
}

module.exports = {
  buildFullAdvisorContext,
  getDashboardMetrics,
  scheduleToTable,
};
