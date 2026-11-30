const express = require('express');
const Loan = require('../models/Loan');
const LoanEvent = require('../models/LoanEvent');
const Scenario = require('../models/Scenario');
const {
  VALID_IMPACT_MODES,
  buildSchedule,
  comparePrepaymentModes,
} = require('../services/amortizationService');
const requireAuth = require('../middleware/requireAuth');

const router = express.Router();
const LOAN_TYPES = ['HOME', 'PERSONAL', 'AUTO', 'EDUCATION', 'BUSINESS', 'OTHER'];

function normalizeLoanType(value) {
  if (value == null || value === '') return 'HOME';
  const code = String(value).toUpperCase();
  return LOAN_TYPES.includes(code) ? code : 'OTHER';
}

function parseImpactModeStrict(value) {
  if (value == null || value === '') return { valid: true, value: 'REDUCE_TENURE' };
  const upper = String(value).toUpperCase();
  if (!VALID_IMPACT_MODES.includes(upper)) {
    return {
      valid: false,
      error: `Invalid impactMode "${value}". Expected one of: ${VALID_IMPACT_MODES.join(', ')}`,
    };
  }
  return { valid: true, value: upper };
}

router.use(requireAuth);

router.post('/', async (req, res) => {
  try {
    const {
      name,
      loanType,
      principal,
      annualInterestRate,
      termMonths,
      startDate,
      contractualEmi,
      interestCalculationMethod,
    } = req.body;
    const parsedContractualEmi =
      contractualEmi !== undefined && contractualEmi !== null && contractualEmi !== ''
        ? Number(contractualEmi)
        : null;
    const loan = await Loan.create({
      name,
      loanType: normalizeLoanType(loanType),
      principal,
      annualInterestRate,
      termMonths,
      startDate,
      contractualEmi:
        Number.isFinite(parsedContractualEmi) && parsedContractualEmi > 0
          ? parsedContractualEmi
          : null,
      interestCalculationMethod:
        interestCalculationMethod === 'DAILY_365' ? 'DAILY_365' : 'MONTHLY_REST',
      ownerId: req.user.id,
    });
    res.status(201).json(loan);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: 'Failed to create loan', error: err.message });
  }
});

router.get('/', async (req, res) => {
  try {
    const loans = await Loan.find({ ownerId: req.user.id }).sort({ createdAt: -1 });
    res.json(loans);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Failed to list loans', error: err.message });
  }
});

