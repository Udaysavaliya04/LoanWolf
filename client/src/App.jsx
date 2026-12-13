import { useEffect, useState, useRef } from 'react';
import { Routes, Route, useNavigate, useLocation, Navigate } from 'react-router-dom';
import './App.css';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import AuthLayout from './components/AuthLayout';
import LoginForm from './components/LoginForm';
import RegisterForm from './components/RegisterForm';
import HomePage from './components/HomePage';
import ProfileSettings from './components/ProfileSettings';
import WolfAIChat from './components/WolfAIChat';
import LoanEducation from './components/LoanEducation';
import SupportPage from './components/SupportPage';
import EditEventModal from './components/EditEventModal';

// Caching variables for IBM Plex Sans PDF fonts (native tabular digits 0-9)
let cachedRegularFont = null;
let cachedBoldFont = null;

function arrayBufferToBase64(buffer) {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

async function loadPdfFonts(pdfInstance) {
  try {
    if (!cachedRegularFont || !cachedBoldFont) {
      const [regRes, boldRes] = await Promise.all([
        fetch('https://fonts.gstatic.com/s/ibmplexsans/v23/zYXGKVElMYYaJe8bpLHnCwDKr932-G7dytD-Dmu1swZSAXcomDVmadSD6llDB6g9.ttf'),
        fetch('https://fonts.gstatic.com/s/ibmplexsans/v23/zYXGKVElMYYaJe8bpLHnCwDKr932-G7dytD-Dmu1swZSAXcomDVmadSDDV5DB6g9.ttf')
      ]);

      if (!regRes.ok || !boldRes.ok) {
        throw new Error('Failed to download fonts');
      }

      const [regBuf, boldBuf] = await Promise.all([
        regRes.arrayBuffer(),
        boldRes.arrayBuffer()
      ]);

      cachedRegularFont = arrayBufferToBase64(regBuf);
      cachedBoldFont = arrayBufferToBase64(boldBuf);
    }

    pdfInstance.addFileToVFS('IBMPlexSans-Regular.ttf', cachedRegularFont);
    pdfInstance.addFont('IBMPlexSans-Regular.ttf', 'IBMPlexSans', 'normal');

    pdfInstance.addFileToVFS('IBMPlexSans-Bold.ttf', cachedBoldFont);
    pdfInstance.addFont('IBMPlexSans-Bold.ttf', 'IBMPlexSans', 'bold');

    return true;
  } catch (err) {
    console.warn('IBM Plex Sans font failed to load, falling back to Helvetica:', err);
    return false;
  }
}



const EMPTY_LOAN_FORM = {
  name: '',
  loanType: 'HOME',
  principal: '',
  annualInterestRate: '',
  termMonths: '',
  startDate: '',
  contractualEmi: '',
};

const EMPTY_EVENT_FORM = {
  type: 'EXTRA_PAYMENT',
  date: '',
  amount: '',
  impactMode: 'REDUCE_TENURE',
  newAnnualInterestRate: '',
};

const formatCurrency = (value, currency = 'INR') => {
  const num = typeof value === 'number' ? value : Number(value || 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(num);
};

const formatDate = (value) => {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
};


const LOAN_TYPE_OPTIONS = [
  { value: 'HOME', label: 'Home Loan' },
  { value: 'PERSONAL', label: 'Personal Loan' },
  { value: 'AUTO', label: 'Auto Loan' },
  { value: 'EDUCATION', label: 'Education Loan' },
  { value: 'BUSINESS', label: 'Business Loan' },
  { value: 'OTHER', label: 'Other Loan' },
];

const MONTH_OPTIONS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

const SCHEDULE_TABLE_COLUMNS = [
  'No.',
  'From Date',
  'To Date',
  'Opening Prin. Bal.',
  'Prepayment',
  'ROI (%)',
  'EMI',
  'Int. Comp.',
  'Prin. Comp.',
  'Closing Prin.',
];

const LoadingSpinner = () => (
  <div className="spinner-wrapper">
    <div className="loading-spinner">
      <svg className="spinner-svg" viewBox="25 25 50 50">
        <circle className="spinner-track" cx="50" cy="50" r="20" fill="none" />
        <circle className="spinner-head" cx="50" cy="50" r="20" fill="none" />
      </svg>
    </div>
    <div className="spinner-text">
       <img src="/logo main.png" alt="LOANWOLF" style={{ height: '40px' }} />
    </div>
  </div>
);

function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const [currentUser, setCurrentUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '', currency: 'INR' });
  const [loanForm, setLoanForm] = useState(EMPTY_LOAN_FORM);
  const [loans, setLoans] = useState([]);
  const [selectedLoanId, setSelectedLoanId] = useState('');
  const [events, setEvents] = useState([]);
  const [eventForm, setEventForm] = useState(EMPTY_EVENT_FORM);
  const [scheduleData, setScheduleData] = useState(null);
  const [loadingSchedule, setLoadingSchedule] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authWaitLevel, setAuthWaitLevel] = useState('quiet');
  const toastTimersRef = useRef(new Map());
  const toastIdRef = useRef(0);

  const dismissToast = (id) => {
    const timers = toastTimersRef.current.get(id);
    if (timers) {
      window.clearTimeout(timers.dismissTimer);
      window.clearTimeout(timers.removeTimer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
    const removeTimer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 220);
    toastTimersRef.current.set(id, { dismissTimer: null, removeTimer });
  };

  const scheduleToastRemoval = (id, durationMs) => {
    const existing = toastTimersRef.current.get(id);
    if (existing?.dismissTimer) {
      window.clearTimeout(existing.dismissTimer);
    }
    const dismissTimer = window.setTimeout(() => dismissToast(id), durationMs);
    toastTimersRef.current.set(id, { dismissTimer, removeTimer: existing?.removeTimer || null });
  };

  const showToast = ({ type = 'success', title, subtitle = '', duration } = {}) => {
    if (!title) return;
    const id = ++toastIdRef.current;
    const durationMs = duration ?? (type === 'error' ? 5000 : 3500);
    setToasts((prev) => {
      const active = prev.filter((t) => !t.exiting);
      const trimmed = active.length >= 4 ? prev.slice(prev.length - 3) : prev;
      return [...trimmed, { id, type, title, subtitle, duration: durationMs, exiting: false }];
    });
    scheduleToastRemoval(id, durationMs);
  };

  const setError = (msg) => {
    if (msg) {
      showToast({ type: 'error', title: msg });
    }
  };

  useEffect(() => {
    const timersMap = toastTimersRef.current;
    return () => {
      timersMap.forEach((entry) => {
        if (entry.dismissTimer) window.clearTimeout(entry.dismissTimer);
        if (entry.removeTimer) window.clearTimeout(entry.removeTimer);
      });
      timersMap.clear();
    };
  }, []);

  useEffect(() => {
    if (!confirmDialog) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !confirmBusy) {
        setConfirmDialog(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirmDialog, confirmBusy]);
  const loanMenuRef = useRef(null);
  const loanTypeMenuRef = useRef(null);
  const eventTypeMenuRef = useRef(null);
  const scheduleSectionRef = useRef(null);
  const scheduleTableWrapperRef = useRef(null);
  const scheduleTableRef = useRef(null);
  const currentPeriodRowRef = useRef(null);
  const scheduleHeaderRowRef = useRef(null);
  const advisorToggleRef = useRef(null);
  const advisorChatButtonRef = useRef(null);
  const advisorExtraButtonRef = useRef(null);
  const advisorTargetButtonRef = useRef(null);
  const paymentMonthMenuRefExtra = useRef(null);
  const paymentMonthMenuRefTarget = useRef(null);
  const [loanMenuOpen, setLoanMenuOpen] = useState(false);
  const [loanTypeMenuOpen, setLoanTypeMenuOpen] = useState(false);
  const [paymentMonthMenuOpen, setPaymentMonthMenuOpen] = useState(false);
  const [eventTypeMenuOpen, setEventTypeMenuOpen] = useState(false);
  const [principalHover, setPrincipalHover] = useState(null);
  const [yearlyHover, setYearlyHover] = useState(null);
  const [scenarios, setScenarios] = useState([]);
  const [scenariosBaseline, setScenariosBaseline] = useState({ vanilla: null, current: null });
  const [scenarioForm, setScenarioForm] = useState({
    name: '',
    lumpSumAmount: '',
    lumpSumDate: '',
    impactMode: 'REDUCE_TENURE',
  });
  const [eventCompare, setEventCompare] = useState(null);
  const [eventCompareLoading, setEventCompareLoading] = useState(false);
  const [advisorImpactMode, setAdvisorImpactMode] = useState('REDUCE_TENURE');
  const [editingScenarioId, setEditingScenarioId] = useState(null);
  const [loadingScenarios, setLoadingScenarios] = useState(false);
  const [advisorMode, setAdvisorMode] = useState('chat'); 
  const [advisorExtra, setAdvisorExtra] = useState('');
  const [advisorTargetDate, setAdvisorTargetDate] = useState('');
  const [advisorPaymentMonth, setAdvisorPaymentMonth] = useState(10);
  const [advisorPaymentDay, setAdvisorPaymentDay] = useState(15);
  const [advisorResult, setAdvisorResult] = useState(null);
  const [runningAdvice, setRunningAdvice] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const scrollRingRef = useRef(null);
  const showScrollTopRef = useRef(false);

  const [editingLoanId, setEditingLoanId] = useState(null); 
  const [editingEvent, setEditingEvent] = useState(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dashboardData, setDashboardData] = useState(null);

  // Feedback State
  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackHover, setFeedbackHover] = useState(0);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);
  const [feedbackSuccess, setFeedbackSuccess] = useState(false);
  const [feedbackHidden, setFeedbackHidden] = useState(false);
  const [advisorPillStyle, setAdvisorPillStyle] = useState({ left: 0, width: 0 });
  const [floatingScheduleHeader, setFloatingScheduleHeader] = useState({
    visible: false,
    top: 0,
    left: 0,
    width: 0,
    tableWidth: 0,
    scrollLeft: 0,
    columnWidths: [],
  });

  const API_BASE = import.meta.env.VITE_API_BASE_URL || '';
  const withBase = (path) => `${API_BASE}${path}`;

  async function fetchDashboard() {
    try {
      const res = await fetch(withBase('/api/loans/dashboard'), { credentials: 'include' });
      const data = await res.json();
      setDashboardData(data);
    } catch (e) {
      console.error(e);
    }
  }

  useEffect(() => {
    if (currentUser) {
      fetchDashboard();
    }
  }, [loans, events]);

  useEffect(() => {
    if (!currentUser) return undefined;

    const refreshDashboard = () => {
      fetchDashboard();
    };

    const intervalId = window.setInterval(refreshDashboard, 30000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshDashboard();
      }
    };

    const handleFocus = () => {
      refreshDashboard();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [currentUser]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname, currentUser]);

  const formatMoney = (val) => formatCurrency(val, currentUser?.currency);

