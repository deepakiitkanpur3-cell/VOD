'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  IconBuilding,
  IconAt,
  IconMail,
  IconPhone,
  IconLock,
  IconEye,
  IconEyeOff,
  IconPlayerPlay,
  IconRefresh,
  IconChevronRight,
  IconChevronLeft,
  IconBrain,
  IconFlame,
  IconCalculator,
  IconWaveSine,
  IconAtom,
  IconCode,
  IconCpu,
  IconAdjustments,
  IconDroplet,
  IconBolt,
  IconBinaryTree,
  IconServer,
  IconDatabase,
  IconNetwork,
  IconChartLine,
} from '@tabler/icons-react';
import { api } from '@/lib/api';

// ── Topic tile data ────────────────────────────────────────────────────────

const TOPIC_TILES = [
  { label: 'Machine Learning',    code: 'CS581', Icon: IconBrain,       grad: 'linear-gradient(135deg,#1e3a5f,#1e1b4b)', accent: '#93c5fd' },
  { label: 'Thermodynamics',      code: 'ME301', Icon: IconFlame,       grad: 'linear-gradient(135deg,#3b1f1f,#1e1b4b)', accent: '#fca5a5' },
  { label: 'Linear Algebra',      code: 'MA201', Icon: IconCalculator,  grad: 'linear-gradient(135deg,#312e81,#1e1b4b)', accent: '#a5b4fc' },
  { label: 'DSP Fundamentals',    code: 'EC401', Icon: IconWaveSine,    grad: 'linear-gradient(135deg,#134e4a,#1e1b4b)', accent: '#6ee7b7' },
  { label: 'Organic Chemistry',   code: 'CH201', Icon: IconAtom,        grad: 'linear-gradient(135deg,#1e3a5f,#172554)', accent: '#bfdbfe' },
  { label: 'Algorithms',          code: 'CS301', Icon: IconCode,        grad: 'linear-gradient(135deg,#2d1b69,#1e1b4b)', accent: '#c4b5fd' },
  { label: 'VLSI Design',         code: 'EC501', Icon: IconCpu,         grad: 'linear-gradient(135deg,#0f2744,#1e1b4b)', accent: '#818cf8' },
  { label: 'Control Systems',     code: 'EE401', Icon: IconAdjustments, grad: 'linear-gradient(135deg,#1a1e4a,#0f2744)', accent: '#c7d2fe' },
  { label: 'Fluid Mechanics',     code: 'ME401', Icon: IconDroplet,     grad: 'linear-gradient(135deg,#0c4a6e,#1e1b4b)', accent: '#7dd3fc' },
  { label: 'Electromagnetics',    code: 'EC301', Icon: IconBolt,        grad: 'linear-gradient(135deg,#1e3a5f,#172554)', accent: '#fde68a' },
  { label: 'Data Structures',     code: 'CS201', Icon: IconBinaryTree,  grad: 'linear-gradient(135deg,#052e16,#1e1b4b)', accent: '#86efac' },
  { label: 'Operating Systems',   code: 'CS401', Icon: IconServer,      grad: 'linear-gradient(135deg,#1c1917,#1e1b4b)', accent: '#d4d4d8' },
  { label: 'Database Systems',    code: 'CS461', Icon: IconDatabase,    grad: 'linear-gradient(135deg,#1e3a5f,#0f172a)', accent: '#93c5fd' },
  { label: 'Computer Networks',   code: 'CS471', Icon: IconNetwork,     grad: 'linear-gradient(135deg,#312e81,#172554)', accent: '#a5b4fc' },
  { label: 'ClickHouse Analytics',code: 'DS501', Icon: IconChartLine,   grad: 'linear-gradient(135deg,#134e4a,#1e1b4b)', accent: '#6ee7b7' },
];

// ── Left panel ─────────────────────────────────────────────────────────────