router.get('/dashboard', async (req, res) => {
  try {
    const loans = await Loan.find({ ownerId: req.user.id });
    let totalDebt = 0;
    let totalMonthlyEmi = 0;
    let weightedRateSum = 0;
    let maxPayoffDate = null;
    const now = new Date();

    const results = await Promise.all(
      loans.map(async (loan) => {
        const data = await buildSchedule(loan._id);
        const rows = data.schedule || [];

        let currentBalance =
          typeof data.summary.actualOutstandingBalance === 'number'
            ? data.summary.actualOutstandingBalance
            : Number(loan.principal || 0);
        let currentRate = Number(loan.annualInterestRate || 0);
        let activeEmi = Number(data.summary.currentEmi || 0);

        if (rows.length > 0) {
          const activeRow = rows.find((row) => {
            const from = new Date(row.fromDate);
            const to = new Date(row.toDate);
            return from <= now && to > now;
          });

          if (activeRow) {
            currentRate = Number(activeRow.rateAnnualPct || currentRate);
            activeEmi = Number(activeRow.emiFixed || activeEmi);
          } else {
            const pastRows = rows.filter((row) => new Date(row.toDate) <= now);
            if (pastRows.length > 0) {
              const lastPast = pastRows[pastRows.length - 1];
              currentRate = Number(lastPast.rateAnnualPct || currentRate);
              activeEmi = currentBalance > 0.01 ? Number(lastPast.emiFixed || 0) : 0;
            } else {
              const firstRow = rows[0];
              currentRate = Number(firstRow.rateAnnualPct || currentRate);
              activeEmi = Number(firstRow.emiFixed || activeEmi);
            }
          }
        }

        return { summary: data.summary, currentBalance, currentRate, activeEmi };
      })
    );

    results.forEach(({ summary, currentBalance, currentRate, activeEmi }) => {
      totalDebt += currentBalance;
      totalMonthlyEmi += activeEmi;
      weightedRateSum += currentBalance * currentRate;

      if (summary.payoffDate) {
        const date = new Date(summary.payoffDate);
        if (!maxPayoffDate || date > maxPayoffDate) {
          maxPayoffDate = date;
        }
      }
    });

    const blendedRate = totalDebt > 0 ? weightedRateSum / totalDebt : 0;

    res.json({
      totalDebt,
      totalMonthlyEmi,
      blendedInterestRate: blendedRate,
      debtFreeDate: maxPayoffDate,
      loanCount: loans.length,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Failed to build dashboard', error: err.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });
    const events = await LoanEvent.find({ loanId: loan._id }).sort({ date: 1 });
    res.json({ loan, events });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Failed to get loan', error: err.message });
  }
});

router.post('/:id/events', async (req, res) => {
  try {
    const { type, date, amount, impactMode, newAnnualInterestRate, status, note } = req.body;
    const loanId = req.params.id;
    const loan = await Loan.findOne({ _id: loanId, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    let resolvedImpactMode = 'REDUCE_TENURE';
    if (type === 'EXTRA_PAYMENT') {
      const parsed = parseImpactModeStrict(impactMode);
      if (!parsed.valid) return res.status(400).json({ message: parsed.error });
      resolvedImpactMode = parsed.value;
    }

    const validStatuses = ['COMPLETED', 'PLANNED', 'CANCELLED'];
    const resolvedStatus =
      status && validStatuses.includes(String(status).toUpperCase())
        ? String(status).toUpperCase()
        : null;

    const event = await LoanEvent.create({
      loanId,
      type,
      date,
      amount,
      impactMode: type === 'EXTRA_PAYMENT' ? resolvedImpactMode : undefined,
      newAnnualInterestRate,
      status: resolvedStatus,
      note,
    });
    res.status(201).json(event);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: 'Failed to add event', error: err.message });
  }
});

// Update a loan
router.put('/:id', async (req, res) => {
  try {
    const {
      name,
      loanType,
      principal,
      annualInterestRate,
      termMonths,
      startDate,
      contractualEmi,
      interestCalculationMethod,
    } = req.body;
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });

    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    if (name !== undefined) loan.name = name;
    if (loanType !== undefined) loan.loanType = normalizeLoanType(loanType);
    if (principal !== undefined) loan.principal = principal;
    if (annualInterestRate !== undefined) loan.annualInterestRate = annualInterestRate;
    if (termMonths !== undefined) loan.termMonths = termMonths;
    if (startDate !== undefined) loan.startDate = startDate;
    if (contractualEmi !== undefined) {
      if (contractualEmi === null || contractualEmi === '') {
        loan.contractualEmi = null;
      } else {
        const parsed = Number(contractualEmi);
        loan.contractualEmi = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
      }
    }
    if (interestCalculationMethod !== undefined) {
      loan.interestCalculationMethod =
        interestCalculationMethod === 'DAILY_365' ? 'DAILY_365' : 'MONTHLY_REST';
    }

    await loan.save();
    res.json(loan);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: 'Failed to update loan', error: err.message });
  }
});

// Delete a loan
router.delete('/:id', async (req, res) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    await LoanEvent.deleteMany({ loanId: loan._id });
    await Loan.deleteOne({ _id: loan._id });

    res.json({ message: 'Loan deleted successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Failed to delete loan', error: err.message });
  }
});

