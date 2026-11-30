const mongoose = require('mongoose');

const LoanEventSchema = new mongoose.Schema(
  {
    loanId: { type: mongoose.Schema.Types.ObjectId, ref: 'Loan', required: true },
    date: { type: Date, required: true },
    type: {
      type: String,
      enum: ['EXTRA_PAYMENT', 'RATE_CHANGE'],
      required: true,
    },
    amount: { type: Number },
    impactMode: {
      type: String,
      enum: ['REDUCE_TENURE', 'REDUCE_EMI'],
      default: 'REDUCE_TENURE',
    },
    newAnnualInterestRate: { type: Number },
    status: {
      type: String,
      enum: ['COMPLETED', 'PLANNED', 'CANCELLED'],
      default: null,
    },
    note: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('LoanEvent', LoanEventSchema);