function LeftPanel() {
  return (
    <div
      className="relative flex flex-col overflow-hidden shrink-0"
      style={{ background: '#1e1b4b', flex: 5 }}
    >
      {/* Grid texture */}
      <div className="absolute inset-0 pointer-events-none" style={{ opacity: 0.2 }}>
        <svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse">
              <path d="M 28 0 L 0 0 0 28" fill="none" stroke="white" strokeWidth="0.5" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" />
        </svg>
      </div>

      <div className="relative z-10 flex flex-col h-full p-8 gap-6">
        {/* Brand */}
        <div className="flex items-center gap-3 shrink-0">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'rgba(255,255,255,0.15)' }}
          >
            <IconPlayerPlay size={17} color="white" fill="white" />
          </div>
          <div>
            <p className="font-bold text-white text-sm leading-tight">VOD Platform</p>
            <p className="text-xs leading-tight" style={{ color: 'rgba(255,255,255,0.5)' }}>
              IIT Kanpur
            </p>
          </div>
        </div>

        {/* Tagline */}
        <div className="shrink-0">
          <p style={{ fontSize: 20, fontWeight: 600, color: 'white', lineHeight: 1.25 }}>
            Stream smarter.
          </p>
          <p style={{ fontSize: 20, fontWeight: 600, color: '#a5b4fc', lineHeight: 1.25 }}>
            Own the stack.
          </p>
        </div>

        {/* Topic tile grid */}
        <div className="flex-1 min-h-0 grid grid-cols-3 gap-2">
          {TOPIC_TILES.map(({ label, code, Icon, grad, accent }) => (
            <div
              key={code}
              className="relative rounded-xl overflow-hidden cursor-pointer group"
              style={{ background: grad, border: '0.5px solid rgba(255,255,255,0.08)' }}
            >
              {/* Large faded subject icon */}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <Icon size={48} style={{ color: accent, opacity: 0.13 }} />
              </div>

              {/* Centered play button */}
              <div className="absolute inset-0 flex items-center justify-center">
                <div
                  className="w-7 h-7 rounded-full flex items-center justify-center transition-all duration-200 opacity-50 group-hover:opacity-100 group-hover:scale-110"
                  style={{ background: 'rgba(255,255,255,0.18)', backdropFilter: 'blur(4px)' }}
                >
                  <IconPlayerPlay size={11} color="white" fill="white" />
                </div>
              </div>

              {/* Label + code */}
              <div
                className="absolute bottom-0 left-0 right-0 px-2 pb-1.5"
                style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.55), transparent)' }}
              >
                <p
                  className="truncate font-semibold leading-tight"
                  style={{ fontSize: 8, color: 'white' }}
                >
                  {label}
                </p>
                <p style={{ fontSize: 7, color: accent, opacity: 0.85 }}>{code}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Field component ────────────────────────────────────────────────────────

interface FieldProps {
  id: string;
  label: string;
  Icon: React.ElementType;
  type?: string;
  placeholder?: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  suffix?: React.ReactNode;
}

function Field({ id, label, Icon, type = 'text', placeholder, value, onChange, error, suffix }: FieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-slate-600">
        {label}
      </label>
      <div
        className={`flex items-center gap-2.5 px-3 rounded-[10px] border transition-all duration-150
          ${error
            ? 'border-red-400 bg-red-50'
            : 'border-slate-200 bg-slate-50 focus-within:bg-white focus-within:border-indigo-600'
          }`}
        style={{ height: 46 }}
      >
        <Icon size={15} className="text-slate-400 shrink-0" />
        <input
          id={id}
          type={type}
          placeholder={placeholder}
          value={value}
          onChange={e => onChange(e.target.value)}
          autoComplete="off"
          className="flex-1 text-sm bg-transparent outline-none text-slate-800 placeholder:text-slate-400"
        />
        {suffix}
      </div>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}

// ── Password strength ──────────────────────────────────────────────────────

const STRENGTH_LABELS = ['Enter a password', 'Weak', 'Fair', 'Strong', 'Very strong'];
const STRENGTH_COLORS = ['#e2e8f0', '#93c5fd', '#60a5fa', '#3b82f6', '#1d4ed8'];

function strengthScore(pw: string): number {
  if (!pw) return 0;
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^a-zA-Z0-9]/.test(pw)) s++;
  return Math.min(s, 4);
}

// ── Math CAPTCHA ───────────────────────────────────────────────────────────

interface CaptchaChallenge {
  question: string;
  answer: number;
}

function generateChallenge(): CaptchaChallenge {
  const ops = ['+', '-', '×'] as const;
  const op = ops[Math.floor(Math.random() * ops.length)];
  let a = Math.floor(Math.random() * 9) + 1;
  let b = Math.floor(Math.random() * 9) + 1;
  let answer: number;

  if (op === '+') {
    answer = a + b;
  } else if (op === '-') {
    if (a < b) [a, b] = [b, a]; // ensure non-negative
    answer = a - b;
  } else {
    answer = a * b;
  }

  return { question: `${a} ${op} ${b}`, answer };
}