// Update an event
router.put('/:id/events/:eventId', async (req, res) => {
  try {
    const { type, date, amount, impactMode, newAnnualInterestRate, status, note } = req.body;
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    const event = await LoanEvent.findOne({ _id: req.params.eventId, loanId: loan._id });
    if (!event) return res.status(404).json({ message: 'Event not found' });

    const nextType = type || event.type;
    event.type = nextType;
    event.date = date || event.date;

    if (nextType === 'EXTRA_PAYMENT' && impactMode !== undefined) {
      const parsed = parseImpactModeStrict(impactMode);
      if (!parsed.valid) return res.status(400).json({ message: parsed.error });
      event.impactMode = parsed.value;
    } else if (nextType === 'RATE_CHANGE') {
      event.impactMode = undefined;
    }

    if (amount !== undefined) event.amount = amount;
    if (newAnnualInterestRate !== undefined) event.newAnnualInterestRate = newAnnualInterestRate;
    if (status !== undefined) {
      const validStatuses = ['COMPLETED', 'PLANNED', 'CANCELLED'];
      event.status =
        status && validStatuses.includes(String(status).toUpperCase())
          ? String(status).toUpperCase()
          : null;
    }
    event.note = note !== undefined ? note : event.note;

    await event.save();
    res.json(event);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: 'Failed to update event', error: err.message });
  }
});

// Delete an event
router.delete('/:id/events/:eventId', async (req, res) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    const result = await LoanEvent.deleteOne({ _id: req.params.eventId, loanId: loan._id });
    if (result.deletedCount === 0) return res.status(404).json({ message: 'Event not found' });

    res.json({ message: 'Event deleted successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Failed to delete event', error: err.message });
  }
});

router.get('/:id/schedule', async (req, res) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    const data = await buildSchedule(loan._id);
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: 'Failed to build schedule', error: err.message });
  }
});

// Live side-by-side comparison for Reduce Tenure vs Reduce EMI before saving
router.post('/:id/prepayment-compare', async (req, res) => {
  try {
    const { amount, date, ignoreEventId } = req.body || {};
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    const comparison = await comparePrepaymentModes(loan._id, {
      amount,
      date,
      ignoreEventId: ignoreEventId || null,
    });

    res.json(comparison);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: 'Failed to compare prepayment modes', error: err.message });
  }
});

router.post('/:id/simulate', async (req, res) => {
  try {
    const { scenarios = [] } = req.body || {};
    if (!Array.isArray(scenarios) || scenarios.length === 0) {
      return res.status(400).json({ message: 'No scenarios provided' });
    }

    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });
    const loanId = loan._id;

    const results = await Promise.all(
      scenarios.map(async (sc, index) => {
        const extraEvents = [];
        if (sc.extraLumpSumAmount && sc.extraLumpSumDate) {
          const parsed = parseImpactModeStrict(sc.impactMode || sc.extraLumpSumImpactMode);
          if (!parsed.valid) throw new Error(parsed.error);

          extraEvents.push({
            loanId,
            type: 'EXTRA_PAYMENT',
            date: sc.extraLumpSumDate,
            amount: sc.extraLumpSumAmount,
            impactMode: parsed.value,
          });
        }
        if (sc.newAnnualInterestRate && sc.newRateFromDate) {
          extraEvents.push({
            loanId,
            type: 'RATE_CHANGE',
            date: sc.newRateFromDate,
            newAnnualInterestRate: sc.newAnnualInterestRate,
          });
        }

        const data = await buildSchedule(loanId, { extraEvents });
        return {
          id: sc.id || String(index),
          name: sc.name || `Scenario ${String.fromCharCode(65 + index)}`,
          impactMode: sc.impactMode || sc.extraLumpSumImpactMode || 'REDUCE_TENURE',
          summary: data.summary,
          comparison: data.comparison,
        };
      })
    );

    res.json({ scenarios: results });
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: 'Failed to run scenarios', error: err.message });
  }
});

// --- WHAT-IF SCENARIOS PERSISTENCE ---

