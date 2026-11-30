const mongoose = require('mongoose');

const LoanSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    loanType: {
      type: String,
      enum: ['HOME', 'PERSONAL', 'AUTO', 'EDUCATION', 'BUSINESS', 'OTHER'],
      default: 'HOME',
    },
    principal: { type: Number, required: true },
    annualInterestRate: { type: Number, required: true }, 
    termMonths: { type: Number, required: true },
    startDate: { type: Date, required: true },
    contractualEmi: { type: Number, default: null },
    interestCalculationMethod: {
      type: String,
      enum: ['MONTHLY_REST', 'DAILY_365'],
      default: 'MONTHLY_REST',
    },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

LoanSchema.index({ ownerId: 1, loanType: 1 });

module.exports = mongoose.model('Loan', LoanSchema);