async function fetchLoans() {
    try {
      const res = await fetch(withBase('/api/loans'), { credentials: 'include' });
      const data = await res.json();
      setLoans(data);
      if (!selectedLoanId && data.length > 0) {
        setSelectedLoanId(data[0]._id);
      }
    } catch (e) {
      console.error(e);
      setError('Failed to load loans');
    }
  }

  async function submitFeedback() {
    if (feedbackRating === 0) return;
    setFeedbackSubmitting(true);
    try {
      const res = await fetch(withBase('/api/auth/feedback'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: feedbackRating, text: feedbackText }),
        credentials: 'include',
      });
      if (res.ok) {
        setFeedbackSuccess(true);
        setTimeout(() => {
          setFeedbackHidden(true);
        }, 3000);
      }
    } catch (e) {
      console.error('Failed to submit feedback', e);
    } finally {
      setFeedbackSubmitting(false);
    }
  }

  async function fetchLoanDetails(loanId) {
    if (!loanId) return;
    try {
      const res = await fetch(withBase(`/api/loans/${loanId}`), { credentials: 'include' });
      const data = await res.json();
      if (data.loan) {
        setEvents(data.events || []);
      }
    } catch (e) {
      console.error(e);
      setError('Failed to load loan details');
    }
  }

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    async function initAuth() {
      try {
        const res = await fetch(withBase('/api/auth/me'), { credentials: 'include' });
        const data = await res.json();
        if (data && data.user) {
          setCurrentUser(data.user);
          await fetchLoans();
        } else {
          setCurrentUser(null);
        }
      } catch (e) {
        console.error(e);
        setCurrentUser(null);
      } finally {
        setAuthChecking(false);
      }
    }
    initAuth();
  }, []);

  useEffect(() => {
    if (selectedLoanId) {
      fetchLoanDetails(selectedLoanId);
      loadSchedule(selectedLoanId);
      fetchScenarios(selectedLoanId);
    } else {
      setScheduleData(null);
      setScenarios([]);
      setScenariosBaseline({ vanilla: null, current: null });
    }
  }, [selectedLoanId]);

  useEffect(() => {
    if (
      !selectedLoanId ||
      eventForm.type !== 'EXTRA_PAYMENT' ||
      !eventForm.date ||
      !(Number(eventForm.amount) > 0)
    ) {
      setEventCompare(null);
      return undefined;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setEventCompareLoading(true);
      try {
        const res = await fetch(withBase(`/api/loans/${selectedLoanId}/prepayment-compare`), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({
            amount: Number(eventForm.amount),
            date: eventForm.date,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          setEventCompare(data);
        }
      } catch (err) {
        if (err.name !== 'AbortError') console.error(err);
      } finally {
        setEventCompareLoading(false);
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedLoanId, eventForm.type, eventForm.amount, eventForm.date]);

  useEffect(() => {
    if (selectedLoanId && loans.length > 0) {
      const loan = loans.find((l) => l._id === selectedLoanId);
      if (loan && loan.startDate) {
        const d = new Date(loan.startDate);
        setAdvisorPaymentMonth(d.getMonth() + 1);
        setAdvisorPaymentDay(d.getDate());
      }
    }
  }, [selectedLoanId, loans]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (loanMenuRef.current && !loanMenuRef.current.contains(e.target)) {
        setLoanMenuOpen(false);
      }
      if (loanTypeMenuRef.current && !loanTypeMenuRef.current.contains(e.target)) {
        setLoanTypeMenuOpen(false);
      }
      if (eventTypeMenuRef.current && !eventTypeMenuRef.current.contains(e.target)) {
        setEventTypeMenuOpen(false);
      }
      if (paymentMonthMenuRefExtra.current && !paymentMonthMenuRefExtra.current.contains(e.target)) {
        setPaymentMonthMenuOpen(false);
      }
      if (paymentMonthMenuRefTarget.current && !paymentMonthMenuRefTarget.current.contains(e.target)) {
        setPaymentMonthMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    let rafId = null;
    const circumference = 2 * Math.PI * 21;
    const updateScrollState = () => {
      rafId = null;
      const y = window.scrollY || window.pageYOffset || 0;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const progress = docHeight > 0 ? Math.min(1, Math.max(0, y / docHeight)) : 0;

      if (scrollRingRef.current) {
        scrollRingRef.current.style.strokeDashoffset = String(circumference * (1 - progress));
      }

      const nextVisible = y > 200;
      if (nextVisible !== showScrollTopRef.current) {
        showScrollTopRef.current = nextVisible;
        setShowScrollTop(nextVisible);
      }
    };
    const handleScroll = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(updateScrollState);
      }
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });
    updateScrollState();
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
    };
  }, []);

  const handleSmoothScrollTop = () => {
    const startY = window.scrollY || window.pageYOffset || 0;
    if (startY <= 0) return;

    const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (prefersReducedMotion) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }

    const duration = Math.min(950, Math.max(580, 480 + startY * 0.14));
    const startTime = performance.now();
    let rafId = null;
    let cancelled = false;

    const stopOnUserInput = () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      cleanupListeners();
    };

    const cleanupListeners = () => {
      window.removeEventListener('wheel', stopOnUserInput);
      window.removeEventListener('touchstart', stopOnUserInput);
      window.removeEventListener('keydown', stopOnUserInput);
    };

    window.addEventListener('wheel', stopOnUserInput, { passive: true, once: true });
    window.addEventListener('touchstart', stopOnUserInput, { passive: true, once: true });
    window.addEventListener('keydown', stopOnUserInput, { passive: true, once: true });

    // Normalized exponential ease-out (natural iOS-like inertia glide to zero)
    const expNorm = 1 - Math.pow(2, -10);

    const step = (now) => {
      if (cancelled) return;
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = t >= 1 ? 1 : (1 - Math.pow(2, -10 * t)) / expNorm;
      const nextY = startY * (1 - eased);
      window.scrollTo({ top: nextY, behavior: 'instant' });
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        cleanupListeners();
      }
    };

    rafId = window.requestAnimationFrame(step);
  };

  useEffect(() => {
    const updateAdvisorPill = () => {
      const toggleEl = advisorToggleRef.current;
      if (!toggleEl) return;

      const activeButton =
        advisorMode === 'chat'
          ? advisorChatButtonRef.current
          : advisorMode === 'extra'
            ? advisorExtraButtonRef.current
            : advisorTargetButtonRef.current;

      if (!activeButton) return;

      setAdvisorPillStyle((prev) => {
        const next = {
          left: activeButton.offsetLeft,
          width: activeButton.offsetWidth,
        };

        return prev.left === next.left && prev.width === next.width ? prev : next;
      });
    };

    updateAdvisorPill();
    window.addEventListener('resize', updateAdvisorPill);

    return () => window.removeEventListener('resize', updateAdvisorPill);
  }, [advisorMode]);

  useEffect(() => {
    if (!scheduleData) {
      setFloatingScheduleHeader((prev) =>
        prev.visible || prev.columnWidths.length || prev.width || prev.tableWidth
          ? {
              visible: false,
              top: 0,
              left: 0,
              width: 0,
              tableWidth: 0,
              scrollLeft: 0,
              columnWidths: [],
            }
          : prev
      );
      return undefined;
    }

    const updateFloatingScheduleHeader = () => {
      const wrapperEl = scheduleTableWrapperRef.current;
      const tableEl = scheduleTableRef.current;
      const headerRowEl = scheduleHeaderRowRef.current;

      if (!wrapperEl || !tableEl || !headerRowEl) {
        setFloatingScheduleHeader((prev) => ({ ...prev, visible: false }));
        return;
      }

      const siteHeaderEl = document.querySelector('.site-header');
      const siteHeaderHeight = siteHeaderEl?.getBoundingClientRect().height || 0;
      const wrapperRect = wrapperEl.getBoundingClientRect();
      const headerRowRect = headerRowEl.getBoundingClientRect();
      const headerCells = Array.from(headerRowEl.children);
      const columnWidths = headerCells.map((cell) => cell.getBoundingClientRect().width);
      const floatingTop = siteHeaderHeight;
      const shouldShow =
        headerRowRect.top <= floatingTop && wrapperRect.bottom > floatingTop + headerRowRect.height;

      setFloatingScheduleHeader((prev) => {
        const next = {
          visible: shouldShow,
          top: floatingTop,
          left: wrapperRect.left,
          width: wrapperRect.width,
          tableWidth: tableEl.getBoundingClientRect().width,
          scrollLeft: wrapperEl.scrollLeft,
          columnWidths,
        };

        const unchanged =
          prev.visible === next.visible &&
          prev.top === next.top &&
          prev.left === next.left &&
          prev.width === next.width &&
          prev.tableWidth === next.tableWidth &&
          prev.scrollLeft === next.scrollLeft &&
          prev.columnWidths.length === next.columnWidths.length &&
          prev.columnWidths.every((width, index) => width === next.columnWidths[index]);

        return unchanged ? prev : next;
      });
    };

    let frameId = 0;
    const scheduleUpdate = () => {
      if (frameId) {
        window.cancelAnimationFrame(frameId);
      }
      frameId = window.requestAnimationFrame(updateFloatingScheduleHeader);
    };

    const wrapperEl = scheduleTableWrapperRef.current;
    scheduleUpdate();

    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    wrapperEl?.addEventListener('scroll', scheduleUpdate, { passive: true });

    let resizeObserver;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleUpdate);
      if (scheduleSectionRef.current) resizeObserver.observe(scheduleSectionRef.current);
      if (scheduleTableWrapperRef.current) resizeObserver.observe(scheduleTableWrapperRef.current);
      if (scheduleTableRef.current) resizeObserver.observe(scheduleTableRef.current);
    }

    return () => {
      if (frameId) {
        window.cancelAnimationFrame(frameId);
      }
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      wrapperEl?.removeEventListener('scroll', scheduleUpdate);
      resizeObserver?.disconnect();
    };
  }, [scheduleData]);

  const handleLoanInputChange = (e) => {
    const { name, value } = e.target;
    setLoanForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleEventInputChange = (e) => {
    const { name, value } = e.target;
    setEventForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleAuthInputChange = (e) => {
    const { name, value } = e.target;
    setAuthForm((prev) => ({ ...prev, [name]: value }));
    if (authError) setAuthError('');
  };

  const handleAuthCurrencyChange = (currency) => {
    setAuthForm((prev) => ({ ...prev, currency }));
  };

  useEffect(() => {
    if (!authSubmitting) {
      setAuthWaitLevel('quiet');
      return undefined;
    }

    const settlingTimer = window.setTimeout(() => setAuthWaitLevel('settling'), 1800);
    const wakeupTimer = window.setTimeout(() => setAuthWaitLevel('wakeup'), 6500);

    return () => {
      window.clearTimeout(settlingTimer);
      window.clearTimeout(wakeupTimer);
    };
  }, [authSubmitting]);

  const submitAuth = async (e) => {
    e.preventDefault();
    if (authSubmitting) return;
    setAuthError('');
    setAuthSubmitting(true);
    setAuthWaitLevel('quiet');
    try {
      const isRegistering = location.pathname === '/register';
      const body =
        isRegistering
          ? { name: authForm.name, email: authForm.email, password: authForm.password, currency: authForm.currency }
          : { email: authForm.email, password: authForm.password };
      const endpoint = isRegistering ? '/api/auth/register' : '/api/auth/login';
      const res = await fetch(withBase(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'Authentication failed');
      }
      const data = await res.json();
      setCurrentUser(data);
      setAuthForm({ name: '', email: '', password: '', currency: 'INR' });
      await fetchLoans();
      window.scrollTo(0, 0);
    } catch (err) {
      console.error(err);
      setAuthError(err.message);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch(withBase('/api/auth/logout'), { method: 'POST', credentials: 'include' });
    } catch {
      // ignore
    }
    setCurrentUser(null);
    setLoans([]);
    setSelectedLoanId('');
    setEvents([]);
    setScheduleData(null);
    setEditingLoanId(null);
    setLoanForm(EMPTY_LOAN_FORM);
    setFeedbackRating(0);
    setFeedbackText('');
    setFeedbackSuccess(false);
    setFeedbackHidden(false);
    setConfirmDialog(null);
    setToasts([]);
    setAuthError('');
    window.scrollTo(0, 0);
  };

  const startEditLoan = (loan) => {
    setEditingLoanId(loan._id);
    setLoanForm({
      name: loan.name,
      loanType: loan.loanType || 'HOME',
      principal: loan.principal,
      annualInterestRate: loan.annualInterestRate,
      termMonths: loan.termMonths,
      startDate: loan.startDate ? loan.startDate.split('T')[0] : '',
      contractualEmi: loan.contractualEmi || '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelEditLoan = () => {
    setEditingLoanId(null);
    setLoanForm(EMPTY_LOAN_FORM);
  };

  const submitLoan = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const payload = {
        name: loanForm.name,
        loanType: loanForm.loanType,
        principal: Number(loanForm.principal),
        annualInterestRate: Number(loanForm.annualInterestRate),
        termMonths: Number(loanForm.termMonths),
        startDate: loanForm.startDate,
        contractualEmi: loanForm.contractualEmi ? Number(loanForm.contractualEmi) : null,
      };
      const res = await fetch(withBase('/api/loans'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || 'Failed to create loan');
      }
      const loan = await res.json();
      setLoanForm(EMPTY_LOAN_FORM);
      await fetchLoans();
      setSelectedLoanId(loan._id);
      showToast({
        type: 'success',
        title: 'Loan created',
        subtitle: `${loan.name} · ${formatMoney(loan.principal)}`,
      });
    } catch (e) {
      console.error(e);
      setError(e.message);
    }
  };

  const submitUpdateLoan = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const payload = {
        name: loanForm.name,
        loanType: loanForm.loanType,
        principal: Number(loanForm.principal),
        annualInterestRate: Number(loanForm.annualInterestRate),
        termMonths: Number(loanForm.termMonths),
        startDate: loanForm.startDate,
        contractualEmi: loanForm.contractualEmi ? Number(loanForm.contractualEmi) : null,
      };
      
      const res = await fetch(withBase(`/api/loans/${editingLoanId}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Failed to update loan');
      
      const data = await res.json();
      setLoans((prev) => prev.map((l) => (l._id === data._id ? data : l)));
      if (selectedLoanId === data._id) {
        fetchLoanDetails(data._id);
        loadSchedule(data._id);
      }
      // Reset to create mode
      setEditingLoanId(null);
      setLoanForm(EMPTY_LOAN_FORM);
      showToast({
        type: 'success',
        title: 'Loan updated',
        subtitle: `${data.name} · ${formatMoney(data.principal)}`,
      });
    } catch (err) {
      console.error(err);
      setError(err.message);
    }
  };

  const submitEvent = async (e) => {
    e.preventDefault();
    if (!selectedLoanId) {
      setError('Select a loan first');
      return;
    }
    setError('');
    try {
      const payload = {
        type: eventForm.type,
        date: eventForm.date,
        amount: eventForm.amount ? Number(eventForm.amount) : undefined,
        impactMode:
          eventForm.type === 'EXTRA_PAYMENT'
            ? eventForm.impactMode || 'REDUCE_TENURE'
            : undefined,
        newAnnualInterestRate: eventForm.newAnnualInterestRate
          ? Number(eventForm.newAnnualInterestRate)
          : undefined,
      };
      const res = await fetch(withBase(`/api/loans/${selectedLoanId}/events`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || 'Failed to add event');
      }
      setEventForm(EMPTY_EVENT_FORM);
      setEventCompare(null);
      await fetchLoanDetails(selectedLoanId);
      await loadSchedule(selectedLoanId);
      await fetchScenarios(selectedLoanId);
      showToast({
        type: 'success',
        title: 'Event saved',
        subtitle:
          payload.type === 'EXTRA_PAYMENT'
            ? `${formatMoney(payload.amount)} on ${formatDate(payload.date)}`
            : `${payload.newAnnualInterestRate}% p.a. on ${formatDate(payload.date)}`,
      });
    } catch (e) {
      console.error(e);
      setError(e.message);
    }
  };

  const loadSchedule = async (loanId = selectedLoanId) => {
    if (!loanId) {
      setError('Select a loan first');
      return;
    }
    setError('');
    setLoadingSchedule(true);
    try {
      const res = await fetch(withBase(`/api/loans/${loanId}/schedule`), {
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || 'Failed to build schedule');
      }
      const data = await res.json();
      setScheduleData(data);
    } catch (e) {
      console.error(e);
      setError(e.message);
    } finally {
      setLoadingSchedule(false);
    }
  };

  const exportScheduleAsPdf = async () => {
    if (!scheduleData) {
      setError('Schedule is not ready to export yet');
      return;
    }
    try {
      setExportingPdf(true);
      setError('');

      const pdf = new jsPDF('p', 'pt', 'a4');
      const hasCustomFont = await loadPdfFonts(pdf);
      const fontName = hasCustomFont ? 'IBMPlexSans' : 'helvetica';
      pdf.setCharSpace(0);

      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const marginX = 28;
      const contentWidth = pageWidth - marginX * 2;
      const headerTop = 20;
      const headerBottomY = 56;
      const contentTop = 72;
      const footerY = pageHeight - 18;
      const lineColor = [226, 232, 240];
      const titleColor = [15, 23, 42];
      const labelColor = [71, 85, 105];
      const mutedColor = [100, 116, 139];
      const brandBlue = [37, 99, 235];
      const brandIndigo = [79, 70, 229];
      const brandTeal = [13, 148, 136];
      const brandAmber = [217, 119, 6];
      const successColor = [21, 128, 61];
      const currencyCode = (currentUser?.currency || 'INR').toUpperCase();

      const formatPdfAmount = (value, includeCurrency = true) => {
        const num = typeof value === 'number' ? value : Number(value || 0);
        const formatted = new Intl.NumberFormat('en-IN', {
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }).format(num);
        return includeCurrency ? `${currencyCode} ${formatted}` : formatted;
      };

      const loanName = scheduleData.loan?.name || currentLoan?.name || 'Loan';
      const loanTypeValue = scheduleData.loan?.loanType || currentLoan?.loanType || 'HOME';
      const loanTypeLabel =
        LOAN_TYPE_OPTIONS.find((t) => t.value === loanTypeValue)?.label || loanTypeValue;
      const generatedAt = new Date();
      const generatedLabel = generatedAt.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      const filenameLoanPart =
        loanName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'loan';
      const datePart = generatedAt.toISOString().slice(0, 10);
      const fileName = `loanwolf-${filenameLoanPart}-amortization-${datePart}.pdf`;

      const sPdf = scheduleData.summary;
      const bPdf = scheduleData.baselineSummary;
      const cPdf = scheduleData.comparison;
      const methodLabel =
        sPdf.interestCalculationMethod === 'DAILY_365' ? 'Daily 365' : 'Monthly Rest';

      let cursorY = contentTop;

      const drawPageChrome = (pageNo, totalPages) => {
        // Subtle 3pt top brand accent bar
        pdf.setFillColor(...titleColor);
        pdf.rect(0, 0, pageWidth * 0.65, 3, 'F');
        pdf.setFillColor(...brandBlue);
        pdf.rect(pageWidth * 0.65, 0, pageWidth * 0.25, 3, 'F');
        pdf.setFillColor(...successColor);
        pdf.rect(pageWidth * 0.9, 0, pageWidth * 0.1, 3, 'F');

        pdf.setFont(fontName, 'bold');
        pdf.setFontSize(13);
        pdf.setTextColor(...titleColor);
        pdf.text('LoanWolf Amortization Statement', marginX, headerTop + 9);

        pdf.setFont(fontName, 'normal');
        pdf.setFontSize(8);
        pdf.setTextColor(...labelColor);
        pdf.text(
          `Borrower: ${currentUser?.name || '-'}  ·  Loan: ${loanName} (${loanTypeLabel})`,
          marginX,
          headerTop + 23
        );
        pdf.text(`Generated: ${generatedLabel}`, pageWidth - marginX, headerTop + 9, {
          align: 'right',
        });
        pdf.text(`All Amounts in ${currencyCode}`, pageWidth - marginX, headerTop + 23, {
          align: 'right',
        });

        pdf.setDrawColor(...lineColor);
        pdf.setLineWidth(0.75);
        pdf.line(marginX, headerBottomY, pageWidth - marginX, headerBottomY);

        pdf.setFontSize(8);
        pdf.setTextColor(...mutedColor);
        pdf.line(marginX, footerY - 10, pageWidth - marginX, footerY - 10);
        pdf.text(`Currency: ${currencyCode}  ·  ${methodLabel}`, marginX, footerY);
        pdf.text(`Page ${pageNo} of ${totalPages}`, pageWidth - marginX, footerY, {
          align: 'right',
        });
      };

      const ensurePageSpace = (requiredHeight) => {
        if (cursorY + requiredHeight <= footerY - 22) return;
        pdf.addPage();
        cursorY = contentTop;
      };

      // Sanction & Loan Terms Strip (cool slate card + deep navy left accent)
      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.75);
      pdf.roundedRect(marginX, cursorY, contentWidth, 40, 4, 4, 'FD');
      pdf.setFillColor(...titleColor);
      pdf.rect(marginX, cursorY + 4, 3, 32, 'F');

      const stripCols = [marginX + 12, marginX + 194, marginX + 372];
      const topStrip = [
        ['Loan Amount:', formatPdfAmount(scheduleData.loan?.principal || 0)],
        ['Interest Rate:', `${Number(scheduleData.loan?.annualInterestRate || 0).toFixed(2)}% p.a.`],
        ['Sanction Term:', `${Number(scheduleData.loan?.termMonths || 0).toLocaleString()} months`],
      ];
      const bottomStrip = [
        ['Start Date:', formatDate(scheduleData.loan?.startDate)],
        ['Initial EMI:', formatPdfAmount(sPdf.initialEmi || 0)],
        [
          sPdf.emiRecastCount > 0 ? 'Recast EMI:' : 'Monthly EMI:',
          sPdf.emiRecastCount > 0
            ? `${formatPdfAmount(sPdf.finalRegularEmi || 0)} (-${formatPdfAmount(sPdf.totalEmiReduction || 0)}/mo)`
            : formatPdfAmount(sPdf.currentEmi || 0),
        ],
      ];

      [topStrip, bottomStrip].forEach((rowItems, rIdx) => {
        const y = cursorY + (rIdx === 0 ? 15 : 30);
        rowItems.forEach(([lbl, val], cIdx) => {
          const x = stripCols[cIdx];
          pdf.setFont(fontName, 'normal');
          pdf.setFontSize(8);
          pdf.setTextColor(...labelColor);
          pdf.text(lbl, x, y);
          const lblWidth = pdf.getTextWidth(lbl);
          pdf.setFont(fontName, 'bold');
          pdf.setTextColor(...titleColor);
          pdf.text(val, x + lblWidth + 5, y);
        });
      });
      cursorY += 52;

      // 6-Card Hero KPI Grid (matching the on-screen 2x3 layout with subtle fintech accents)
      const drawKpiGrid = (items) => {
        const gap = 9;
        const cols = 3;
        const cardWidth = (contentWidth - gap * (cols - 1)) / cols;
        const cardHeight = 48;

        items.forEach((item, index) => {
          const col = index % cols;
          const row = Math.floor(index / cols);
          const x = marginX + col * (cardWidth + gap);
          const y = cursorY + row * (cardHeight + gap);

          const [bgR, bgG, bgB] = item.bg || [248, 250, 252];
          const [bdR, bdG, bdB] = item.border || [203, 213, 225];
          const [acR, acG, acB] = item.accentBar || [100, 116, 139];

          pdf.setFillColor(bgR, bgG, bgB);
          pdf.setDrawColor(bdR, bdG, bdB);
          pdf.setLineWidth(0.75);
          pdf.roundedRect(x, y, cardWidth, cardHeight, 4, 4, 'FD');

          // Crisp 2.5pt left color bar inside card
          pdf.setFillColor(acR, acG, acB);
          pdf.rect(x, y + 5, 2.5, cardHeight - 10, 'F');

          pdf.setFont(fontName, 'normal');
          pdf.setFontSize(7.4);
          pdf.setTextColor(...labelColor);
          pdf.text(item.label, x + 10, y + 13.5);

          pdf.setFont(fontName, 'bold');
          pdf.setFontSize(10.8);
          pdf.setTextColor(...(item.valueColor || titleColor));
          pdf.text(item.value, x + 10, y + 29);

          if (item.sub) {
            pdf.setFont(fontName, 'normal');
            pdf.setFontSize(6.9);
            pdf.setTextColor(...mutedColor);
            pdf.text(item.sub, x + 10, y + 41);
          }
        });

        cursorY += Math.ceil(items.length / cols) * (cardHeight + gap) + 5;
      };

      const pdfActualOutstanding =
        typeof sPdf.actualOutstandingBalance === 'number'
          ? sPdf.actualOutstandingBalance
          : sPdf.remainingBalance;
      const completedExtraPdf = Number(sPdf.completedExtraPayments ?? sPdf.totalExtraPayments ?? 0);
      const plannedExtraPdf = Number(sPdf.plannedExtraPayments ?? 0);
      const interestSavedPdf = cPdf ? Number(cPdf.interestSaved || 0) : 0;
      const monthsSavedPdf = cPdf ? Number(cPdf.monthsSaved || 0) : 0;
      const interestPctPdf =
        sPdf.totalPaid > 0 ? ((sPdf.totalInterest / sPdf.totalPaid) * 100).toFixed(1) : '0.0';
      const emiSourcePdf = sPdf.emiSource === 'CONTRACTUAL' ? 'Bank EMI' : 'Auto';

      drawKpiGrid([
        {
          label: 'Balance Left Today',
          value: formatPdfAmount(pdfActualOutstanding),
          accentBar: brandBlue,
          bg: [248, 250, 252],
          border: [191, 219, 254],
          sub:
            plannedExtraPdf > 0
              ? `Prepaid: ${formatPdfAmount(completedExtraPdf)} · Planned: ${formatPdfAmount(plannedExtraPdf)}`
              : completedExtraPdf > 0
                ? `Prepaid: ${formatPdfAmount(completedExtraPdf)}`
                : `End balance: ${formatPdfAmount(sPdf.remainingBalance)}`,
        },
        {
          label: 'Monthly EMI',
          value: formatPdfAmount(sPdf.currentEmi || 0),
          accentBar: brandIndigo,
          bg: [248, 250, 252],
          border: [203, 213, 225],
          sub:
            sPdf.emiRecastCount > 0 && sPdf.finalRegularEmi < sPdf.currentEmi
              ? `Drops to ${formatPdfAmount(sPdf.finalRegularEmi)}/mo later`
              : sPdf.emiRecastCount > 0 && sPdf.totalEmiReduction > 0
                ? `Reduced by ${formatPdfAmount(sPdf.totalEmiReduction)}/mo`
                : `${emiSourcePdf} · ${methodLabel}`,
        },
        {
          label: 'Loan Ends On',
          value: sPdf.payoffDate ? formatDate(sPdf.payoffDate) : 'Not finished in term',
          accentBar: brandTeal,
          bg: [248, 250, 252],
          border: [203, 213, 225],
          sub: `${scheduleData.schedule.length.toLocaleString()} months${
            monthsSavedPdf > 0 ? ` · ${monthsSavedPdf} mos earlier` : ''
          }`,
        },
        {
          label: 'Total Interest',
          value: formatPdfAmount(sPdf.totalInterest),
          accentBar: brandAmber,
          bg: [255, 251, 235],
          border: [253, 230, 138],
          sub: `${interestPctPdf}% of total you pay`,
        },
        {
          label: cPdf && interestSavedPdf < 0 ? 'Extra Interest' : 'Interest Saved',
          value: cPdf
            ? formatPdfAmount(Math.abs(interestSavedPdf))
            : formatPdfAmount(sPdf.totalExtraPayments || 0),
          accentBar: cPdf && interestSavedPdf < 0 ? brandAmber : successColor,
          valueColor: cPdf && interestSavedPdf < 0 ? brandAmber : successColor,
          bg: cPdf && interestSavedPdf < 0 ? [255, 251, 235] : [236, 253, 245],
          border: cPdf && interestSavedPdf < 0 ? [253, 230, 138] : [134, 239, 172],
          sub:
            bPdf && cPdf
              ? `Down from ${formatPdfAmount(bPdf.totalInterest)} (-${
                  bPdf.totalInterest > 0
                    ? ((Math.abs(interestSavedPdf) / bPdf.totalInterest) * 100).toFixed(1)
                    : '0.0'
                }%)`
              : 'Baseline unavailable',
        },
        {
          label: "Total You'll Pay",
          value: formatPdfAmount(sPdf.totalPaid),
          accentBar: titleColor,
          bg: [248, 250, 252],
          border: [203, 213, 225],
          sub:
            sPdf.totalExtraPayments > 0
              ? `Prin ${formatPdfAmount(sPdf.totalPrincipalPaid)} + Prepay ${formatPdfAmount(sPdf.totalExtraPayments)}`
              : 'Loan + Interest',
        },
      ]);

      // Clean 3-Column Comparison vs Original Plan Strip (spacious & color-coded)
      if (bPdf && cPdf) {
        pdf.setFillColor(248, 250, 252);
        pdf.setDrawColor(203, 213, 225);
        pdf.setLineWidth(0.75);
        pdf.roundedRect(marginX, cursorY, contentWidth, 42, 4, 4, 'FD');

        // Col 1: Original Plan
        const col1X = marginX + 12;
        const col2X = marginX + 190;
        const col3X = marginX + 368;
        const col3W = contentWidth - 368 - 4;

        // Vertical dividers
        pdf.setDrawColor(226, 232, 240);
        pdf.line(col2X - 10, cursorY + 7, col2X - 10, cursorY + 35);

        // Right emerald highlight panel inside Col 3
        pdf.setFillColor(236, 253, 245);
        pdf.setDrawColor(167, 243, 208);
        pdf.roundedRect(col3X, cursorY + 4, col3W, 34, 3, 3, 'FD');

        pdf.setFont(fontName, 'bold');
        pdf.setFontSize(6.8);
        pdf.setTextColor(...mutedColor);
        pdf.text('ORIGINAL PLAN', col1X, cursorY + 13);

        pdf.setFont(fontName, 'normal');
        pdf.setFontSize(7.6);
        pdf.setTextColor(...labelColor);
        pdf.text(`Interest: ${formatPdfAmount(bPdf.totalInterest)}`, col1X, cursorY + 24);
        pdf.text(
          `Total: ${formatPdfAmount(bPdf.totalPaid)} · ${formatDate(bPdf.payoffDate)}`,
          col1X,
          cursorY + 34
        );

        pdf.setFont(fontName, 'bold');
        pdf.setFontSize(6.8);
        pdf.setTextColor(...brandBlue);
        pdf.text('YOUR UPDATED PLAN', col2X, cursorY + 13);

        pdf.setFont(fontName, 'normal');
        pdf.setFontSize(7.6);
        pdf.setTextColor(...titleColor);
        pdf.text(`Interest: ${formatPdfAmount(sPdf.totalInterest)}`, col2X, cursorY + 24);
        pdf.text(
          `Total: ${formatPdfAmount(sPdf.totalPaid)} · ${formatDate(sPdf.payoffDate)}`,
          col2X,
          cursorY + 34
        );

        pdf.setFont(fontName, 'bold');
        pdf.setFontSize(6.8);
        pdf.setTextColor(...successColor);
        pdf.text('NET IMPACT', col3X + 8, cursorY + 13);

        pdf.setFontSize(8);
        pdf.text(
          `Saved ${formatPdfAmount(Math.max(0, interestSavedPdf))}`,
          col3X + 8,
          cursorY + 24
        );
        pdf.setFont(fontName, 'normal');
        pdf.setFontSize(7.2);
        const recastTxt =
          (sPdf.totalEmiReduction || 0) > 0
            ? ` · -${formatPdfAmount(sPdf.totalEmiReduction)}/mo`
            : '';
        pdf.text(
          `${Math.max(0, monthsSavedPdf)} mos earlier${recastTxt}`,
          col3X + 8,
          cursorY + 34
        );

        cursorY += 58;
      }

      // Table Header & Legend (generous spacing above table)
      ensurePageSpace(36);
      pdf.setFont(fontName, 'bold');
      pdf.setFontSize(11);
      pdf.setTextColor(...titleColor);
      pdf.text('Amortisation Schedule', marginX, cursorY);

      pdf.setFont(fontName, 'normal');
      pdf.setFontSize(7.5);
      const legendItems = [
        { label: 'Past (Amrt)', color: [148, 163, 184] },
        { label: 'Current Month (Now)', color: brandAmber },
        { label: 'Upcoming (Proj)', color: titleColor },
      ];
      let legendCursorX = pageWidth - marginX;
      for (let idx = legendItems.length - 1; idx >= 0; idx -= 1) {
        const item = legendItems[idx];
        const textWidth = pdf.getTextWidth(item.label);
        legendCursorX -= textWidth;
        pdf.setTextColor(...labelColor);
        pdf.text(item.label, legendCursorX, cursorY);
        legendCursorX -= 7;
        pdf.setFillColor(...item.color);
        pdf.circle(legendCursorX, cursorY - 2.3, 2.2, 'F');
        legendCursorX -= 13;
      }
      cursorY += 8;

      const exportNow = new Date();
      const rowStatuses = scheduleData.schedule.map((row, idx) => {
        const isCurrentPeriod =
          new Date(row.fromDate) <= exportNow && new Date(row.toDate) > exportNow;
        const isPastAmrt = row.tranType === 'Amrt' && !isCurrentPeriod;
        const typeLabel = isCurrentPeriod ? 'Now' : isPastAmrt ? 'Amrt' : 'Proj';
        const prevRate = idx > 0 ? Number(scheduleData.schedule[idx - 1].rateAnnualPct) : Number(row.rateAnnualPct);
        const rateDelta = Number(row.rateAnnualPct) - prevRate;
        return { isCurrentPeriod, isPastAmrt, typeLabel, rateDelta };
      });

      const tableBody = scheduleData.schedule.map((row, idx) => {
        let displayEmi = row.emi ?? row.emiFixed;
        if (
          row.closingBalance <= 0.01 &&
          Math.abs(Number(row.principalComponent || 0) + Number(row.interest || 0) - Number(displayEmi || 0)) > 1
        ) {
          displayEmi = Number(row.principalComponent || 0) + Number(row.interest || 0);
        }
        return [
          row.period,
          rowStatuses[idx].typeLabel,
          formatDate(row.fromDate),
          formatDate(row.toDate),
          formatPdfAmount(row.openingBalance, false),
          formatPdfAmount(row.extraPayment, false),
          `${Number(row.rateAnnualPct || 0).toFixed(2)}%`,
          formatPdfAmount(displayEmi, false),
          formatPdfAmount(row.interest, false),
          formatPdfAmount(row.principalComponent, false),
          formatPdfAmount(row.closingBalance, false),
        ];
      });

      autoTable(pdf, {
        startY: cursorY,
        margin: { left: marginX, right: marginX, top: contentTop, bottom: 30 },
        head: [[
          'No.',
          'Type',
          'From\nDate',
          'To\nDate',
          `Opening\n(${currencyCode})`,
          `Prepay\n(${currencyCode})`,
          'ROI',
          `EMI\n(${currencyCode})`,
          `Interest\n(${currencyCode})`,
          `Principal\n(${currencyCode})`,
          `Closing\n(${currencyCode})`,
        ]],
        body: tableBody,
        didParseCell: (data) => {
          if (data.section === 'body') {
            const originalRow = scheduleData.schedule[data.row.index];
            const status = rowStatuses[data.row.index];

            if (status?.isCurrentPeriod) {
              data.cell.styles.fillColor = [254, 249, 195];
              data.cell.styles.textColor = [15, 23, 42];
              data.cell.styles.fontStyle = 'bold';
              if (data.column.index === 1) {
                data.cell.styles.textColor = [180, 83, 9];
              }
            } else {
              if (status?.isPastAmrt) {
                data.cell.styles.textColor = [100, 116, 139];
              }
              if (originalRow?.recastTriggered) {
                data.cell.styles.fillColor = [236, 253, 245];
              } else if (originalRow && originalRow.extraPayment > 0) {
                data.cell.styles.fillColor = [241, 245, 249];
              }
            }

            // Highlight prepayments (> 0) in emerald bold
            if (data.column.index === 5 && originalRow && originalRow.extraPayment > 0) {
              data.cell.styles.textColor = successColor;
              data.cell.styles.fontStyle = 'bold';
            }
            // Highlight ROI shifts cleanly (blue cut, amber hike)
            if (data.column.index === 6 && Math.abs(status?.rateDelta || 0) > 0.001) {
              data.cell.styles.textColor = status.rateDelta < 0 ? brandBlue : brandAmber;
              data.cell.styles.fontStyle = 'bold';
            }
            // Final zero closing balance in emerald bold
            if (data.column.index === 10 && originalRow && originalRow.closingBalance <= 0.01) {
              data.cell.styles.textColor = successColor;
              data.cell.styles.fontStyle = 'bold';
            }
          }
        },
        didDrawCell: (data) => {
          if (data.section === 'body' && data.column.index === 0) {
            const status = rowStatuses[data.row.index];
            if (status?.isCurrentPeriod) {
              pdf.setFillColor(...brandAmber);
              pdf.rect(data.cell.x, data.cell.y, 2.4, data.cell.height, 'F');
            }
          }
        },
        theme: 'grid',
        styles: {
          font: fontName,
          fontSize: 7.1,
          cellPadding: { top: 2.3, right: 3, bottom: 2.3, left: 3 },
          textColor: titleColor,
          lineColor,
          lineWidth: 0.45,
          overflow: 'hidden',
          valign: 'middle',
          halign: 'center',
        },
        headStyles: {
          font: fontName,
          fontSize: 6.8,
          cellPadding: { top: 3.5, right: 2.5, bottom: 3.5, left: 2.5 },
          fillColor: [15, 23, 42],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          halign: 'center',
        },
        bodyStyles: {
          font: fontName,
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252],
        },
        columnStyles: {
          0: { halign: 'center', cellWidth: 23 },
          1: { halign: 'center', cellWidth: 28 },
          2: { halign: 'center', cellWidth: 51 },
          3: { halign: 'center', cellWidth: 51 },
          4: { halign: 'right', cellWidth: 64 },
          5: { halign: 'right', cellWidth: 56 },
          6: { halign: 'center', cellWidth: 34 },
          7: { halign: 'right', cellWidth: 54 },
          8: { halign: 'right', cellWidth: 54 },
          9: { halign: 'right', cellWidth: 54 },
          10: { halign: 'right', cellWidth: 70 },
        },
        rowPageBreak: 'avoid',
      });

      // Totals Summary Footer & Legend Notes
      cursorY = (pdf.lastAutoTable?.finalY || cursorY) + 12;
      ensurePageSpace(74);

      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.75);
      pdf.roundedRect(marginX, cursorY, contentWidth, 26, 3, 3, 'FD');
      pdf.setFillColor(...titleColor);
      pdf.rect(marginX, cursorY + 3, 3, 20, 'F');

      pdf.setFont(fontName, 'bold');
      pdf.setFontSize(7.8);
      pdf.setTextColor(...titleColor);
      pdf.text('TOTALS', marginX + 10, cursorY + 15.5);

      pdf.setFont(fontName, 'bold');
      pdf.setFontSize(7.2);
      pdf.text(
        `Prin: ${formatPdfAmount(sPdf.totalPrincipalPaid)}  ·  Prepay: ${formatPdfAmount(sPdf.totalExtraPayments)}  ·  Interest: ${formatPdfAmount(sPdf.totalInterest)}  ·  Total Paid: ${formatPdfAmount(sPdf.totalPaid)}  ·  Closing: ${formatPdfAmount(sPdf.remainingBalance)}`,
        pageWidth - marginX - 8,
        cursorY + 15.5,
        { align: 'right' }
      );
      cursorY += 38;

      pdf.setFont(fontName, 'normal');
      pdf.setFontSize(7.2);
      pdf.setTextColor(...mutedColor);
      pdf.text(
        'Legend:  Amrt = Past Completed Period   ·   Now = Active Current Month   ·   Proj = Future Projected Period',
        marginX,
        cursorY
      );
      cursorY += 11;
      pdf.text(
        'Note: Future projections assume current ROI, EMI, and planned events remain unchanged. Computer-generated statement via LoanWolf.',
        marginX,
        cursorY
      );

      const totalPages = pdf.getNumberOfPages();
      for (let pageNo = 1; pageNo <= totalPages; pageNo += 1) {
        pdf.setPage(pageNo);
        drawPageChrome(pageNo, totalPages);
      }

      pdf.save(fileName);
      showToast({
        type: 'success',
        title: 'PDF exported',
        subtitle: fileName,
      });
    } catch (err) {
      console.error('Failed to export schedule', err);
      setError('Failed to generate professional PDF. Please try again.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleUpdateProfile = async (data) => {
    try {
      const res = await fetch(withBase('/api/auth/profile'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        credentials: 'include',
      });
      if (!res.ok) {
        throw new Error('Failed to update profile');
      }
      const updatedUser = await res.json();
      setCurrentUser(updatedUser);
      // Wait a moment then go back
      setTimeout(() => navigate('/dashboard'), 1000);
    } catch (e) {
      throw e;
    }
  };

  const currentLoan = loans.find((l) => l._id === selectedLoanId) || null;

  const renderScheduleTableHeader = () => (
    <>
      {floatingScheduleHeader.columnWidths.length === SCHEDULE_TABLE_COLUMNS.length && (
        <colgroup>
          {floatingScheduleHeader.columnWidths.map((width, index) => (
            <col key={SCHEDULE_TABLE_COLUMNS[index]} style={{ width: `${width}px` }} />
          ))}
        </colgroup>
      )}
      <thead>
        <tr ref={scheduleHeaderRowRef}>
          {SCHEDULE_TABLE_COLUMNS.map((label) => (
            <th key={label}>{label}</th>
          ))}
        </tr>
      </thead>
    </>
  );

  const buildPrincipalSeries = () => {
    if (!scheduleData) return { current: [], baseline: [] };
    const current = scheduleData.schedule.map((row) => ({
      x: row.period,
      y: row.closingBalance,
    }));
    const baseline = (scheduleData.baselineSchedule || []).map((row) => ({
      x: row.period,
      y: row.closingBalance,
    }));
    return { current, baseline };
  };

  const buildYearlyBreakdown = () => {
    if (!scheduleData) return [];
    const byYear = new Map();
    scheduleData.schedule.forEach((row) => {
      const d = new Date(row.toDate || row.fromDate);
      const year = d.getFullYear();
      const existing = byYear.get(year) || { year, interest: 0, principal: 0 };
      existing.interest += row.interest;
      existing.principal += row.principalComponent;
      byYear.set(year, existing);
    });
    return Array.from(byYear.values()).sort((a, b) => a.year - b.year);
  };

  const renderPrincipalChart = () => {
    const { current, baseline } = buildPrincipalSeries();
    if (!current.length && !baseline.length) return null;
    const allPoints = [...current, ...baseline];
    if (!allPoints.length) return null;
    const minX = 1;
    const maxX = Math.max(...allPoints.map((p) => p.x));
    const minY = 0;
    const maxY = Math.max(...allPoints.map((p) => p.y)) || 1;
    const width = 100;
    const height = 40;
    const scaleX = (x) => ((x - minX) / (maxX - minX || 1)) * width;
    const scaleY = (y) => height - (y - minY) / (maxY - minY || 1) * height;

    const toPath = (series) =>
      series
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${scaleX(p.x).toFixed(2)} ${scaleY(p.y).toFixed(2)}`)
        .join(' ');

    const handleMove = (e) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const relX = Math.max(0, Math.min(1, px / (rect.width || 1)));
      const targetX = minX + relX * (maxX - minX || 1);
      const pickNearest = (series) =>
        series.reduce(
          (best, p) => {
            const dist = Math.abs(p.x - targetX);
            return dist < best.dist ? { dist, point: p } : best;
          },
          { dist: Infinity, point: null }
        ).point;
      const curPoint = pickNearest(current);
      const basePoint = pickNearest(baseline);
      if (!curPoint && !basePoint) {
        setPrincipalHover(null);
        return;
      }
      setPrincipalHover({
        xPct: relX * 100,
        period: curPoint?.x || basePoint?.x,
        currentBalance: curPoint ? curPoint.y : null,
        originalBalance: basePoint ? basePoint.y : null,
      });
    };

    const handleLeave = () => {
      setPrincipalHover(null);
    };

    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="chart-svg"
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
      >
        {baseline.length > 0 && (
          <path d={toPath(baseline)} fill="none" stroke="rgba(255, 0, 0, 0.9)" strokeWidth="1.2" />
        )}
        {current.length > 0 && (
          <path d={toPath(current)} fill="none" stroke="#22c55e" strokeWidth="1.5" />
        )}
      </svg>
    );
  };

  const renderYearlyChart = () => {
    const data = buildYearlyBreakdown();
    if (!data.length) return null;
    const maxTotal = Math.max(...data.map((d) => d.interest + d.principal)) || 1;
    const barWidth = 100 / Math.max(data.length * 1.4, 1);

    return (
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="chart-svg">
        {data.map((d, index) => {
          const x = index * barWidth * 1.4 + barWidth * 0.2;
          const principalHeight = (d.principal / maxTotal) * 36;
          const interestHeight = (d.interest / maxTotal) * 36;
          const principalY = 38 - principalHeight;
          const interestY = principalY - interestHeight;
          const centerPct = ((x + barWidth / 2) / 100) * 100;
          return (
            <g
              key={d.year}
              onMouseEnter={() =>
                setYearlyHover({
                  xPct: centerPct,
                  year: d.year,
                  interest: d.interest,
                  principal: d.principal,
                })
              }
              onMouseLeave={() => setYearlyHover(null)}
            >
              <rect
                x={x}
                y={principalY}
                width={barWidth}
                height={principalHeight}
                rx="0.8"
                ry="0.8"
                fill="#22c55e"
              />
              <rect
                x={x}
                y={interestY}
                width={barWidth}
                height={interestHeight}
                rx="0.8"
                ry="0.8"
                fill="rgba(255, 0, 0, 0.9)"
              />
            </g>
          );
        })}
      </svg>
    );
  };

  const fetchScenarios = async (loanId = selectedLoanId) => {
    if (!loanId) return;
    setLoadingScenarios(true);
    try {
      const res = await fetch(withBase(`/api/loans/${loanId}/scenarios`), { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load scenarios');
      const data = await res.json();
      setScenarios(data.scenarios || []);
      setScenariosBaseline({ vanilla: data.vanilla, current: data.current });
    } catch (err) {
      console.error(err);
      setError(err.message);
    } finally {
      setLoadingScenarios(false);
    }
  };

  const submitSaveScenario = async (e) => {
    e.preventDefault();
    if (!selectedLoanId) {
      setError('Select a loan first');
      return;
    }
    if (!scenarioForm.lumpSumAmount || !scenarioForm.lumpSumDate) {
      setError('Provide lump sum amount and date');
      return;
    }
    setError('');
    try {
      const isEdit = !!editingScenarioId;
      const url = isEdit
        ? `/api/loans/${selectedLoanId}/scenarios/${editingScenarioId}`
        : `/api/loans/${selectedLoanId}/scenarios`;
      
      const res = await fetch(withBase(url), {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scenarioForm),
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to save scenario');
      }

      const savedName = scenarioForm.name;
      const savedAmount = scenarioForm.lumpSumAmount;
      setScenarioForm({
        name: '',
        lumpSumAmount: '',
        lumpSumDate: '',
        impactMode: 'REDUCE_TENURE',
      });
      setEditingScenarioId(null);
      await fetchScenarios(selectedLoanId);
      showToast({
        type: 'success',
        title: isEdit ? 'Scenario updated' : 'Scenario saved',
        subtitle: savedName || formatMoney(savedAmount),
      });
    } catch (err) {
      console.error(err);
      setError(err.message);
    }
  };

  const handleDeleteScenario = (scenarioId) => {
    const targetScenario = scenarios.find((sc) => sc._id === scenarioId);
    setConfirmDialog({
      title: 'Delete scenario?',
      detail: targetScenario
        ? `${targetScenario.name} · ${formatMoney(targetScenario.lumpSumAmount)}`
        : '',
      message: 'This what-if scenario will be removed from your comparison table.',
      confirmLabel: 'Delete scenario',
      onConfirm: async () => {
        const res = await fetch(withBase(`/api/loans/${selectedLoanId}/scenarios/${scenarioId}`), {
          method: 'DELETE',
          credentials: 'include',
        });
        if (!res.ok) throw new Error('Failed to delete scenario');
        await fetchScenarios(selectedLoanId);
        showToast({
          type: 'success',
          title: 'Scenario deleted',
          subtitle: targetScenario?.name || '',
        });
      },
    });
  };

  const handleDeleteLoan = (loanId) => {
    const targetLoan = loans.find((l) => l._id === loanId);
    setConfirmDialog({
      title: 'Delete loan?',
      detail: targetLoan
        ? `${targetLoan.name} · ${formatMoney(targetLoan.principal)}`
        : '',
      message:
        'This permanently deletes the loan along with its events, scenarios, and schedule history.',
      confirmLabel: 'Delete loan',
      onConfirm: async () => {
        const res = await fetch(withBase(`/api/loans/${loanId}`), {
          method: 'DELETE',
          credentials: 'include',
        });
        if (!res.ok) throw new Error('Failed to delete loan');

        const remainingLoans = loans.filter((l) => l._id !== loanId);
        setLoans(remainingLoans);

        if (selectedLoanId === loanId) {
          setEvents([]);
          if (remainingLoans.length > 0) {
            setSelectedLoanId(remainingLoans[0]._id);
          } else {
            setSelectedLoanId(null);
            setScheduleData(null);
          }
        }

        fetchDashboard();
        showToast({
          type: 'success',
          title: 'Loan deleted',
          subtitle: targetLoan?.name || '',
        });
      },
    });
  };

  const handleDeleteEvent = (eventId) => {
    const targetEvent = events.find((ev) => ev._id === eventId);
    const eventDetail = targetEvent
      ? targetEvent.type === 'EXTRA_PAYMENT'
        ? `Extra payment · ${formatMoney(targetEvent.amount)} on ${formatDate(targetEvent.date)}`
        : `Rate change · ${targetEvent.newAnnualInterestRate}% p.a. on ${formatDate(targetEvent.date)}`
      : '';
    setConfirmDialog({
      title: 'Delete event?',
      detail: eventDetail,
      message: 'Removing this event will immediately recalculate your amortization schedule.',
      confirmLabel: 'Delete event',
      onConfirm: async () => {
        const res = await fetch(withBase(`/api/loans/${selectedLoanId}/events/${eventId}`), {
          method: 'DELETE',
          credentials: 'include',
        });
        if (!res.ok) throw new Error('Failed to delete event');

        await fetchLoanDetails(selectedLoanId);
        await loadSchedule(selectedLoanId);
        await fetchScenarios(selectedLoanId);
        showToast({
          type: 'success',
          title: 'Event deleted',
          subtitle: eventDetail,
        });
      },
    });
  };

  const handleSaveEvent = async (updatedEvent) => {
    try {
      const payload = {
        type: updatedEvent.type,
        date: updatedEvent.date,
        amount: updatedEvent.type === 'EXTRA_PAYMENT' ? Number(updatedEvent.amount) : undefined,
        impactMode:
          updatedEvent.type === 'EXTRA_PAYMENT'
            ? updatedEvent.impactMode || 'REDUCE_TENURE'
            : undefined,
        newAnnualInterestRate: updatedEvent.type === 'RATE_CHANGE' ? Number(updatedEvent.newAnnualInterestRate) : undefined,
      };

      const res = await fetch(withBase(`/api/loans/${selectedLoanId}/events/${updatedEvent._id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to update event');
      }

      setEditingEvent(null);
      await fetchLoanDetails(selectedLoanId);
      await loadSchedule(selectedLoanId);
      await fetchScenarios(selectedLoanId);
      showToast({
        type: 'success',
        title: 'Event updated',
        subtitle:
          payload.type === 'EXTRA_PAYMENT'
            ? `${formatMoney(payload.amount)} on ${formatDate(payload.date)}`
            : `${payload.newAnnualInterestRate}% p.a. on ${formatDate(payload.date)}`,
      });
    } catch (err) {
      console.error(err);
      setError(err.message);
    }
  };

  const runAdvisor = async () => {
    if (!selectedLoanId) {
      setError('Select a loan first to get advice');
      return;
    }

    const body = {};
    if (advisorMode === 'extra') {
      const val = Number(advisorExtra);
      if (!Number.isFinite(val) || val <= 0) {
        setError('Enter a positive yearly extra amount.');
        return;
      }
      body.extraPerYear = val;
      body.paymentMonth = advisorPaymentMonth;
      body.paymentDay = advisorPaymentDay;
      body.impactMode = advisorImpactMode;
    } else {
      if (!advisorTargetDate) {
        setError('Pick a target payoff date.');
        return;
      }
      body.targetPayoffDate = advisorTargetDate;
      body.paymentMonth = advisorPaymentMonth;
      body.paymentDay = advisorPaymentDay;
    }

    setError('');
    setRunningAdvice(true);
    try {
      const res = await fetch(withBase(`/api/loans/${selectedLoanId}/advice`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to generate advice');
      }
      const data = await res.json();
      setAdvisorResult(data);
    } catch (e) {
      console.error(e);
      setError(e.message);
    } finally {
      setRunningAdvice(false);
    }
  };

  const renderScheduleSkeleton = () => (
    <div className="schedule-skeleton" aria-busy="true" aria-label="Loading amortization schedule">
      <div className="kpi-hero-grid">
        {[0, 1, 2, 3, 4, 5].map((idx) => (
          <div
            key={idx}
            className={`kpi-hero-card skeleton-card${idx === 4 ? ' kpi-hero-card-emerald' : ''}`}
          >
            <div className="kpi-hero-header">
              <span className="skeleton-block skeleton-label" />
              {idx !== 5 && <span className="skeleton-block skeleton-pill" />}
            </div>
            <div className="skeleton-block skeleton-value" />
            {idx === 3 ? (
              <div className="skeleton-block skeleton-bar" />
            ) : (
              <div className="skeleton-block skeleton-sub" />
            )}
          </div>
        ))}
      </div>

      <div className="charts-row">
        <div className="chart-card skeleton-card">
          <div className="chart-card-header">
            <div style={{ flex: 1 }}>
              <div className="skeleton-block skeleton-chart-title" />
              <div className="skeleton-block skeleton-chart-sub" />
            </div>
            <div className="chart-legend">
              <span className="skeleton-block skeleton-legend-chip" />
              <span className="skeleton-block skeleton-legend-chip" />
            </div>
          </div>
          <div className="chart-card-body skeleton-chart-canvas">
            <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="chart-svg skeleton-chart-svg" aria-hidden="true">
              <line x1="0" y1="10" x2="100" y2="10" className="skeleton-grid-line" />
              <line x1="0" y1="22" x2="100" y2="22" className="skeleton-grid-line" />
              <line x1="0" y1="34" x2="100" y2="34" className="skeleton-grid-line" />
              <path d="M 2 6 Q 48 16 98 37" className="skeleton-curve-ghost" />
              <path d="M 2 6 Q 38 22 72 37" className="skeleton-curve-accent" />
            </svg>
          </div>
        </div>

        <div className="chart-card skeleton-card">
          <div className="chart-card-header">
            <div style={{ flex: 1 }}>
              <div className="skeleton-block skeleton-chart-title" />
              <div className="skeleton-block skeleton-chart-sub" />
            </div>
            <div className="chart-legend">
              <span className="skeleton-block skeleton-legend-chip" />
              <span className="skeleton-block skeleton-legend-chip" />
            </div>
          </div>
          <div className="chart-card-body skeleton-chart-canvas">
            <div className="skeleton-bars-silhouette" aria-hidden="true">
              {[76, 82, 74, 68, 62, 55, 48, 40, 31, 20].map((pct, i) => (
                <div key={i} className="skeleton-block skeleton-bar-col" style={{ height: `${pct}%` }} />
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="schedule-toolbar">
        <div className="schedule-legend">
          <span className="skeleton-block skeleton-legend-chip" />
          <span className="skeleton-block skeleton-legend-chip" />
          <span className="skeleton-block skeleton-legend-chip" />
        </div>
        <span className="skeleton-block skeleton-pill" style={{ width: '132px', height: '24px' }} />
      </div>

      <div className="skeleton-table-box">
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <div key={row} className="skeleton-table-row">
            <span className="skeleton-block skeleton-cell-xs" />
            <span className="skeleton-block skeleton-cell-sm" />
            <span className="skeleton-block skeleton-cell-sm" />
            <span className="skeleton-block skeleton-cell-md" />
            <span className="skeleton-block skeleton-cell-sm" />
            <span className="skeleton-block skeleton-cell-md" />
            <span className="skeleton-block skeleton-cell-md" />
          </div>
        ))}
      </div>
    </div>
  );

  const renderAdvisorSkeleton = () => (
    <div className="advisor-summary advisor-skeleton" aria-busy="true" aria-label="Calculating payoff advice">
      <div className="skeleton-block skeleton-advisor-title" />
      <div className="skeleton-block skeleton-advisor-line" />
      <div className="skeleton-block skeleton-advisor-line skeleton-advisor-line-short" />
      <div className="advisor-summary-grid" style={{ marginTop: '0.85rem' }}>
        {[0, 1, 2].map((idx) => (
          <div key={idx} className="skeleton-card">
            <span className="skeleton-block skeleton-label" style={{ width: '68%' }} />
            <div className="skeleton-block skeleton-advisor-metric" />
          </div>
        ))}
      </div>
      <div className="skeleton-block skeleton-advisor-line" style={{ marginTop: '0.5rem', width: '78%' }} />
      <div className="skeleton-block skeleton-advisor-line" style={{ width: '62%' }} />
    </div>
  );

  if (authChecking) {
    return <LoadingSpinner />;
  }

  const hideBg = location.pathname.startsWith('/dashboard') || location.pathname.startsWith('/profile');

  return (
    <>
      {!hideBg && <div className="global-bg"></div>}
      {toasts.length > 0 && (
        <div className="toast-viewport" aria-live="polite" aria-atomic="false">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`glass-toast glass-toast-${toast.type}${toast.exiting ? ' glass-toast-exit' : ''}`}
              role={toast.type === 'error' ? 'alert' : 'status'}
              onMouseEnter={() => {
                const entry = toastTimersRef.current.get(toast.id);
                if (entry?.dismissTimer) {
                  window.clearTimeout(entry.dismissTimer);
                }
              }}
              onMouseLeave={() => {
                if (!toast.exiting) {
                  scheduleToastRemoval(toast.id, 1800);
                }
              }}
            >
              <span className="glass-toast-icon" aria-hidden="true">
                {toast.type === 'error' ? (
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <line x1="12" y1="8" x2="12" y2="12" />
                    <line x1="12" y1="16" x2="12.01" y2="16" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </span>
              <div className="glass-toast-body">
                <div className="glass-toast-title">{toast.title}</div>
                {toast.subtitle && <div className="glass-toast-subtitle">{toast.subtitle}</div>}
              </div>
              <button
                type="button"
                className="glass-toast-close"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
              >
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
              <span
                className="glass-toast-progress"
                style={{ '--toast-duration': `${toast.duration}ms` }}
                aria-hidden="true"
              />
            </div>
          ))}
        </div>
      )}
      <Routes>
        <Route path="/" element={
        !currentUser ? <HomePage /> : <Navigate to="/dashboard" replace />
      } />
      
      <Route path="/learnloans" element={
        <LoanEducation />
      } />

      <Route path="/login" element={
        !currentUser ? (
          <AuthLayout mode="login" onModeChange={(mode) => {
            setAuthMode(mode);
            setAuthError('');
            navigate(`/${mode === 'register' ? 'register' : 'login'}`);
          }} error={authError}>
            <LoginForm
              values={authForm}
              onChange={handleAuthInputChange}
              onSubmit={submitAuth}
              isSubmitting={authSubmitting}
              waitLevel={authWaitLevel}
            />
          </AuthLayout>
        ) : <Navigate to="/dashboard" replace />
      } />

      <Route path="/support" element={<SupportPage />} />

      <Route path="/register" element={
        !currentUser ? (
          <AuthLayout mode="register" onModeChange={(mode) => {
            setAuthMode(mode);
            setAuthError('');
            navigate(`/${mode === 'register' ? 'register' : 'login'}`);
          }} error={authError}>
            <RegisterForm
              values={authForm}
              onChange={handleAuthInputChange}
              onSubmit={submitAuth}
              onCurrencyChange={handleAuthCurrencyChange}
              isSubmitting={authSubmitting}
              waitLevel={authWaitLevel}
            />
          </AuthLayout>
        ) : <Navigate to="/dashboard" replace />
      } />

      <Route path="/profile" element={
        currentUser ? (
          <ProfileSettings
            user={currentUser}
            onUpdateProfile={handleUpdateProfile}
            onBack={() => navigate('/dashboard')}
            dashboardData={dashboardData}
          />
        ) : <Navigate to="/login" replace />
      } />

      <Route path="/dashboard" element={
        currentUser ? renderDashboard() : <Navigate to="/login" replace />
      } />

      <Route path="*" element={<Navigate to={currentUser ? "/dashboard" : "/"} replace />} />
    </Routes>
    </>
  );

  function renderDashboard() {
    return (
    <>
      <div
        aria-hidden="true"
        style={{
          position: 'fixed',
          top: '60px',
          left: 0,
          width: '100vw',
          height: '360px',
          zIndex: 0,
          pointerEvents: 'none',
          background:
            'linear-gradient(180deg, rgba(0, 43, 123, 0.4) 0%, rgba(0, 40, 109, 0.3) 28%, rgba(0, 21, 75, 0.2) 60%, rgba(3, 0, 48, 0.1) 82%, rgb(0, 0, 0.05) 100%)',
          filter: 'saturate(0.1)',
        }}
      />
    <div className="app" style={{ position: 'relative', zIndex: 1 }}>
      <header className="site-header animate-blur-in">
        <div className="site-header-inner">
          <div className="site-brand">
            <img src="/logo main.png" alt="LOANWOLF" className="site-brand-logo" />
          </div>
          <div className="desktop-nav">
            <nav className="site-nav">
              <a href="#dashboard" className="site-nav-link">
                Dashboard
              </a>
              <a href="#schedule" className="site-nav-link">
                Schedule
              </a>
              <a href="#scenarios" className="site-nav-link">
                Scenarios
              </a>
              <a href="#advisor" className="site-nav-link">
                Advisor
              </a>
            </nav>
            <div className="site-header-user">
              <span className="site-header-user-name" onClick={() => navigate('/profile')} style={{ cursor: 'pointer' }}>
                {currentUser.name}
              </span>
              <button
                type="button"
                className="secondary-btn site-header-settings"
                onClick={() => navigate('/profile')}
                title="Profile Settings"
                style={{ marginRight: '0.5rem', padding: '0.4rem' }}
              >
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16.5" height="16.5" fill="none" stroke="#000000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 1 }}><path d="m14.305 19.53l.923-.382m0-2.296l-.923-.383m2.547-1.241l-.383-.923m.383 6.467l-.383.924m2.679-6.468l.383-.923m-.001 7.391l-.382-.924M2 21a8 8 0 0 1 10.434-7.62m8.338 3.472l.924-.383m-.924 2.679l.924.383"/><circle cx="10" cy="8" r="5"/><circle cx="18" cy="18" r="3"/></svg>             
              </button>
              <button type="button" className="secondary-btn site-header-logout" style={{background:'linear-gradient(180deg, #d90000ff 0%, #ff0000ff 100%)', color:'white', height:'30.8px'}} onClick={handleLogout}>
                Log out
              </button>
            </div>
          </div>

          <div className="mobile-actions" style={{ gap: '0.2rem', alignItems: 'center' }}>
            <button
                type="button"
                className="secondary-btn site-header-settings mobile-settings-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  navigate('/profile');
                }}
                title="Settings"
                style={{ padding: '0.4rem', border: 'none', boxShadow:'none', background: 'transparent'}}
              >
             <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16.5" height="16.5" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 1 }}><path d="m14.305 19.53l.923-.382m0-2.296l-.923-.383m2.547-1.241l-.383-.923m.383 6.467l-.383.924m2.679-6.468l.383-.923m-.001 7.391l-.382-.924M2 21a8 8 0 0 1 10.434-7.62m8.338 3.472l.924-.383m-.924 2.679l.924.383"/><circle cx="10" cy="8" r="5"/><circle cx="18" cy="18" r="3"/></svg>  
            </button>
            <div
              className="mobile-nav-toggle"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Toggle menu"
            >
              <div className={`hamburger ${mobileMenuOpen ? 'open' : ''}`}>
                <span></span>
                <span></span>
                <span></span>
              </div>
            </div>
          </div>
        </div>

        <div className={`mobile-menu-overlay ${mobileMenuOpen ? 'open' : ''}`}>
          <nav className="site-nav">
            <a href="#dashboard" className="site-nav-link" onClick={() => setMobileMenuOpen(false)}>
              Dashboard
            </a>
            <a href="#schedule" className="site-nav-link" onClick={() => setMobileMenuOpen(false)}>
              Schedule
            </a>
            <a href="#scenarios" className="site-nav-link" onClick={() => setMobileMenuOpen(false)}>
              Scenarios
            </a>
            <a href="#advisor" className="site-nav-link" onClick={() => setMobileMenuOpen(false)}>
              Advisor
            </a>
          </nav>
          <div className="site-header-user">
            <span className="site-header-user-name">{currentUser.name}</span>
            <button
              type="button"
              className="secondary-btn site-header-logout"
              style={{background:'linear-gradient(180deg, #d90000ff 0%, #ff0000ff 100%)', color:'white'}}
              onClick={() => {
                handleLogout();
                setMobileMenuOpen(false);
              }}
            >
              Log out
            </button>
          </div>
        </div>
      </header>

      <main className="layout animate-blur-in delay-100" id="dashboard">
        <section className="panel create-loan-panel">
          <h2>{editingLoanId ? 'Edit Loan' : 'Create Loan'}</h2>
          <form className="form" onSubmit={editingLoanId ? submitUpdateLoan : submitLoan}>
            <div className="form-row">
              <label>Loan name</label>
              <input
                name="name"
                value={loanForm.name}
                onChange={handleLoanInputChange}
                placeholder="e.g. Home loan"
                required
              />
            </div>
            <div className="form-row">
              <label>Loan type</label>
              <div className="dropdown" ref={loanTypeMenuRef}>
                <button
                  type="button"
                  className="dropdown-trigger"
                  onClick={() => setLoanTypeMenuOpen((open) => !open)}
                  aria-expanded={loanTypeMenuOpen}
                >
                  <span>
                    {LOAN_TYPE_OPTIONS.find((type) => type.value === loanForm.loanType)?.label ||
                      'Select loan type'}
                  </span>
                  <span className="dropdown-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </span>
                </button>
                {loanTypeMenuOpen && (
                  <div className="dropdown-menu no-scrollbar-menu">
                    <div className="dropdown-label">Loan Type</div>
                    {LOAN_TYPE_OPTIONS.map((type, idx) => (
                      <button
                        key={type.value}
                        type="button"
                        className={`dropdown-item${loanForm.loanType === type.value ? ' dropdown-item-active' : ''}`}
                        style={{ '--item-index': idx }}
                        onClick={() => {
                          setLoanForm((prev) => ({ ...prev, loanType: type.value }));
                          setLoanTypeMenuOpen(false);
                        }}
                      >
                        <div className="dropdown-item-main">{type.label}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="form-row">
              <label>Loan Amount</label>
              <input
                type="number"
                name="principal"
                value={loanForm.principal}
                onChange={handleLoanInputChange}
                min="0"
                step="0.01"
                placeholder='e.g. 5,00,000'
                required
              />
            </div>
            <div className="form-row">
              <label>Annual interest Rate(%)</label>
              <input
                type="number"
                name="annualInterestRate"
                value={loanForm.annualInterestRate}
                onChange={handleLoanInputChange}
                min="0"
                step="0.01"
                placeholder='e.g. 7.5'
                required
              />
            </div>
            <div className="form-row">
              <label>Loan Term (months)</label>
              <input
                type="number"
                name="termMonths"
                value={loanForm.termMonths}
                onChange={handleLoanInputChange}
                min="1"
                step="1"
                placeholder='e.g. 180'
                required
              />
            </div>
            <div className="form-row">
              <label>Start date</label>
              <input
                type="date"
                name="startDate"
                value={loanForm.startDate}
                onChange={handleLoanInputChange}
                required
              />
            </div>
            <div className="form-row">
              <label>Actual / Contractual EMI (optional)</label>
              <input
                type="number"
                name="contractualEmi"
                value={loanForm.contractualEmi}
                onChange={handleLoanInputChange}
                min="1"
                step="0.01"
                placeholder="Leave blank to auto-calculate"
              />
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.25rem' }}>
              <button type="submit" className="secondary-btn" style={{ width: '100%', height: '36px' }}>
                {editingLoanId ? 'Update loan' : 'Save loan'}
              </button>
              {editingLoanId && (
                <button type="button" className="primary-btn" style={{ height: '36px' }} onClick={cancelEditLoan}>
                  Cancel
                </button>
              )}
            </div>
          </form>
        </section>

        <section className="panel">
          <h2>Loans</h2>
          {loans.length === 0 ? (
            <p className="muted">No loans yet. Create one on the left.</p>
          ) : (
            <>
              <div className="dropdown" ref={loanMenuRef}>
                <button
                  type="button"
                  className="dropdown-trigger"
                  onClick={() => setLoanMenuOpen((open) => !open)}
                  aria-expanded={loanMenuOpen}
                >
                  <span>
                    {currentLoan
                      ? `${currentLoan.name} — ${formatMoney(
                        currentLoan.principal
                      )} @ ${currentLoan.annualInterestRate}% (${currentLoan.termMonths}m, ${currentLoan.loanType || 'HOME'})`
                      : 'Select a loan'}
                  </span>
                  <span className="dropdown-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </span>
                </button>
                {loanMenuOpen && (
                  <div className="dropdown-menu no-scrollbar-menu">
                    <div className="dropdown-label">Loans</div>
                    {loans.map((loan, idx) => (
                      <button
                        key={loan._id}
                        type="button"
                        className={`dropdown-item${loan._id === selectedLoanId ? ' dropdown-item-active' : ''
                          }`}
                        style={{ '--item-index': idx }}
                        onClick={() => {
                          setSelectedLoanId(loan._id);
                          setLoanMenuOpen(false);
                        }}
                      >
                        <div className="dropdown-item-main">{loan.name}</div>
                        <div className="dropdown-item-sub">
                          {formatMoney(loan.principal)} · {loan.annualInterestRate}% ·{' '}
                          {loan.termMonths}m · {loan.loanType || 'HOME'}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {currentLoan && (
                <div className="loan-summary">
                  <p>
                    <strong>Principal:</strong> {formatMoney(currentLoan.principal)}
                  </p>
                  <p>
                    <strong>Rate:</strong> {currentLoan.annualInterestRate}% p.a.
                  </p>
                  <p>
                    <strong>Term:</strong> {currentLoan.termMonths} months
                  </p>
                  <p>
                    <strong>Type:</strong> {currentLoan.loanType || 'HOME'}
                  </p>
                  <p>
                    <strong>Start:</strong> {formatDate(currentLoan.startDate)}
                  </p>
                  <p>
                    <strong>{currentLoan.contractualEmi ? 'Bank EMI:' : 'EMI:'}</strong>{' '}
                    {currentLoan.contractualEmi
                      ? formatMoney(currentLoan.contractualEmi)
                      : scheduleData?.summary?.currentEmi
                        ? formatMoney(scheduleData.summary.currentEmi)
                        : 'Auto'}
                  </p>
                  <div className="loan-actions" style={{ gridColumn: 'span 2', justifyContent: 'flex-start' }}>
                    <button
                      type="button"
                      className="action-btn action-btn-labeled"
                      onClick={() => startEditLoan(currentLoan)}
                      title="Edit Loan"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/></svg>
                      <span>Edit Loan</span>
                    </button>
                    <button
                      type="button"
                      className="action-btn action-btn-labeled delete"
                      onClick={() => handleDeleteLoan(currentLoan._id)}
                      title="Delete Loan"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path fill="none" d="M10 11v6m4-6v6m5-11v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                      <span>Delete Loan</span>
                    </button>
                  </div>
                </div>
              )}

              <h3>Add event</h3>
              <form className="form" onSubmit={submitEvent}>
                <div className="form-row">
                  <label>Type</label>
                  <div className="dropdown" ref={eventTypeMenuRef}>
                    <button
                      type="button"
                      className="dropdown-trigger"
                      onClick={() => setEventTypeMenuOpen((open) => !open)}
                      aria-expanded={eventTypeMenuOpen}
                    >
                      <span>
                        {eventForm.type === 'EXTRA_PAYMENT'
                          ? 'Extra Principal Payment'
                          : 'Interest Rate Change'}
                      </span>
                      <span className="dropdown-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
                          <path d="M6 9l6 6 6-6" />
                        </svg>
                      </span>
                    </button>
                    {eventTypeMenuOpen && (
                      <div className="dropdown-menu no-scrollbar-menu">
                        <div className="dropdown-label">Event type</div>
                        <button
                          type="button"
                          className={`dropdown-item${eventForm.type === 'EXTRA_PAYMENT' ? ' dropdown-item-active' : ''
                            }`}
                          style={{ '--item-index': 0 }}
                          onClick={() => {
                            setEventForm((prev) => ({ ...prev, type: 'EXTRA_PAYMENT' }));
                            setEventTypeMenuOpen(false);
                          }}
                        >
                          Extra Principal Payment
                        </button>
                        <button
                          type="button"
                          className={`dropdown-item${eventForm.type === 'RATE_CHANGE' ? ' dropdown-item-active' : ''
                            }`}
                          style={{ '--item-index': 1 }}
                          onClick={() => {
                            setEventForm((prev) => ({ ...prev, type: 'RATE_CHANGE' }));
                            setEventTypeMenuOpen(false);
                          }}
                        >
                          Interest Rate Change
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="form-row">
                  <label>Date</label>
                  <input
                    type="date"
                    name="date"
                    value={eventForm.date}
                    onChange={handleEventInputChange}
                    required
                  />
                </div>
                {eventForm.type === 'EXTRA_PAYMENT' && (
                  <>
                    <div className="form-row">
                      <label>Extra payment (₹)</label>
                      <input
                        type="number"
                        name="amount"
                        value={eventForm.amount}
                        onChange={handleEventInputChange}
                        min="0"
                        step="0.01"
                        placeholder="e.g. 2,00,000"
                        required
                      />
                    </div>

                    <div className="form-row">
                      <label>Prepayment impact (choose one)</label>
                      <div className="impact-mode-toggle" role="radiogroup" aria-label="Prepayment impact mode">
                        <button
                          type="button"
                          role="radio"
                          aria-checked={eventForm.impactMode === 'REDUCE_TENURE'}
                          className={`impact-mode-btn${eventForm.impactMode === 'REDUCE_TENURE' ? ' active' : ''}`}
                          onClick={() => setEventForm((prev) => ({ ...prev, impactMode: 'REDUCE_TENURE' }))}
                        >
                          <strong>Reduce Tenure</strong>
                          <span>Keep EMI same · Max interest saved</span>
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={eventForm.impactMode === 'REDUCE_EMI'}
                          className={`impact-mode-btn${eventForm.impactMode === 'REDUCE_EMI' ? ' active' : ''}`}
                          onClick={() => setEventForm((prev) => ({ ...prev, impactMode: 'REDUCE_EMI' }))}
                        >
                          <strong>Reduce EMI</strong>
                          <span>Keep tenure same · Lower monthly EMI</span>
                        </button>
                      </div>
                    </div>

                    {(eventCompareLoading || eventCompare) && (
                      <div className="prepay-compare-strip">
                        {eventCompareLoading && !eventCompare ? (
                          <div className="prepay-compare-loading">Simulating Reduce Tenure vs Reduce EMI…</div>
                        ) : (
                          eventCompare && (
                            <>
                              <div className="prepay-compare-grid">
                                <div
                                  className={`prepay-compare-col${eventForm.impactMode === 'REDUCE_TENURE' ? ' selected' : ''}`}
                                  onClick={() => setEventForm((prev) => ({ ...prev, impactMode: 'REDUCE_TENURE' }))}
                                >
                                  <span className="prepay-compare-label">Reduce Tenure</span>
                                  <strong>{formatMoney(Math.max(0, eventCompare.reduceTenure.interestSaved))} saved</strong>
                                  <small>
                                    Cuts {Math.max(0, eventCompare.reduceTenure.monthsSaved)} EMIs · EMI stays {formatMoney(eventCompare.reduceTenure.emi)}
                                  </small>
                                </div>
                                <div
                                  className={`prepay-compare-col${eventForm.impactMode === 'REDUCE_EMI' ? ' selected' : ''}`}
                                  onClick={() => setEventForm((prev) => ({ ...prev, impactMode: 'REDUCE_EMI' }))}
                                >
                                  <span className="prepay-compare-label">Reduce EMI</span>
                                  <strong>-{formatMoney(eventCompare.reduceEmi.monthlyEmiSaved)}/mo</strong>
                                  <small>
                                    New EMI {formatMoney(eventCompare.reduceEmi.newEmi)} · Saves {formatMoney(Math.max(0, eventCompare.reduceEmi.interestSaved))} int.
                                  </small>
                                </div>
                              </div>
                              {eventCompare.tradeoff.extraInterestCostOfReducingEmi > 0 && (
                                <div className="prepay-compare-footnote">
                                  Reducing EMI frees {formatMoney(eventCompare.tradeoff.monthlyCashflowGained)}/mo immediately, at an extra {formatMoney(eventCompare.tradeoff.extraInterestCostOfReducingEmi)} lifetime interest vs cutting tenure.
                                </div>
                              )}
                            </>
                          )
                        )}
                      </div>
                    )}
                  </>
                )}
                {eventForm.type === 'RATE_CHANGE' && (
                  <div className="form-row">
                    <label>New annual rate (%)</label>
                    <input
                      type="number"
                      name="newAnnualInterestRate"
                      value={eventForm.newAnnualInterestRate}
                      onChange={handleEventInputChange}
                      min="0"
                      step="0.01"
                      placeholder='e.g. 8.5'
                      required
                    />
                  </div>
                )}
                <button type="submit" className="secondary-btn" style={{ height: '36px', marginTop: '0.25rem' }}>
                  Save event
                </button>
              </form>

              <h3>Events</h3>
              {events.length === 0 ? (
                <p className="muted">No events for this loan yet.</p>
              ) : (
                <div className="table-wrapper" style={{ marginBottom: '0.3rem' }}>
                  <table className="table events-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Type</th>
                        <th>Amount / Rate</th>
                        <th className="events-actions-cell">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {events.map((ev) => {
                        const resolvedStatus =
                          ev.status ||
                          (new Date(ev.date) <= new Date() ? 'COMPLETED' : 'PLANNED');
                        const statusClass =
                          resolvedStatus === 'COMPLETED'
                            ? 'status-pill-completed'
                            : resolvedStatus === 'CANCELLED'
                              ? 'status-pill-cancelled'
                              : 'status-pill-planned';
                        return (
                        <tr key={ev._id}>
                          <td>
                            <div className="event-date-cell">
                              <span>{formatDate(ev.date)}</span>
                              <span className={`impact-pill ${statusClass}`}>
                                {resolvedStatus === 'COMPLETED'
                                  ? 'Completed'
                                  : resolvedStatus === 'CANCELLED'
                                    ? 'Cancelled'
                                    : 'Planned'}
                              </span>
                            </div>
                          </td>
                          <td>
                            {ev.type === 'EXTRA_PAYMENT' ? (
                              <div className="event-type-cell">
                                <span>Extra payment</span>
                                <span
                                  className={`impact-pill ${
                                    ev.impactMode === 'REDUCE_EMI' ? 'impact-pill-emi' : 'impact-pill-tenure'
                                  }`}
                                >
                                  {ev.impactMode === 'REDUCE_EMI' ? 'Reduce EMI' : 'Reduce Tenure'}
                                </span>
                              </div>
                            ) : (
                              'Rate change'
                            )}
                          </td>
                          <td>
                            {ev.type === 'EXTRA_PAYMENT' && ev.amount != null
                              ? `${formatMoney(ev.amount)}`
                              : ev.newAnnualInterestRate != null
                                ? `${ev.newAnnualInterestRate}%`
                                : '-'}
                          </td>
                          <td className="events-actions-cell">
                            <div className="action-btn-group events-action-btn-group">
                              <button className="action-btn edit" onClick={() => setEditingEvent(ev)} title="Edit Event">
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z"/></svg>
                              </button>
                              <button className="action-btn delete" onClick={() => handleDeleteEvent(ev._id)} title="Delete Event">
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path fill="none" d="M10 11v6m4-6v6m5-11v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                              </button>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      </main>

      <section className="panel panel-full" id="schedule" ref={scheduleSectionRef}>
        <div className="panel-header">
          <h2>Amortization schedule</h2>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <button
              type="button"
              className="secondary-btn"
              onClick={exportScheduleAsPdf}
              disabled={!scheduleData || loadingSchedule || exportingPdf}
            >
              {exportingPdf ? 'Exporting PDF...' : 'Export as PDF'}
            </button>
          </div>
        </div>
        {loadingSchedule ? (
          renderScheduleSkeleton()
        ) : !scheduleData ? (
          <p className="muted">Select a loan to see detailed cashflows.</p>
        ) : (
          <>
            {floatingScheduleHeader.visible && (
              <div
                className="amortization-floating-header"
                style={{
                  top: `${floatingScheduleHeader.top}px`,
                  left: `${floatingScheduleHeader.left}px`,
                  width: `${floatingScheduleHeader.width}px`,
                }}
              >
                <table
                  className="table amortization-floating-header-table"
                  style={{
                    width: `${Math.max(
                      floatingScheduleHeader.tableWidth,
                      floatingScheduleHeader.width
                    )}px`,
                    transform: `translateX(-${floatingScheduleHeader.scrollLeft}px)`,
                  }}
                  aria-hidden="true"
                >
                  {floatingScheduleHeader.columnWidths.length === SCHEDULE_TABLE_COLUMNS.length && (
                    <colgroup>
                      {floatingScheduleHeader.columnWidths.map((width, index) => (
                        <col key={SCHEDULE_TABLE_COLUMNS[index]} style={{ width: `${width}px` }} />
                      ))}
                    </colgroup>
                  )}
                  <thead>
                    <tr>
                      {SCHEDULE_TABLE_COLUMNS.map((label) => (
                        <th key={label}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                </table>
              </div>
            )}
            {(() => {
              const s = scheduleData.summary;
              const b = scheduleData.baselineSummary;
              const c = scheduleData.comparison;
              const actualOutstanding =
                typeof s.actualOutstandingBalance === 'number'
                  ? s.actualOutstandingBalance
                  : s.remainingBalance;
              const completedExtra = Number(s.completedExtraPayments ?? s.totalExtraPayments ?? 0);
              const plannedExtra = Number(s.plannedExtraPayments ?? 0);
              const interestSaved = c ? Number(c.interestSaved || 0) : 0;
              const monthsSaved = c ? Number(c.monthsSaved || 0) : 0;
              const interestPct =
                s.totalPaid > 0 ? ((s.totalInterest / s.totalPaid) * 100).toFixed(1) : '0.0';
              const emiSourceLabel =
                s.emiSource === 'CONTRACTUAL' ? 'Bank EMI' : 'Auto';
              const methodLabel =
                s.interestCalculationMethod === 'DAILY_365'
                  ? 'Daily interest mode'
                  : 'Same every month';

              return (
                <div className="kpi-hero-grid">
                  <div className="kpi-hero-card">
                    <div className="kpi-hero-header">
                      <h4>Balance Left Today</h4>
                      {actualOutstanding <= 0.01 ? (
                        <span className="kpi-pill kpi-pill-emerald">Paid Off</span>
                      ) : (
                        <span className="kpi-pill kpi-pill-neutral">Ongoing</span>
                      )}
                    </div>
                    <p className="kpi-hero-value">{formatMoney(actualOutstanding)}</p>
                    <div className="kpi-hero-sub">
                      {plannedExtra > 0
                        ? `Prepaid: ${formatMoney(completedExtra)} · Planned: ${formatMoney(plannedExtra)}`
                        : completedExtra > 0
                          ? `Prepaid: ${formatMoney(completedExtra)}`
                          : `End balance: ${formatMoney(s.remainingBalance)}`}
                    </div>
                  </div>

                  <div className="kpi-hero-card">
                    <div className="kpi-hero-header">
                      <h4>Monthly EMI</h4>
                      <span className="kpi-pill kpi-pill-neutral">{emiSourceLabel}</span>
                    </div>
                    <p className="kpi-hero-value">{formatMoney(s.currentEmi)}</p>
                    <div className="kpi-hero-sub">
                      {s.emiRecastCount > 0 && s.finalRegularEmi < s.currentEmi
                        ? `Drops to ${formatMoney(s.finalRegularEmi)}/mo later`
                        : s.emiRecastCount > 0 && s.totalEmiReduction > 0
                          ? `Reduced by ${formatMoney(s.totalEmiReduction)}/mo`
                          : methodLabel}
                    </div>
                  </div>

                  <div className="kpi-hero-card">
                    <div className="kpi-hero-header">
                      <h4>Loan Ends On</h4>
                      {c && monthsSaved > 0 && (
                        <span className="kpi-pill kpi-pill-emerald">
                          {monthsSaved.toLocaleString()} {monthsSaved === 1 ? 'month' : 'months'} earlier
                        </span>
                      )}
                      {c && monthsSaved < 0 && (
                        <span className="kpi-pill kpi-pill-amber">
                          +{Math.abs(monthsSaved).toLocaleString()} {Math.abs(monthsSaved) === 1 ? 'month' : 'months'} longer
                        </span>
                      )}
                    </div>
                    <p className="kpi-hero-value">
                      {s.payoffDate ? formatDate(s.payoffDate) : 'Not finished in term'}
                    </p>
                    <div className="kpi-hero-sub">
                      {scheduleData.schedule.length.toLocaleString()}{' '}
                      {scheduleData.schedule.length === 1 ? 'month' : 'months'} total
                      {b?.payoffDate && monthsSaved !== 0
                        ? ` · Was ${formatDate(b.payoffDate)}`
                        : ''}
                    </div>
                  </div>

                  <div className="kpi-hero-card">
                    <div className="kpi-hero-header">
                      <h4>Total Interest</h4>
                      <span className="kpi-pill kpi-pill-neutral">{interestPct}% of total</span>
                    </div>
                    <p className="kpi-hero-value">{formatMoney(s.totalInterest)}</p>
                    <div className="kpi-interest-bar" aria-hidden="true">
                      <div
                        className="kpi-interest-bar-fill"
                        style={{ width: `${Math.min(100, Math.max(0, Number(interestPct)))}%` }}
                      />
                    </div>
                  </div>

                  <div
                    className={`kpi-hero-card ${
                      b && c
                        ? interestSaved >= 0
                          ? 'kpi-hero-card-emerald'
                          : 'kpi-hero-card-amber'
                        : ''
                    }`}
                  >
                    <div className="kpi-hero-header">
                      <h4>{interestSaved < 0 ? 'Extra Interest' : 'Interest Saved'}</h4>
                      {b && c && interestSaved > 0 && b.totalInterest > 0 && (
                        <span className="kpi-pill kpi-pill-emerald">
                          -{((interestSaved / b.totalInterest) * 100).toFixed(1)}%
                        </span>
                      )}
                    </div>
                    <p
                      className={`kpi-hero-value ${
                        b && c
                          ? interestSaved >= 0
                            ? 'kpi-value-emerald'
                            : 'kpi-value-amber'
                          : ''
                      }`}
                    >
                      {b && c ? formatMoney(Math.abs(interestSaved)) : formatMoney(0)}
                    </p>
                    <div className="kpi-hero-sub">
                      {b
                        ? interestSaved >= 0
                          ? `Down from ${formatMoney(b.totalInterest)} to ${formatMoney(s.totalInterest)}`
                          : `Up from ${formatMoney(b.totalInterest)} to ${formatMoney(s.totalInterest)}`
                        : 'Original plan comparison unavailable'}
                    </div>
                  </div>

                  <div className="kpi-hero-card">
                    <div className="kpi-hero-header">
                      <h4>Total You&apos;ll Pay</h4>
                    </div>
                    <p className="kpi-hero-value">{formatMoney(s.totalPaid)}</p>
                    <div className="kpi-hero-sub">
                      {s.totalExtraPayments > 0
                        ? `${formatMoney(s.totalPrincipalPaid)} via EMI + ${formatMoney(s.totalExtraPayments)} prepay`
                        : `${formatMoney(s.totalPrincipalPaid)} loan + ${formatMoney(s.totalInterest)} interest`}
                    </div>
                  </div>
                </div>
              );
            })()}

            {scheduleData.summary.emiRecastCount > 0 && (
              <div className="emi-recast-banner">
                <div className="emi-recast-stat">
                  <span>Initial EMI</span>
                  <strong>{formatMoney(scheduleData.summary.initialEmi)}</strong>
                </div>
                <div className="emi-recast-stat">
                  <span>Recast EMI</span>
                  <strong>{formatMoney(scheduleData.summary.finalRegularEmi)}</strong>
                </div>
                <div className="emi-recast-stat emi-recast-stat-highlight">
                  <span>Monthly Relief</span>
                  <strong>-{formatMoney(scheduleData.summary.totalEmiReduction)}/mo</strong>
                </div>
                <div className="emi-recast-stat">
                  <span>Recasts Applied</span>
                  <strong>{scheduleData.summary.emiRecastCount}</strong>
                </div>
              </div>
            )}

            <div className="charts-row">
              <div className="chart-card">
                <div className="chart-card-header">
                  <div>
                    <div className="chart-card-title">Remaining principal over time</div>
                    <div className="chart-card-subtitle">
                      Original plan vs with your prepayments
                    </div>
                  </div>
                  <div className="chart-legend">
                    <span className="chart-legend-item">
                      <span
                        className="chart-legend-swatch"
                        style={{ backgroundColor: '#22c55e' }}
                      />
                      <span>With prepayments</span>
                    </span>
                    <span className="chart-legend-item">
                      <span
                        className="chart-legend-swatch"
                        style={{ backgroundColor: 'rgba(255, 0, 0, 0.9)' }}
                      />
                      <span>Original</span>
                    </span>
                  </div>
                </div>
                <div className="chart-card-body">
                  {renderPrincipalChart()}
                  {principalHover && (
                    <div
                      className="chart-tooltip"
                      style={{ left: `${principalHover.xPct}%` }}
                    >
                      <div className="chart-tooltip-title">
                        Month {principalHover.period}
                      </div>
                      {principalHover.currentBalance != null && (
                        <div className="chart-tooltip-row">
                          <span
                            className="chart-tooltip-dot"
                            style={{ backgroundColor: '#22c55e' }}
                          />
                          <span>With prepay: {formatMoney(principalHover.currentBalance)}</span>
                        </div>
                      )}
                      {principalHover.originalBalance != null && (
                        <div className="chart-tooltip-row">
                          <span
                            className="chart-tooltip-dot"
                            style={{ backgroundColor: 'rgba(255, 0, 0, 0.9)' }}
                          />
                          <span>Original: {formatMoney(principalHover.originalBalance)}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="chart-card">
                <div className="chart-card-header">
                  <div>
                    <div className="chart-card-title">Interest vs principal per year</div>
                    <div className="chart-card-subtitle">
                      See where interest dominates and where principal catches up
                    </div>
                  </div>
                  <div className="chart-legend">
                    <span className="chart-legend-item">
                      <span
                        className="chart-legend-swatch"
                        style={{ backgroundColor: 'rgba(255, 0, 0, 0.9)' }}
                      />
                      <span>Interest</span>
                    </span>
                    <span className="chart-legend-item">
                      <span
                        className="chart-legend-swatch"
                        style={{ backgroundColor: '#22c55e' }}
                      />
                      <span>Principal</span>
                    </span>
                  </div>
                </div>
                <div className="chart-card-body">
                  {renderYearlyChart()}
                  {yearlyHover && (
                    <div
                      className="chart-tooltip"
                      style={{ left: `${yearlyHover.xPct}%` }}
                    >
                      <div className="chart-tooltip-title">{yearlyHover.year}</div>
                      <div className="chart-tooltip-row">
                        <span
                          className="chart-tooltip-dot"
                          style={{ backgroundColor: 'rgba(255, 0, 0, 0.9)' }}
                        />
                        <span>Interest: {formatMoney(yearlyHover.interest)}</span>
                      </div>
                      <div className="chart-tooltip-row">
                        <span
                          className="chart-tooltip-dot"
                          style={{ backgroundColor: '#22c55e' }}
                        />
                        <span>Principal: {formatMoney(yearlyHover.principal)}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {(() => {
              const now = new Date();
              const hasCurrentPeriod = scheduleData.schedule.some(
                (row) => new Date(row.fromDate) <= now && new Date(row.toDate) > now
              );
              const tippingPointRow = scheduleData.schedule.find(
                (row) => row.principalComponent > row.interest
              );
              const tippingPeriod = tippingPointRow ? tippingPointRow.period : null;

              return (
                <>
                  <div className="schedule-toolbar">
                    <div className="schedule-legend" aria-label="Schedule row legend">
                      <span className="schedule-legend-item">
                        <span className="schedule-legend-dot schedule-legend-amrt" />
                        <span>Past (Paid)</span>
                      </span>
                      <span className="schedule-legend-item">
                        <span className="schedule-legend-dot schedule-legend-current" />
                        <span>Current Month</span>
                      </span>
                      <span className="schedule-legend-item">
                        <span className="schedule-legend-dot schedule-legend-proj" />
                        <span>Upcoming</span>
                      </span>
                    </div>
                    {hasCurrentPeriod && (
                      <button
                        type="button"
                        className="schedule-jump-btn"
                        onClick={() =>
                          currentPeriodRowRef.current?.scrollIntoView({
                            behavior: 'smooth',
                            block: 'center',
                          })
                        }
                      >
                        Jump to Current Month
                      </button>
                    )}
                  </div>

                  <div className="table-wrapper amortization-table-wrapper" ref={scheduleTableWrapperRef}>
                    <table className="table" ref={scheduleTableRef}>
                      {renderScheduleTableHeader()}
                      <tbody>
                        {scheduleData.schedule.map((row) => {
                          const isTippingPoint = row.period === tippingPeriod;
                          const isCurrentPeriod =
                            new Date(row.fromDate) <= now && new Date(row.toDate) > now;
                          const isPastAmrt = row.tranType === 'Amrt' && !isCurrentPeriod;
                          const isFutureProj = !isCurrentPeriod && !isPastAmrt;

                          const rowClass = [
                            isCurrentPeriod ? 'schedule-row-current' : '',
                            isPastAmrt ? 'schedule-row-amrt' : '',
                            isFutureProj ? 'schedule-row-proj' : '',
                            isTippingPoint ? 'tipping-point-highlight' : '',
                            row.recastTriggered ? 'recast-row-highlight' : '',
                          ]
                            .filter(Boolean)
                            .join(' ');

                          return (
                            <tr
                              key={row.period}
                              ref={isCurrentPeriod ? currentPeriodRowRef : null}
                              className={rowClass}
                            >
                          <td>
                            <div>{row.period}</div>
                            {isCurrentPeriod && (
                              <span className="table-micro-badge schedule-current-badge">
                                Current
                              </span>
                            )}
                          </td>
                          <td>{formatDate(row.fromDate)}</td>
                          <td>{formatDate(row.toDate)}</td>
                          <td>{formatMoney(row.openingBalance)}</td>
                          <td>
                            <div>{formatMoney(row.extraPayment)}</div>
                            {row.extraPayment > 0 && row.prepaymentImpactMode && (
                              <span
                                className={`table-micro-badge ${
                                  row.prepaymentImpactMode === 'REDUCE_EMI'
                                    ? 'impact-pill-emi'
                                    : 'impact-pill-tenure'
                                }`}
                              >
                                {row.prepaymentImpactMode === 'REDUCE_EMI'
                                  ? 'EMI Cut'
                                  : row.prepaymentImpactMode === 'MIXED'
                                    ? 'Mixed'
                                    : 'Tenure Cut'}
                              </span>
                            )}
                          </td>
                          <td>{row.rateAnnualPct.toFixed(2)}%</td>
                          <td>
                            <div>{formatMoney(row.emi ?? row.emiFixed)}</div>
                            {row.recastTriggered && (
                              <span className="table-micro-badge impact-pill-emi">
                                Next: {formatMoney(row.emiAfterRecast)} (-{formatMoney(row.emiReduction)})
                              </span>
                            )}
                          </td>
                          <td>{formatMoney(row.interest)}</td>
                          <td>{formatMoney(row.principalComponent)}</td>
                          <td>{formatMoney(row.closingBalance)}</td>
                        </tr>
                      );
                    })}
                      </tbody>
                    </table>
                  </div>
                </>
              );
            })()}
          </>
        )}
      </section>

      <section className="panel panel-full scenarios-panel" id="scenarios">
        <div className="scenarios-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <div className="scenarios-title">What-if scenarios</div>
            <div className="scenarios-subtitle">
              Model prepayment strategies and custom lump-sum contributions to evaluate potential interest savings.
            </div>
          </div>
          {selectedLoanId && (
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              {editingScenarioId && (
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => {
                    setEditingScenarioId(null);
                    setScenarioForm({
        name: '',
        lumpSumAmount: '',
        lumpSumDate: '',
        impactMode: 'REDUCE_TENURE',
      });
                  }}
                >
                  Cancel
                </button>
              )}
              <button type="submit" form="scenario-form" className="primary-btn">
                {editingScenarioId ? 'Update Scenario' : 'Save Scenario'}
              </button>
            </div>
          )}
        </div>

        {!selectedLoanId ? (
          <p className="muted">Select a loan above to configure scenarios.</p>
        ) : (
          <div className="scenarios-table-container">
            <div className="scenarios-form-panel">
              <form id="scenario-form" onSubmit={submitSaveScenario} className="scenario-form-grid">
                <div className="form-row">
                  <label>Scenario Name</label>
                  <input
                    type="text"
                    value={scenarioForm.name}
                    onChange={(e) => setScenarioForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="e.g. Diwali Bonus, Annual Increment"
                    required
                  />
                </div>
                <div className="form-row">
                  <label>Hypothetical Prepayment (₹)</label>
                  <input
                    type="number"
                    value={scenarioForm.lumpSumAmount}
                    onChange={(e) => setScenarioForm((prev) => ({ ...prev, lumpSumAmount: e.target.value }))}
                    placeholder="e.g. 1,50,000"
                    min="1"
                    step="0.01"
                    required
                  />
                </div>
                <div className="form-row">
                  <label>Target Prepayment Date</label>
                  <input
                    type="date"
                    value={scenarioForm.lumpSumDate}
                    onChange={(e) => setScenarioForm((prev) => ({ ...prev, lumpSumDate: e.target.value }))}
                    required
                  />
                </div>
                <div className="form-row">
                  <label>Prepayment Strategy</label>
                  <div
                    className="impact-mode-toggle impact-mode-toggle-compact"
                    role="radiogroup"
                    aria-label="Prepayment strategy"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={scenarioForm.impactMode === 'REDUCE_TENURE'}
                      className={`impact-mode-btn${scenarioForm.impactMode === 'REDUCE_TENURE' ? ' active' : ''}`}
                      onClick={() => setScenarioForm((prev) => ({ ...prev, impactMode: 'REDUCE_TENURE' }))}
                    >
                      <strong>Reduce Tenure</strong>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={scenarioForm.impactMode === 'REDUCE_EMI'}
                      className={`impact-mode-btn${scenarioForm.impactMode === 'REDUCE_EMI' ? ' active' : ''}`}
                      onClick={() => setScenarioForm((prev) => ({ ...prev, impactMode: 'REDUCE_EMI' }))}
                    >
                      <strong>Reduce EMI</strong>
                    </button>
                  </div>
                </div>
              </form>
            </div>

            <div className="scenarios-results-panel">
              <div className="table-wrapper">
                <table className="scenarios-premium-table">
                  <thead>
                    <tr>
                      <th>Scenario Name</th>
                      <th>Prepayment Details</th>
                      <th>Total Interest</th>
                      <th>Interest Saved</th>
                      <th>Projected Payoff</th>
                      <th>Tenure / EMI Impact</th>
                      <th style={{ textAlign: 'center' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* 1. Vanilla Baseline Row */}
                    {scenariosBaseline.vanilla && (
                      <tr className="row-vanilla">
                        <td>
                          <strong>Original</strong>
                        </td>
                        <td>-</td>
                        <td>{formatMoney(scenariosBaseline.vanilla.summary.totalInterest)}</td>
                        <td>₹0</td>
                        <td>
                          {scenariosBaseline.vanilla.summary.payoffDate
                            ? formatDate(scenariosBaseline.vanilla.summary.payoffDate)
                            : 'Not fully repaid'}
                        </td>
                        <td>-</td>
                        <td style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.75rem' }}>Locked</td>
                      </tr>
                    )}

                    {/* 2. Current Plan Row */}
                    {scenariosBaseline.current && (
                      <tr className="row-current">
                        <td>
                          <strong>Current Schedule (Active)</strong>
                        </td>
                        <td>-</td>
                        <td>{formatMoney(scenariosBaseline.current.summary.totalInterest)}</td>
                        <td>{formatMoney(Math.max(0, scenariosBaseline.current.comparison.interestSaved))}</td>
                        <td>
                          {scenariosBaseline.current.summary.payoffDate
                            ? formatDate(scenariosBaseline.current.summary.payoffDate)
                            : 'Not fully repaid'}
                        </td>
                        <td>
                          {Math.max(0, scenariosBaseline.current.comparison.monthsSaved) > 0
                            ? `${Math.max(0, scenariosBaseline.current.comparison.monthsSaved)} months saved`
                            : '-'}
                        </td>
                        <td style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.75rem' }}>Locked</td>
                      </tr>
                    )}

                    {/* 3. Saved Custom Scenarios list */}
                    {loadingScenarios && scenarios.length === 0 ? (
                      [0, 1].map((idx) => (
                        <tr key={`sc-skel-${idx}`} aria-hidden="true">
                          <td><span className="skeleton-block skeleton-cell-md" /></td>
                          <td><span className="skeleton-block skeleton-cell-md" /></td>
                          <td><span className="skeleton-block skeleton-cell-sm" /></td>
                          <td><span className="skeleton-block skeleton-cell-sm" /></td>
                          <td><span className="skeleton-block skeleton-cell-sm" /></td>
                          <td><span className="skeleton-block skeleton-cell-sm" /></td>
                          <td><span className="skeleton-block skeleton-cell-xs" /></td>
                        </tr>
                      ))
                    ) : scenarios.length === 0 ? (
                      <tr>
                        <td colSpan="7" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem' }}>
                          No custom scenarios saved yet. Use the form above to add one!
                        </td>
                      </tr>
                    ) : (
                      scenarios.map((sc) => {
                        const isReduceEmi = sc.impactMode === 'REDUCE_EMI';
                        const baseEmi = scenariosBaseline.current?.summary?.finalRegularEmi || sc.summary.initialEmi;
                        const emiDrop = Math.max(0, baseEmi - (sc.summary.finalRegularEmi || baseEmi));

                        return (
                          <tr key={sc._id} className="row-custom">
                            <td>
                              <strong>{sc.name}</strong>
                              <div>
                                <span
                                  className={`impact-pill ${
                                    isReduceEmi ? 'impact-pill-emi' : 'impact-pill-tenure'
                                  }`}
                                >
                                  {isReduceEmi ? 'Reduce EMI' : 'Reduce Tenure'}
                                </span>
                              </div>
                            </td>
                            <td>
                              {formatMoney(sc.lumpSumAmount)} on {formatDate(sc.lumpSumDate)}
                            </td>
                            <td>{formatMoney(sc.summary.totalInterest)}</td>
                            <td>
                              <strong>{formatMoney(Math.max(0, sc.comparison.interestSaved))}</strong>
                            </td>
                            <td>
                              {sc.summary.payoffDate ? formatDate(sc.summary.payoffDate) : 'Not fully repaid'}
                            </td>
                            <td>
                              {isReduceEmi ? (
                                emiDrop > 0 ? (
                                  <div>
                                    <strong>-{formatMoney(emiDrop)}/mo</strong>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                                      New EMI {formatMoney(sc.summary.finalRegularEmi)}
                                    </div>
                                  </div>
                                ) : (
                                  '-'
                                )
                              ) : Math.max(0, sc.comparison.monthsSaved) > 0 ? (
                                `${Math.max(0, sc.comparison.monthsSaved)} months`
                              ) : (
                                '-'
                              )}
                            </td>
                            <td className="events-actions-cell" style={{ display: 'flex', gap: '0.4rem', justifyContent: 'center' }}>
                              <button
                                type="button"
                                className="action-btn edit"
                                onClick={() => {
                                  setEditingScenarioId(sc._id);
                                  setScenarioForm({
                                    name: sc.name,
                                    lumpSumAmount: sc.lumpSumAmount,
                                    lumpSumDate: sc.lumpSumDate ? sc.lumpSumDate.split('T')[0] : '',
                                    impactMode: sc.impactMode || 'REDUCE_TENURE',
                                  });
                                }}
                                title="Edit Scenario"
                              >
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z"/></svg>
                              </button>
                              <button
                                type="button"
                                className="action-btn delete"
                                onClick={() => handleDeleteScenario(sc._id)}
                                title="Delete Scenario"
                              >
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path fill="none" d="M10 11v6m4-6v6m5-11v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="panel panel-full advisor-panel" id="advisor">
        <div className="scenarios-header">
          <div>
            <div className="scenarios-title" style={{marginRight: '0.9rem'}}>Advisor</div>
            
          </div>
          <div className="advisor-mode-toggle" ref={advisorToggleRef}>
            <span
              className="advisor-mode-pill"
              aria-hidden="true"
              style={{
                transform: `translateX(${advisorPillStyle.left}px)`,
                width: `${advisorPillStyle.width}px`,
              }}
            />
            <button
              type="button"
              ref={advisorChatButtonRef}
              className={
                'advisor-mode-button' + (advisorMode === 'chat' ? ' advisor-mode-button-active' : '')
              }
              onClick={() => setAdvisorMode('chat')}
            >
              WolfAI Chat
            </button>
            <button
              type="button"
              ref={advisorExtraButtonRef}
              className={
                'advisor-mode-button' + (advisorMode === 'extra' ? ' advisor-mode-button-active' : '')
              }
              onClick={() => setAdvisorMode('extra')}
            >
              Yearly surplus
            </button>
            <button
              type="button"
              ref={advisorTargetButtonRef}
              className={
                'advisor-mode-button' + (advisorMode === 'target' ? ' advisor-mode-button-active' : '')
              }
              onClick={() => setAdvisorMode('target')}
            >
              Target Date
            </button>
          </div>
        </div>
 
        {!selectedLoanId ? (
          <p className="muted">Please select a loan above to get personalized advice.</p>
        ) : (
          <div className="advisor-grid">
            {advisorMode === 'chat' ? (
              <div style={{gridColumn: '1 / -1'}}>
                 <WolfAIChat
                  currentUser={currentUser}
                  contextData={{
                    currentLoan: currentLoan
                      ? {
                          _id: currentLoan._id,
                          name: currentLoan.name,
                          principal: currentLoan.principal,
                          annualInterestRate: currentLoan.annualInterestRate,
                          termMonths: currentLoan.termMonths,
                          startDate: currentLoan.startDate,
                        }
                      : null,
                    scheduleSummary: scheduleData?.summary ?? null,
                    scheduleComparison: scheduleData?.comparison ?? null,
                    events: events.map((e) => ({
                      date: e.date,
                      type: e.type,
                      amount: e.amount,
                      impactMode: e.impactMode || 'REDUCE_TENURE',
                      newAnnualInterestRate: e.newAnnualInterestRate,
                    })),
                    dashboard: dashboardData
                      ? {
                          totalDebt: dashboardData.totalDebt,
                          totalMonthlyEmi: dashboardData.totalMonthlyEmi,
                          blendedInterestRate: dashboardData.blendedInterestRate,
                          debtFreeDate: dashboardData.debtFreeDate,
                          loanCount: dashboardData.loanCount,
                        }
                      : null,
                  }}
                />
              </div>
            ) : (
            <>
            <div>
              {advisorMode === 'extra' ? (
                <div className="form">
                  <div className="form-row">
                    <label>I can spare (₹ per year)</label>
                    <input
                      type="number"
                      value={advisorExtra}
                      onChange={(e) => setAdvisorExtra(e.target.value)}
                      min="0"
                      step="0.01"
                      placeholder="e.g. 60,000"
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '0.7rem' }}>
                    <div className="form-row" style={{ flex: 1 }}>
                      <label>Payment month</label>
                      <div className="dropdown" ref={paymentMonthMenuRefExtra}>
                        <button
                          type="button"
                          className="dropdown-trigger"
                          onClick={() => setPaymentMonthMenuOpen((open) => !open)}
                          aria-expanded={paymentMonthMenuOpen}
                        >
                          <span>
                            {MONTH_OPTIONS.find((m) => m.value === advisorPaymentMonth)?.label || 'Select Month'}
                          </span>
                          <span className="dropdown-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
                              <path d="M6 9l6 6 6-6" />
                            </svg>
                          </span>
                        </button>
                        {paymentMonthMenuOpen && (
                          <div className="dropdown-menu no-scrollbar-menu">
                            <div className="dropdown-label">Month</div>
                            {MONTH_OPTIONS.map((m, idx) => (
                              <button
                                key={m.value}
                                type="button"
                                className={`dropdown-item${advisorPaymentMonth === m.value ? ' dropdown-item-active' : ''}`}
                                style={{ '--item-index': idx }}
                                onClick={() => {
                                  setAdvisorPaymentMonth(m.value);
                                  setPaymentMonthMenuOpen(false);
                                }}
                              >
                                <div className="dropdown-item-main">{m.label}</div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="form-row" style={{ flex: 1 }}>
                      <label>Payment day</label>
                      <input
                        type="number"
                        value={advisorPaymentDay}
                        onChange={(e) => {
                          const val = Math.max(1, Math.min(31, Number(e.target.value)));
                          setAdvisorPaymentDay(val);
                        }}
                        min="1"
                        max="31"
                        placeholder="e.g. 15"
                      />
                    </div>
                  </div>
                  <div className="form-row">
                    <label>Apply surplus toward</label>
                    <div className="impact-mode-toggle impact-mode-toggle-compact">
                      <button
                        type="button"
                        className={`impact-mode-btn${advisorImpactMode === 'REDUCE_TENURE' ? ' active' : ''}`}
                        onClick={() => setAdvisorImpactMode('REDUCE_TENURE')}
                      >
                        <strong>Reduce Tenure</strong>
                      </button>
                      <button
                        type="button"
                        className={`impact-mode-btn${advisorImpactMode === 'REDUCE_EMI' ? ' active' : ''}`}
                        onClick={() => setAdvisorImpactMode('REDUCE_EMI')}
                      >
                        <strong>Reduce EMI</strong>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="form">
                  <div className="form-row">
                    <label>Target payoff date</label>
                    <input
                      type="date"
                      value={advisorTargetDate}
                      onChange={(e) => setAdvisorTargetDate(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '0.7rem' }}>
                    <div className="form-row" style={{ flex: 1 }}>
                      <label>Payment month</label>
                      <div className="dropdown" ref={paymentMonthMenuRefTarget}>
                        <button
                          type="button"
                          className="dropdown-trigger"
                          onClick={() => setPaymentMonthMenuOpen((open) => !open)}
                          aria-expanded={paymentMonthMenuOpen}
                        >
                          <span>
                            {MONTH_OPTIONS.find((m) => m.value === advisorPaymentMonth)?.label || 'Select Month'}
                          </span>
                          <span className="dropdown-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
                              <path d="M6 9l6 6 6-6" />
                            </svg>
                          </span>
                        </button>
                        {paymentMonthMenuOpen && (
                          <div className="dropdown-menu no-scrollbar-menu">
                            <div className="dropdown-label">Month</div>
                            {MONTH_OPTIONS.map((m, idx) => (
                              <button
                                key={m.value}
                                type="button"
                                className={`dropdown-item${advisorPaymentMonth === m.value ? ' dropdown-item-active' : ''}`}
                                style={{ '--item-index': idx }}
                                onClick={() => {
                                  setAdvisorPaymentMonth(m.value);
                                  setPaymentMonthMenuOpen(false);
                                }}
                              >
                                <div className="dropdown-item-main">{m.label}</div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="form-row" style={{ flex: 1 }}>
                      <label>Payment day</label>
                      <input
                        type="number"
                        value={advisorPaymentDay}
                        onChange={(e) => {
                          const val = Math.max(1, Math.min(31, Number(e.target.value)));
                          setAdvisorPaymentDay(val);
                        }}
                        min="1"
                        max="31"
                        placeholder="e.g. 15"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div style={{ marginTop: '0.85rem' }}>
                <button
                  type="button"
                  className="primary-btn"
                  style={{ width: '100%' }}
                  onClick={runAdvisor}
                  disabled={runningAdvice}
                >
                  {runningAdvice ? (
                    <span className="btn-inline-loading">
                      <span className="btn-inline-spinner" aria-hidden="true" />
                      Analyzing plan…
                    </span>
                  ) : (
                    'Calculate plan'
                  )}
                </button>
              </div>
            </div>

            <div>
              {runningAdvice ? (
                renderAdvisorSkeleton()
              ) : advisorResult ? (
                <div className="advisor-summary">
                  <h4>Suggested plan</h4>
                  {advisorResult.mode === 'extraPerMonth' && (
                    <p style={{ margin: 0, marginBottom: '0.4rem' }}>
                      Add roughly{' '}
                      <strong>
                        {formatMoney(advisorResult.input.extraPerMonth || 0)} per month
                      </strong>{' '}
                      as extra principal.
                    </p>
                  )}
                  {advisorResult.mode === 'extraPerYear' && (
                    <p style={{ margin: 0, marginBottom: '0.4rem' }}>
                      Add roughly{' '}
                      <strong>
                        {formatMoney(advisorResult.input.extraPerYear || 0)} per year
                      </strong>{' '}
                      on{' '}
                      <strong>
                        {advisorResult.input.paymentDay.toString().padStart(2, '0')}/
                        {advisorResult.input.paymentMonth.toString().padStart(2, '0')}
                      </strong>{' '}
                      as extra principal.
                    </p>
                  )}
                  {advisorResult.mode === 'targetPayoffDate' &&
                    advisorResult.recommendedExtraPerYear != null && (
                      <p style={{ margin: 0, marginBottom: '0.4rem' }}>
                        To approach your target date, add about{' '}
                        <strong>
                          {formatMoney(advisorResult.recommendedExtraPerYear || 0)} per year
                        </strong>{' '}
                        as extra principal.
                      </p>
                    )}

                  {(() => {
                    const resSummary =
                      advisorResult.summaryWithExtra || advisorResult.withExtraSummary;
                    const resComparison =
                      advisorResult.comparisonWithExtra || advisorResult.withExtraComparison;
                    if (!resSummary || !resComparison) return null;

                    const isEmiMode = advisorResult.impactMode === 'REDUCE_EMI';
                    const emiDrop = Math.max(
                      0,
                      (advisorResult.baseSummary?.finalRegularEmi || 0) -
                        (resSummary.finalRegularEmi || 0)
                    );

                    return (
                      <div className="advisor-summary-grid">
                        <div>
                          <div className="chart-card-subtitle">Interest saved</div>
                          <div>
                            {formatMoney(Math.max(0, resComparison.interestSaved || 0))}
                          </div>
                        </div>
                        <div>
                          <div className="chart-card-subtitle">
                            {isEmiMode ? 'Max EMI relief' : 'EMIs saved'}
                          </div>
                          <div>
                            {isEmiMode
                              ? `-${formatMoney(emiDrop)}/mo`
                              : Math.max(0, resComparison.monthsSaved || 0).toLocaleString()}
                          </div>
                        </div>
                        <div>
                          <div className="chart-card-subtitle">
                            {isEmiMode ? 'Lowest projected EMI' : 'New payoff date'}
                          </div>
                          <div>
                            {isEmiMode
                              ? formatMoney(resSummary.finalRegularEmi || 0)
                              : resSummary.payoffDate
                                ? formatDate(resSummary.payoffDate)
                                : 'Not fully repaid'}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {Array.isArray(advisorResult.tips) && advisorResult.tips.length > 0 && (
                    <ul className="advisor-tip-list">
                      {advisorResult.tips.map((tip, idx) => (
                        <li key={idx}>{tip}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <div className="advisor-summary advisor-empty-state">
                  <h4>
                    {advisorMode === 'extra'
                      ? 'Annual surplus preview'
                      : 'Target payoff planner'}
                  </h4>
                  <p className="muted" style={{ margin: '0 0 0.9rem', lineHeight: 1.5 }}>
                    {advisorMode === 'extra'
                      ? 'Enter how much extra you can prepay each year and choose whether to cut your loan tenure or lower your monthly EMI.'
                      : 'Pick your ideal debt-free date to calculate the annual extra principal needed to reach it on schedule.'}
                  </p>
                  {scheduleData?.summary && (
                    <div className="advisor-summary-grid">
                      <div>
                        <div className="chart-card-subtitle">Current EMI</div>
                        <div>{formatMoney(scheduleData.summary.currentEmi || 0)}</div>
                      </div>
                      <div>
                        <div className="chart-card-subtitle">Total interest</div>
                        <div>{formatMoney(scheduleData.summary.totalInterest || 0)}</div>
                      </div>
                      <div>
                        <div className="chart-card-subtitle">Payoff date</div>
                        <div>
                          {scheduleData.summary.payoffDate
                            ? formatDate(scheduleData.summary.payoffDate)
                            : '-'}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
          )}
          </div>
        )}
      </section>

      {/* Feedback System */}
      {!feedbackHidden && (
        <div className={`feedback-panel ${feedbackSuccess ? 'fade-out delay-2000' : ''}`}>
          {feedbackSuccess ? (
            <div className="feedback-success animate-blur-in">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--success)', marginBottom: '0.5rem' }}>
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                <polyline points="22 4 12 14.01 9 11.01"></polyline>
              </svg>
              <h4 style={{ margin: '0 0 0.25rem 0' }}>Thank you!</h4>
              <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>Your feedback helps improve LoanWolf.</p>
            </div>
          ) : (
            <div className="feedback-content">
              <h4 style={{ margin: '0 0 1rem 0', fontWeight: '500'}}>How is your experience?</h4>
              <div className="stars-container">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    className={`star-icon ${star <= (feedbackHover || feedbackRating) ? 'active' : ''}`}
                    onClick={() => setFeedbackRating(star)}
                    onMouseEnter={() => setFeedbackHover(star)}
                    onMouseLeave={() => setFeedbackHover(0)}
                    aria-label={`Rate ${star} out of 5 stars`}
                  >
                    <svg width="28" height="28" viewBox="0 0 24 24" fill={star <= (feedbackHover || feedbackRating) ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
                    </svg>
                  </button>
                ))}
              </div>
              
              {feedbackRating > 0 && (
                <div className="feedback-text-wrapper animate-blur-in">
                  <textarea
                    className="feedback-textarea"
                    placeholder="Any specific thoughts or suggestions?"
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    rows="3"
                  ></textarea>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.75rem' }}>
                    <button 
                      className="primary-btn" 
                      style={{ padding: '0.5rem 1.25rem', fontSize: '0.9rem' }}
                      onClick={submitFeedback}
                      disabled={feedbackSubmitting}
                    >
                      {feedbackSubmitting ? 'Sending...' : 'Send Feedback'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <footer className="footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="footer-text" style={{color:'gray'}}>Crafted with <svg className="footer-heart" xmlns="http://www.w3.org/2000/svg" enableBackground="new 0 0 2805.26 2354.44" viewBox="0 0 2805.26 2354.44"><g><polygon fill="#effaf4" points="2805.26 236.26 2686.59 236.26 2686.59 97.3 2488.4 97.3 2488.4 0 1731.69 0 1731.69 97.3 1591.16 97.3 1591.16 200.41 1505.22 200.41 1505.22 358.12 1318.94 358.12 1318.94 200.41 1214.11 200.41 1214.11 97.3 1073.57 97.3 1073.57 0 316.86 0 316.86 97.3 118.68 97.3 118.68 236.26 0 236.26 0 1107.43 135.33 1107.43 135.33 1303.43 294 1303.43 294 1467.82 497.03 1467.82 497.03 1632.22 670.95 1632.22 670.95 1846.94 875.39 1846.94 875.39 2035.08 1073.57 2035.08 1073.57 2234.95 1216.83 2234.95 1216.83 2354.44 1554.99 2354.44 1554.99 2234.95 1731.69 2234.95 1731.69 2035.08 1929.88 2035.08 1929.88 1846.94 2134.31 1846.94 2134.31 1632.22 2308.23 1632.22 2308.23 1467.82 2511.27 1467.82 2511.27 1303.43 2669.93 1303.43 2669.93 1107.43 2805.26 1107.43"/><g><polygon fill="#ff0900" points="2653.62 337.99 2547.77 337.99 2547.77 214.05 2371.01 214.05 2371.01 127.27 1696.12 127.27 1696.12 214.05 1570.78 214.05 1570.78 306.02 1494.13 306.02 1494.13 446.68 1327.99 446.68 1327.99 306.02 1234.49 306.02 1234.49 214.05 1109.15 214.05 1109.15 127.27 434.25 127.27 434.25 214.05 257.49 214.05 257.49 337.99 151.65 337.99 151.65 1114.97 272.35 1114.97 272.35 1289.78 413.86 1289.78 413.86 1436.4 594.94 1436.4 594.94 1583.03 750.06 1583.03 750.06 1774.53 932.39 1774.53 932.39 1942.33 1109.15 1942.33 1109.15 2120.59 1236.91 2120.59 1236.91 2227.16 1538.52 2227.16 1538.52 2120.59 1696.12 2120.59 1696.12 1942.33 1872.87 1942.33 1872.87 1774.53 2055.21 1774.53 2055.21 1583.03 2210.32 1583.03 2210.32 1436.4 2391.41 1436.4 2391.41 1289.78 2532.92 1289.78 2532.92 1114.97 2653.62 1114.97"/><rect width="173.49" height="152.5" x="2065.15" y="311.19" fill="#effaf4"/><rect width="24" height="24" x="2065.15" y="872.22" fill="#effaf4"/><rect width="24" height="24" x="1891.67" y="1024.72" fill="#effaf4"/><rect width="173.49" height="405.73" x="2238.64" y="456.69" fill="#effaf4"/></g></g></svg> by <a href="https://x.com/Uday_Code" style={{ color: 'inherit', textDecoration: 'none' }}>Uday Savaliya</a></span>
        <div>
          <a href="#" onClick={(e) => { e.preventDefault(); navigate('/support'); }} className="footer-link">Buy me a coffee</a>
        </div>
      </footer>

      {editingEvent && (
        <EditEventModal
          event={editingEvent}
          loanId={selectedLoanId}
          apiBase={API_BASE}
          formatMoney={formatMoney}
          onSave={handleSaveEvent}
          onCancel={() => setEditingEvent(null)}
        />
      )}

      {confirmDialog && (
        <div
          className="modal-overlay confirm-modal-overlay"
          onClick={() => {
            if (!confirmBusy) setConfirmDialog(null);
          }}
        >
          <div
            className="modal-content panel confirm-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="confirm-modal-top">
              <div className="confirm-modal-badge" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M10 11v6m4-6v6m5-11v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => {
                  if (!confirmBusy) setConfirmDialog(null);
                }}
                disabled={confirmBusy}
                aria-label="Close confirmation"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <h2 id="confirm-modal-title" className="confirm-modal-title">
              {confirmDialog.title}
            </h2>
            {confirmDialog.detail && (
              <div className="confirm-modal-detail">{confirmDialog.detail}</div>
            )}
            <p className="confirm-modal-message">{confirmDialog.message}</p>
            <div className="confirm-modal-actions">
              <button
                type="button"
                className="primary-btn"
                onClick={() => setConfirmDialog(null)}
                disabled={confirmBusy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger-btn"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmDialog.onConfirm();
                    setConfirmDialog(null);
                  } catch (err) {
                    console.error(err);
                    setError(err.message || 'Delete failed');
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
              >
                {confirmBusy ? (
                  <span className="btn-inline-loading">
                    <span className="btn-inline-spinner" aria-hidden="true" />
                    Deleting…
                  </span>
                ) : (
                  confirmDialog.confirmLabel || 'Delete'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        className={`scroll-top-btn${showScrollTop ? ' scroll-top-btn-visible' : ''}`}
        onClick={handleSmoothScrollTop}
        aria-label="Scroll to top"
        aria-hidden={!showScrollTop}
        tabIndex={showScrollTop ? 0 : -1}
      >
        <svg className="scroll-top-ring" viewBox="0 0 48 48" aria-hidden="true">
          <circle
            className="scroll-top-ring-track"
            cx="24"
            cy="24"
            r="21"
          />
          <circle
            ref={scrollRingRef}
            className="scroll-top-ring-progress"
            cx="24"
            cy="24"
            r="21"
            style={{
              strokeDasharray: 2 * Math.PI * 21,
              strokeDashoffset: 2 * Math.PI * 21,
            }}
          />
        </svg>
        <svg
          className="scroll-top-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 19V5" />
          <path d="M5 12l7-7 7 7" />
        </svg>
      </button>
    </div>
    </>
  );
  }
}

export default App;