router.get('/:id/scenarios', async (req, res) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    const vanilla = await buildSchedule(loan._id, { ignoreDbEvents: true });
    const current = await buildSchedule(loan._id);

    const dbScenarios = await Scenario.find({ loanId: loan._id, ownerId: req.user.id })
      .sort({ createdAt: 1 })
      .lean();

    const results = await Promise.all(
      dbScenarios.map(async (sc) => {
        const extraEvents = [];
        const impactMode = sc.impactMode || 'REDUCE_TENURE';
        if (sc.lumpSumAmount && sc.lumpSumDate) {
          extraEvents.push({
            loanId: loan._id,
            type: 'EXTRA_PAYMENT',
            date: sc.lumpSumDate,
            amount: sc.lumpSumAmount,
            impactMode,
          });
        }

        const data = await buildSchedule(loan._id, { extraEvents });
        return {
          _id: sc._id,
          name: sc.name,
          lumpSumAmount: sc.lumpSumAmount,
          lumpSumDate: sc.lumpSumDate,
          impactMode,
          summary: data.summary,
          comparison: data.comparison,
        };
      })
    );

    res.json({
      vanilla: {
        summary: vanilla.summary,
      },
      current: {
        summary: current.summary,
        comparison: current.comparison,
      },
      scenarios: results,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Failed to retrieve scenarios', error: err.message });
  }
});

// Create a scenario
router.post('/:id/scenarios', async (req, res) => {
  try {
    const { name, lumpSumAmount, lumpSumDate, impactMode } = req.body;
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    if (!lumpSumAmount || !lumpSumDate) {
      return res.status(400).json({ message: 'Provide lumpSumAmount and lumpSumDate' });
    }

    const parsed = parseImpactModeStrict(impactMode);
    if (!parsed.valid) return res.status(400).json({ message: parsed.error });

    const scenario = new Scenario({
      loanId: loan._id,
      ownerId: req.user.id,
      name: name || 'Prepayment Scenario',
      lumpSumAmount: Number(lumpSumAmount),
      lumpSumDate: new Date(lumpSumDate),
      impactMode: parsed.value,
    });

    await scenario.save();
    res.json(scenario);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: 'Failed to create scenario', error: err.message });
  }
});

// Update a scenario
router.put('/:id/scenarios/:scenarioId', async (req, res) => {
  try {
    const { name, lumpSumAmount, lumpSumDate, impactMode } = req.body;
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    const scenario = await Scenario.findOne({
      _id: req.params.scenarioId,
      loanId: loan._id,
      ownerId: req.user.id,
    });
    if (!scenario) return res.status(404).json({ message: 'Scenario not found' });

    if (impactMode !== undefined) {
      const parsed = parseImpactModeStrict(impactMode);
      if (!parsed.valid) return res.status(400).json({ message: parsed.error });
      scenario.impactMode = parsed.value;
    }

    if (name !== undefined) scenario.name = name;
    if (lumpSumAmount !== undefined) scenario.lumpSumAmount = Number(lumpSumAmount);
    if (lumpSumDate !== undefined) scenario.lumpSumDate = new Date(lumpSumDate);

    await scenario.save();
    res.json(scenario);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: 'Failed to update scenario', error: err.message });
  }
});

// Delete a scenario
router.delete('/:id/scenarios/:scenarioId', async (req, res) => {
  try {
    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    const scenario = await Scenario.findOneAndDelete({
      _id: req.params.scenarioId,
      loanId: loan._id,
      ownerId: req.user.id,
    });
    if (!scenario) return res.status(404).json({ message: 'Scenario not found' });

    res.json({ message: 'Scenario deleted successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Failed to delete scenario', error: err.message });
  }
});

