import { useState, useRef, useEffect } from 'react';

const EditEventModal = ({
  event,
  loanId,
  apiBase = '',
  formatMoney,
  onSave,
  onCancel,
}) => {
  const [formData, setFormData] = useState({
    type: event?.type || 'EXTRA_PAYMENT',
    date: event?.date ? event.date.split('T')[0] : '',
    amount: event?.amount || '',
    impactMode: event?.impactMode || 'REDUCE_TENURE',
    newAnnualInterestRate: event?.newAnnualInterestRate || '',
    note: event?.note || '',
  });

  const typeMenuRef = useRef(null);
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const [comparePreview, setComparePreview] = useState(null);
  const [compareLoading, setCompareLoading] = useState(false);

  const money = (val) =>
    typeof formatMoney === 'function'
      ? formatMoney(val)
      : `₹${Math.round(Number(val || 0)).toLocaleString('en-IN')}`;

  useEffect(() => {
    function handleClickOutside(e) {
      if (typeMenuRef.current && !typeMenuRef.current.contains(e.target)) {
        setTypeMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (
      !loanId ||
      formData.type !== 'EXTRA_PAYMENT' ||
      !formData.date ||
      !(Number(formData.amount) > 0)
    ) {
      setComparePreview(null);
      return undefined;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setCompareLoading(true);
      try {
        const res = await fetch(`${apiBase}/api/loans/${loanId}/prepayment-compare`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({
            amount: Number(formData.amount),
            date: formData.date,
            ignoreEventId: event?._id || null,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          setComparePreview(data);
        }
      } catch (err) {
        if (err.name !== 'AbortError') console.error(err);
      } finally {
        setCompareLoading(false);
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loanId, apiBase, event?._id, formData.type, formData.amount, formData.date]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave({ ...formData, _id: event._id });
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content panel">
        <div className="panel-header">
          <h2>Edit Event</h2>
          <button type="button" className="close-btn" onClick={onCancel} aria-label="Close dialog">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <form className="form" onSubmit={handleSubmit}>
          <div className="form-row">
            <label>Date</label>
            <input
              type="date"
              name="date"
              value={formData.date}
              onChange={handleChange}
              required
            />
          </div>
          <div className="form-row">
            <label>Type</label>
            <div className="dropdown" ref={typeMenuRef}>
              <button
                type="button"
                className="dropdown-trigger"
                onClick={() => setTypeMenuOpen((open) => !open)}
                aria-expanded={typeMenuOpen}
              >
                <span>
                  {formData.type === 'EXTRA_PAYMENT' ? 'Extra Payment' : 'Rate Change'}
                </span>
                <span className="dropdown-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </span>
              </button>
              {typeMenuOpen && (
                <div className="dropdown-menu">
                  <div className="dropdown-label">Event Type</div>
                  <button
                    type="button"
                    className={`dropdown-item${formData.type === 'EXTRA_PAYMENT' ? ' dropdown-item-active' : ''}`}
                    style={{ '--item-index': 0 }}
                    onClick={() => {
                      setFormData((prev) => ({ ...prev, type: 'EXTRA_PAYMENT' }));
                      setTypeMenuOpen(false);
                    }}
                  >
                    <div className="dropdown-item-main">Extra Payment</div>
                  </button>
                  <button
                    type="button"
                    className={`dropdown-item${formData.type === 'RATE_CHANGE' ? ' dropdown-item-active' : ''}`}
                    style={{ '--item-index': 1 }}
                    onClick={() => {
                      setFormData((prev) => ({ ...prev, type: 'RATE_CHANGE' }));
                      setTypeMenuOpen(false);
                    }}
                  >
                    <div className="dropdown-item-main">Rate Change</div>
                  </button>
                </div>
              )}
            </div>
          </div>

          {formData.type === 'EXTRA_PAYMENT' && (
            <>
              <div className="form-row">
                <label>Amount</label>
                <input
                  type="number"
                  name="amount"
                  value={formData.amount}
                  onChange={handleChange}
                  required
                  min="0"
                  step="0.01"
                />
              </div>

              <div className="form-row">
                <label>Prepayment Impact</label>
                <div className="impact-mode-toggle" role="radiogroup" aria-label="Prepayment impact mode">
                  <button
                    type="button"
                    className={`impact-mode-btn${formData.impactMode === 'REDUCE_TENURE' ? ' active' : ''}`}
                    onClick={() => setFormData((prev) => ({ ...prev, impactMode: 'REDUCE_TENURE' }))}
                  >
                    <strong>Reduce Tenure</strong>
                    <span>Same EMI · Max interest saved</span>
                  </button>
                  <button
                    type="button"
                    className={`impact-mode-btn${formData.impactMode === 'REDUCE_EMI' ? ' active' : ''}`}
                    onClick={() => setFormData((prev) => ({ ...prev, impactMode: 'REDUCE_EMI' }))}
                  >
                    <strong>Reduce EMI</strong>
                    <span>Same tenure · Lower monthly EMI</span>
                  </button>
                </div>
              </div>

              {(compareLoading || comparePreview) && (
                <div className="prepay-compare-strip">
                  {compareLoading && !comparePreview ? (
                    <div className="prepay-compare-loading">Simulating both options…</div>
                  ) : (
                    comparePreview && (
                      <>
                        <div className="prepay-compare-grid">
                          <div
                            className={`prepay-compare-col${formData.impactMode === 'REDUCE_TENURE' ? ' selected' : ''}`}
                            onClick={() => setFormData((prev) => ({ ...prev, impactMode: 'REDUCE_TENURE' }))}
                          >
                            <span className="prepay-compare-label">Reduce Tenure</span>
                            <strong>{money(Math.max(0, comparePreview.reduceTenure.interestSaved))} saved</strong>
                            <small>
                              Cuts {Math.max(0, comparePreview.reduceTenure.monthsSaved)} EMIs · EMI stays {money(comparePreview.reduceTenure.emi)}
                            </small>
                          </div>
                          <div
                            className={`prepay-compare-col${formData.impactMode === 'REDUCE_EMI' ? ' selected' : ''}`}
                            onClick={() => setFormData((prev) => ({ ...prev, impactMode: 'REDUCE_EMI' }))}
                          >
                            <span className="prepay-compare-label">Reduce EMI</span>
                            <strong>-{money(comparePreview.reduceEmi.monthlyEmiSaved)}/mo</strong>
                            <small>
                              New EMI {money(comparePreview.reduceEmi.newEmi)} · Saves {money(Math.max(0, comparePreview.reduceEmi.interestSaved))} int.
                            </small>
                          </div>
                        </div>
                        {comparePreview.tradeoff.extraInterestCostOfReducingEmi > 0 && (
                          <div className="prepay-compare-footnote">
                            Trade-off: Reducing EMI frees {money(comparePreview.tradeoff.monthlyCashflowGained)}/mo now, but costs {money(comparePreview.tradeoff.extraInterestCostOfReducingEmi)} more lifetime interest than cutting tenure.
                          </div>
                        )}
                      </>
                    )
                  )}
                </div>
              )}
            </>
          )}

          {formData.type === 'RATE_CHANGE' && (
            <div className="form-row">
              <label>New Rate (%)</label>
              <input
                type="number"
                name="newAnnualInterestRate"
                value={formData.newAnnualInterestRate}
                onChange={handleChange}
                required
                step="0.01"
              />
            </div>
          )}

          <div className="form-row">
            <label>Note (Optional)</label>
            <input
              type="text"
              name="note"
              value={formData.note}
              onChange={handleChange}
              placeholder="Description..."
            />
          </div>

          <div className="form-actions" style={{ display: 'flex', gap: '1rem', marginTop: '1rem', justifyContent: 'flex-end' }}>
            <button type="button" className="secondary-btn" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="primary-btn">
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default EditEventModal;