interface CaptchaProps {
  value: string;
  onChange: (v: string) => void;
  onChallengeChange: (expected: number) => void;
  error?: string;
}

function MathCaptcha({ value, onChange, onChallengeChange, error }: CaptchaProps) {
  const [challenge, setChallenge] = useState<CaptchaChallenge>(() => generateChallenge());

  const refresh = useCallback(() => {
    const next = generateChallenge();
    setChallenge(next);
    onChallengeChange(next.answer);
    onChange('');
  }, [onChange, onChallengeChange]);

  useEffect(() => {
    onChallengeChange(challenge.answer);
  // only on mount
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="captcha" className="text-xs font-medium text-slate-600">
        Verification
      </label>
      <div className="flex items-center gap-2">
        {/* Challenge box */}
        <div
          className="flex items-center justify-center rounded-[10px] border border-slate-200 bg-slate-100 select-none shrink-0"
          style={{ height: 46, minWidth: 120, fontVariantNumeric: 'tabular-nums' }}
        >
          <span className="text-sm font-semibold text-slate-700 tracking-widest">
            {challenge.question} = ?
          </span>
        </div>

        {/* Answer input */}
        <div
          className={`flex items-center flex-1 gap-2.5 px-3 rounded-[10px] border transition-all duration-150
            ${error
              ? 'border-red-400 bg-red-50'
              : 'border-slate-200 bg-slate-50 focus-within:bg-white focus-within:border-indigo-600'
            }`}
          style={{ height: 46 }}
        >
          <input
            id="captcha"
            type="number"
            placeholder="Answer"
            value={value}
            onChange={e => onChange(e.target.value)}
            className="flex-1 text-sm bg-transparent outline-none text-slate-800 placeholder:text-slate-400 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
        </div>

        {/* Refresh */}
        <button
          type="button"
          aria-label="Refresh captcha"
          onClick={refresh}
          className="flex items-center justify-center w-10 h-10 rounded-[10px] border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-500 transition-colors shrink-0"
        >
          <IconRefresh size={15} />
        </button>
      </div>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}

// ── Step definitions ───────────────────────────────────────────────────────

const STEP_META = [
  {
    title: "What's your organization?",
    hint: 'This name appears across your VOD dashboard and student-facing pages.',
  },
  {
    title: "What's your email?",
    hint: 'Use your institutional email. This becomes your login identifier.',
  },
  {
    title: 'Set a strong password.',
    hint: 'Min 8 characters. Stored as bcrypt hash — never plain text.',
  },
];

// ── Field state types ──────────────────────────────────────────────────────

type FormFields = {
  orgName: string;
  username: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  captchaValue: string;
};

type FormErrors = Partial<Record<keyof FormFields | 'submit', string>>;

// ── Steps ──────────────────────────────────────────────────────────────────

function Step1({
  fields,
  setField,
  errors,
}: {
  fields: FormFields;
  setField: (k: keyof FormFields, v: string) => void;
  errors: FormErrors;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="orgName"
        label="Organization name"
        Icon={IconBuilding}
        placeholder="e.g. IIT Kanpur"
        value={fields.orgName}
        onChange={v => setField('orgName', v)}
        error={errors.orgName}
      />
      <Field
        id="username"
        label="Username"
        Icon={IconAt}
        placeholder="e.g. iitk_admin"
        value={fields.username}
        onChange={v => setField('username', v)}
        error={errors.username}
      />
    </div>
  );
}

function Step2({
  fields,
  setField,
  errors,
}: {
  fields: FormFields;
  setField: (k: keyof FormFields, v: string) => void;
  errors: FormErrors;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="email"
        label="Email address"
        Icon={IconMail}
        type="email"
        placeholder="admin@iitk.ac.in"
        value={fields.email}
        onChange={v => setField('email', v)}
        error={errors.email}
      />
      <Field
        id="phone"
        label="Phone number"
        Icon={IconPhone}
        type="tel"
        placeholder="+91 98765 43210"
        value={fields.phone}
        onChange={v => setField('phone', v)}
        error={errors.phone}
      />
    </div>
  );
}

function Step3({
  fields,
  setField,
  errors,
  onChallengeChange,
}: {
  fields: FormFields;
  setField: (k: keyof FormFields, v: string) => void;
  errors: FormErrors;
  onChallengeChange: (expected: number) => void;
}) {
  const [showPw, setShowPw] = useState(false);
  const [showCfm, setShowCfm] = useState(false);
  const score = strengthScore(fields.password);

  return (
    <div className="flex flex-col gap-4">
      {/* Password */}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="password" className="text-xs font-medium text-slate-600">
          Password
        </label>
        <div
          className={`flex items-center gap-2.5 px-3 rounded-[10px] border transition-all duration-150
            ${errors.password
              ? 'border-red-400 bg-red-50'
              : 'border-slate-200 bg-slate-50 focus-within:bg-white focus-within:border-indigo-600'
            }`}
          style={{ height: 46 }}
        >
          <IconLock size={15} className="text-slate-400 shrink-0" />
          <input
            id="password"
            type={showPw ? 'text' : 'password'}
            placeholder="Min 8 characters"
            value={fields.password}
            onChange={e => setField('password', e.target.value)}
            className="flex-1 text-sm bg-transparent outline-none text-slate-800 placeholder:text-slate-400"
          />
          <button
            type="button"
            aria-label={showPw ? 'Hide password' : 'Show password'}
            onClick={() => setShowPw(p => !p)}
            className="text-slate-400 hover:text-slate-600 transition-colors"
          >
            {showPw ? <IconEyeOff size={15} /> : <IconEye size={15} />}
          </button>
        </div>
        {/* Strength meter */}
        <div className="flex gap-1 mt-0.5">
          {[0, 1, 2, 3].map(i => (
            <div
              key={i}
              className="flex-1 rounded-full transition-all duration-300"
              style={{ height: 3, background: score > i ? STRENGTH_COLORS[i + 1] : STRENGTH_COLORS[0] }}
            />
          ))}
        </div>
        <p className="text-xs transition-colors" style={{ color: score > 0 ? STRENGTH_COLORS[score] : '#94a3b8' }}>
          {STRENGTH_LABELS[score]}
        </p>
        {errors.password && <p className="text-xs text-red-500">{errors.password}</p>}
      </div>

      {/* Confirm */}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="confirmPassword" className="text-xs font-medium text-slate-600">
          Confirm password
        </label>
        <div
          className={`flex items-center gap-2.5 px-3 rounded-[10px] border transition-all duration-150
            ${errors.confirmPassword
              ? 'border-red-400 bg-red-50'
              : 'border-slate-200 bg-slate-50 focus-within:bg-white focus-within:border-indigo-600'
            }`}
          style={{ height: 46 }}
        >
          <IconLock size={15} className="text-slate-400 shrink-0" />
          <input
            id="confirmPassword"
            type={showCfm ? 'text' : 'password'}
            placeholder="Re-enter password"
            value={fields.confirmPassword}
            onChange={e => setField('confirmPassword', e.target.value)}
            className="flex-1 text-sm bg-transparent outline-none text-slate-800 placeholder:text-slate-400"
          />
          <button
            type="button"
            aria-label={showCfm ? 'Hide confirm password' : 'Show confirm password'}
            onClick={() => setShowCfm(p => !p)}
            className="text-slate-400 hover:text-slate-600 transition-colors"
          >
            {showCfm ? <IconEyeOff size={15} /> : <IconEye size={15} />}
          </button>
        </div>
        {errors.confirmPassword && (
          <p className="text-xs text-red-500">{errors.confirmPassword}</p>
        )}
      </div>

      {/* CAPTCHA */}
      <MathCaptcha
        value={fields.captchaValue}
        onChange={v => setField('captchaValue', v)}
        onChallengeChange={onChallengeChange}
        error={errors.captchaValue}
      />
    </div>
  );
}

// ── Main page ──────────────────────────────────────────────────────────────

export default function RegisterPage() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [fields, setFields] = useState<FormFields>({
    orgName: '',
    username: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    captchaValue: '',
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [loading, setLoading] = useState(false);

  const captchaExpected = useRef<number>(0);

  function setField(key: keyof FormFields, value: string) {
    setFields(f => ({ ...f, [key]: value }));
    setErrors(e => ({ ...e, [key]: undefined }));
  }

  function validate(): boolean {
    const e: FormErrors = {};

    if (step === 0) {
      if (!fields.orgName.trim()) e.orgName = 'Organization name is required';
      else if (fields.orgName.trim().length < 2) e.orgName = 'Must be at least 2 characters';
      if (!fields.username.trim()) e.username = 'Username is required';
      else if (!/^[a-zA-Z0-9_-]{3,}$/.test(fields.username.trim()))
        e.username = 'Min 3 chars, letters/numbers/_ only';
    }

    if (step === 1) {
      if (!fields.email.trim()) e.email = 'Email is required';
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) e.email = 'Enter a valid email';
      if (!fields.phone.trim()) e.phone = 'Phone number is required';
      else if (fields.phone.trim().length < 7) e.phone = 'Enter a valid phone number';
    }

    if (step === 2) {
      if (!fields.password) e.password = 'Password is required';
      else if (fields.password.length < 8) e.password = 'Password must be at least 8 characters';
      if (!fields.confirmPassword) e.confirmPassword = 'Please confirm your password';
      else if (fields.password !== fields.confirmPassword) e.confirmPassword = 'Passwords do not match';

      const userAnswer = parseInt(fields.captchaValue.trim(), 10);
      if (!fields.captchaValue.trim()) e.captchaValue = 'Please solve the verification';
      else if (isNaN(userAnswer) || userAnswer !== captchaExpected.current)
        e.captchaValue = 'Incorrect answer. Please try again.';
    }

    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function handleNext() {
    if (!validate()) return;

    if (step < 2) {
      setStep(s => s + 1);
      return;
    }

    setLoading(true);
    try {
      const { user } = await api.register({
        org_name: fields.orgName.trim(),
        username: fields.username.trim(),
        email: fields.email.trim(),
        password: fields.password,
        phone: fields.phone.trim(),
      });
      localStorage.setItem('vod_user', JSON.stringify(user));
      router.push('/dashboard');
    } catch (err) {
      setErrors({
        submit: err instanceof Error ? err.message : 'Registration failed. Please try again.',
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-screen overflow-hidden rounded-[14px] flex">
      <LeftPanel />

      {/* Right panel */}
      <div className="flex flex-col bg-white" style={{ flex: 7, padding: '36px 42px' }}>
        {/* Progress bar — 3 segments */}
        <div className="flex gap-1.5 mb-8">
          {[0, 1, 2].map(i => (
            <div
              key={i}
              className="flex-1 rounded-full transition-all duration-[400ms] ease-in-out"
              style={{
                height: 4,
                background: i < step ? '#4f46e5' : i === step ? '#818cf8' : '#e2e8f0',
              }}
            />
          ))}
        </div>

        {/* Step heading */}
        <div className="flex flex-col gap-1.5 mb-7">
          <h2 className="text-xl font-bold text-slate-900">{STEP_META[step].title}</h2>
          <p className="text-sm text-slate-500">{STEP_META[step].hint}</p>
        </div>

        {/* Step content */}
        <div className="flex-1">
          {step === 0 && <Step1 fields={fields} setField={setField} errors={errors} />}
          {step === 1 && <Step2 fields={fields} setField={setField} errors={errors} />}
          {step === 2 && (
            <Step3
              fields={fields}
              setField={setField}
              errors={errors}
              onChallengeChange={v => { captchaExpected.current = v; }}
            />
          )}
        </div>

        {/* Server error */}
        {errors.submit && (
          <p role="alert" className="text-xs text-red-500 text-center mt-4">
            {errors.submit}
          </p>
        )}

        {/* Navigation */}
        <div className="flex items-center gap-3 mt-6">
          <div className="w-20 flex-none">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep(s => s - 1)}
                className="flex items-center gap-1 px-3 py-2.5 rounded-[10px] text-sm font-medium text-slate-600 hover:bg-slate-100 transition-colors"
              >
                <IconChevronLeft size={15} />
                Back
              </button>
            )}
          </div>

          <p className="flex-1 text-center text-xs text-slate-400">{step + 1} / 3</p>

          <button
            type="button"
            onClick={handleNext}
            disabled={loading}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-[10px] text-sm font-semibold text-white transition-opacity disabled:opacity-50"
            style={{ background: '#4f46e5' }}
          >
            {loading ? (
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              <>
                {step === 2 ? 'Create account' : 'Continue'}
                {step < 2 && <IconChevronRight size={15} />}
              </>
            )}
          </button>
        </div>

      </div>
    </div>
  );
}