router.post('/:id/advice', async (req, res) => {
  try {
    const {
      targetPayoffDate,
      extraPerMonth,
      extraPerYear,
      paymentMonth,
      paymentDay,
      impactMode,
    } = req.body || {};

    const loan = await Loan.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!loan) return res.status(404).json({ message: 'Loan not found' });
    const loanId = loan._id;

    if (!targetPayoffDate && !extraPerMonth && !extraPerYear) {
      return res.status(400).json({
        message: 'Provide either targetPayoffDate, extraPerYear or extraPerMonth',
      });
    }

    const parsedMode = parseImpactModeStrict(impactMode);
    if (!parsedMode.valid) return res.status(400).json({ message: parsedMode.error });
    const resolvedMode = parsedMode.value;

    const base = await buildSchedule(loanId);

    if (extraPerMonth) {
      const extra = Number(extraPerMonth);
      if (!Number.isFinite(extra) || extra <= 0) {
        return res.status(400).json({ message: 'extraPerMonth must be positive number' });
      }
      const withExtra = await buildSchedule(loanId, {
        extraPerMonth: extra,
        impactMode: resolvedMode,
      });

      const tips = [];
      const savedInterest = base.summary.totalInterest - withExtra.summary.totalInterest;
      const monthsSaved = base.schedule.length - withExtra.schedule.length;

      if (resolvedMode === 'REDUCE_EMI') {
        const emiDrop = Math.max(0, base.summary.finalRegularEmi - withExtra.summary.finalRegularEmi);
        tips.push(
          `Adding ₹${Math.round(extra).toLocaleString('en-IN')} every month with EMI Reduction ` +
            `gradually steps your EMI down by up to ₹${Math.round(emiDrop).toLocaleString('en-IN')}/month ` +
            `and saves roughly ₹${Math.round(savedInterest).toLocaleString('en-IN')} in total interest.`
        );
      } else {
        tips.push(
          `If you add ₹${Math.round(extra).toLocaleString('en-IN')} every month as extra principal, ` +
            `you can save about ₹${Math.round(savedInterest).toLocaleString('en-IN')} in interest ` +
            `and close roughly ${monthsSaved} EMIs earlier (vs staying on the current track).`
        );

        if (monthsSaved > 0 && base.summary.payoffDate && withExtra.summary.payoffDate) {
          tips.push(
            `Your payoff date would move from ${new Date(
              base.summary.payoffDate
            ).toLocaleDateString()} to about ${new Date(
              withExtra.summary.payoffDate
            ).toLocaleDateString()}.`
          );
        }
      }

      return res.json({
        mode: 'extraPerMonth',
        impactMode: resolvedMode,
        input: { extraPerMonth: extra, impactMode: resolvedMode },
        baseSummary: base.summary,
        baseComparison: base.comparison,
        withExtraSummary: withExtra.summary,
        withExtraComparison: withExtra.comparison,
        tips,
      });
    }

    if (extraPerYear) {
      const extra = Number(extraPerYear);
      if (!Number.isFinite(extra) || extra <= 0) {
        return res.status(400).json({ message: 'extraPerYear must be positive number' });
      }

      const m = paymentMonth
        ? Number(paymentMonth)
        : base.loan.startDate
        ? new Date(base.loan.startDate).getMonth() + 1
        : 1;
      const d = paymentDay
        ? Number(paymentDay)
        : base.loan.startDate
        ? new Date(base.loan.startDate).getDate()
        : 1;

      const withExtra = await buildSchedule(loanId, {
        extraPerYear: extra,
        paymentMonth: m,
        paymentDay: d,
        impactMode: resolvedMode,
      });

      const tips = [];
      const savedInterest = base.summary.totalInterest - withExtra.summary.totalInterest;
      const monthsSaved = base.schedule.length - withExtra.schedule.length;
      const dateStr = `${d.toString().padStart(2, '0')}/${m.toString().padStart(2, '0')}`;

      if (resolvedMode === 'REDUCE_EMI') {
        const emiDrop = Math.max(0, base.summary.finalRegularEmi - withExtra.summary.finalRegularEmi);
        tips.push(
          `Adding ₹${Math.round(extra).toLocaleString('en-IN')} every year on ${dateStr} with EMI Reduction ` +
            `cuts your monthly EMI by up to ₹${Math.round(emiDrop).toLocaleString('en-IN')}/month over time ` +
            `and saves roughly ₹${Math.round(savedInterest).toLocaleString('en-IN')} in total interest.`
        );
      } else {
        tips.push(
          `If you add ₹${Math.round(extra).toLocaleString('en-IN')} every year on ${dateStr} as extra principal, ` +
            `you can save about ₹${Math.round(savedInterest).toLocaleString('en-IN')} in interest ` +
            `and close roughly ${monthsSaved} EMIs earlier (vs staying on the current track).`
        );

        if (monthsSaved > 0 && base.summary.payoffDate && withExtra.summary.payoffDate) {
          tips.push(
            `Your payoff date would move from ${new Date(
              base.summary.payoffDate
            ).toLocaleDateString()} to about ${new Date(
              withExtra.summary.payoffDate
            ).toLocaleDateString()}.`
          );
        }
      }

      return res.json({
        mode: 'extraPerYear',
        impactMode: resolvedMode,
        input: {
          extraPerYear: extra,
          paymentMonth: m,
          paymentDay: d,
          impactMode: resolvedMode,
        },
        baseSummary: base.summary,
        baseComparison: base.comparison,
        withExtraSummary: withExtra.summary,
        withExtraComparison: withExtra.comparison,
        tips,
      });
    }

    const target = new Date(targetPayoffDate);
    if (Number.isNaN(target.getTime())) {
      return res.status(400).json({ message: 'Invalid targetPayoffDate' });
    }
    if (!base.summary.payoffDate) {
      return res.status(400).json({ message: 'Base schedule has no payoff date' });
    }

    const basePayoff = new Date(base.summary.payoffDate);
    if (basePayoff <= target) {
      return res.json({
        mode: 'targetPayoffDate',
        input: { targetPayoffDate },
        baseSummary: base.summary,
        baseComparison: base.comparison,
        recommendedExtraPerYear: 0,
        summaryWithExtra: base.summary,
        comparisonWithExtra: base.comparison,
        tips: [
          'Your current plan already pays off on or before your target date. You do not need extra payments to hit this goal.',
        ],
      });
    }

    const m = paymentMonth
      ? Number(paymentMonth)
      : base.loan.startDate
      ? new Date(base.loan.startDate).getMonth() + 1
      : 1;
    const d = paymentDay
      ? Number(paymentDay)
      : base.loan.startDate
      ? new Date(base.loan.startDate).getDate()
      : 1;

    let low = 1000;
    let high = base.loan.principal ? base.loan.principal * 2 : 10_000_000;
    high = Math.max(high, 100_000);

    let best = null;

    for (let i = 0; i < 20; i++) {
      const mid = (low + high) / 2;
      const sim = await buildSchedule(loanId, {
        extraPerYear: mid,
        paymentMonth: m,
        paymentDay: d,
        impactMode: 'REDUCE_TENURE',
      });
      const simPayoff = sim.summary.payoffDate ? new Date(sim.summary.payoffDate) : null;

      if (simPayoff && simPayoff <= target && sim.summary.remainingBalance <= 1) {
        best = { extra: mid, data: sim };
        high = mid;
      } else {
        low = mid;
      }
    }

    if (!best) {
      return res.json({
        mode: 'targetPayoffDate',
        input: { targetPayoffDate },
        baseSummary: base.summary,
        baseComparison: base.comparison,
        recommendedExtraPerYear: null,
        summaryWithExtra: null,
        comparisonWithExtra: null,
        tips: [
          'Even with very aggressive yearly extra payments, this target date is hard to reach. Consider moving the target out or planning one-time lump sum pre-payments instead.',
        ],
      });
    }

    const roundedExtra = Math.round(best.extra / 1000) * 1000;
    const withExtra = await buildSchedule(loanId, {
      extraPerYear: roundedExtra,
      paymentMonth: m,
      paymentDay: d,
      impactMode: 'REDUCE_TENURE',
    });

    const dateStr = `${d.toString().padStart(2, '0')}/${m.toString().padStart(2, '0')}`;
    const tips = [];
    tips.push(
      `To finish around your target date, plan an extra payment of about ₹${roundedExtra.toLocaleString(
        'en-IN'
      )} every year on ${dateStr} as pure principal.`
    );
    tips.push(
      `This would save roughly ₹${Math.round(
        withExtra.comparison.interestSaved
      ).toLocaleString('en-IN')} in interest and cut about ${
        withExtra.comparison.monthsSaved
      } EMIs compared to staying on your current track.`
    );

    return res.json({
      mode: 'targetPayoffDate',
      input: { targetPayoffDate },
      baseSummary: base.summary,
      baseComparison: base.comparison,
      recommendedExtraPerYear: roundedExtra,
      summaryWithExtra: withExtra.summary,
      comparisonWithExtra: withExtra.comparison,
      tips,
    });
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: 'Failed to generate advice', error: err.message });
  }
});

module.exports = router;
