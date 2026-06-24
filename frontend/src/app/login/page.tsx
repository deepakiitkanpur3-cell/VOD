"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Eye, EyeOff, Mail, Lock } from "lucide-react";
import {
  IconPlayerPlay,
  IconRefresh,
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
} from "@tabler/icons-react";
import { api } from "@/lib/api";

const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 60_000;

const TOPIC_TILES = [
  { label: "Machine Learning",     code: "CS581", Icon: IconBrain,       grad: "linear-gradient(135deg,#1e3a5f,#1e1b4b)", accent: "#93c5fd" },
  { label: "Thermodynamics",       code: "ME301", Icon: IconFlame,       grad: "linear-gradient(135deg,#3b1f1f,#1e1b4b)", accent: "#fca5a5" },
  { label: "Linear Algebra",       code: "MA201", Icon: IconCalculator,  grad: "linear-gradient(135deg,#312e81,#1e1b4b)", accent: "#a5b4fc" },
  { label: "DSP Fundamentals",     code: "EC401", Icon: IconWaveSine,    grad: "linear-gradient(135deg,#134e4a,#1e1b4b)", accent: "#6ee7b7" },
  { label: "Organic Chemistry",    code: "CH201", Icon: IconAtom,        grad: "linear-gradient(135deg,#1e3a5f,#172554)", accent: "#bfdbfe" },
  { label: "Algorithms",           code: "CS301", Icon: IconCode,        grad: "linear-gradient(135deg,#2d1b69,#1e1b4b)", accent: "#c4b5fd" },
  { label: "VLSI Design",          code: "EC501", Icon: IconCpu,         grad: "linear-gradient(135deg,#0f2744,#1e1b4b)", accent: "#818cf8" },
  { label: "Control Systems",      code: "EE401", Icon: IconAdjustments, grad: "linear-gradient(135deg,#1a1e4a,#0f2744)", accent: "#c7d2fe" },
  { label: "Fluid Mechanics",      code: "ME401", Icon: IconDroplet,     grad: "linear-gradient(135deg,#0c4a6e,#1e1b4b)", accent: "#7dd3fc" },
  { label: "Electromagnetics",     code: "EC301", Icon: IconBolt,        grad: "linear-gradient(135deg,#1e3a5f,#172554)", accent: "#fde68a" },
  { label: "Data Structures",      code: "CS201", Icon: IconBinaryTree,  grad: "linear-gradient(135deg,#052e16,#1e1b4b)", accent: "#86efac" },
  { label: "Operating Systems",    code: "CS401", Icon: IconServer,      grad: "linear-gradient(135deg,#1c1917,#1e1b4b)", accent: "#d4d4d8" },
  { label: "Database Systems",     code: "CS461", Icon: IconDatabase,    grad: "linear-gradient(135deg,#1e3a5f,#0f172a)", accent: "#93c5fd" },
  { label: "Computer Networks",    code: "CS471", Icon: IconNetwork,     grad: "linear-gradient(135deg,#312e81,#172554)", accent: "#a5b4fc" },
  { label: "ClickHouse Analytics", code: "DS501", Icon: IconChartLine,   grad: "linear-gradient(135deg,#134e4a,#1e1b4b)", accent: "#6ee7b7" },
];

// ── Math CAPTCHA ───────────────────────────────────────────────────────────

interface CaptchaChallenge { question: string; answer: number; }

function generateChallenge(): CaptchaChallenge {
  const ops = ["+", "-", "×"] as const;
  const op = ops[Math.floor(Math.random() * ops.length)];
  let a = Math.floor(Math.random() * 9) + 1;
  let b = Math.floor(Math.random() * 9) + 1;
  let answer: number;
  if (op === "+") { answer = a + b; }
  else if (op === "-") { if (a < b) [a, b] = [b, a]; answer = a - b; }
  else { answer = a * b; }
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
    onChange("");
  }, [onChange, onChallengeChange]);

  useEffect(() => { onChallengeChange(challenge.answer); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="captcha" className="block text-sm font-medium text-slate-700">
        Verification
      </label>
      <div className="flex items-center gap-2">
        <div
          className="flex items-center justify-center rounded-xl border border-slate-300 bg-slate-50 select-none shrink-0"
          style={{ height: 42, minWidth: 116, fontVariantNumeric: "tabular-nums" }}
        >
          <span className="text-sm font-semibold text-slate-700 tracking-widest">
            {challenge.question} = ?
          </span>
        </div>
        <div
          className={`flex items-center flex-1 gap-2.5 px-3 rounded-xl border transition-all duration-150
            ${error
              ? "border-red-400 bg-red-50"
              : "border-slate-300 bg-white focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20"
            }`}
          style={{ height: 42 }}
        >
          <input
            id="captcha"
            type="number"
            placeholder="Answer"
            value={value}
            onChange={e => onChange(e.target.value)}
            className="flex-1 text-sm bg-transparent outline-none text-slate-900 placeholder:text-slate-400 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
        </div>
        <button
          type="button"
          aria-label="Refresh captcha"
          onClick={refresh}
          className="flex items-center justify-center w-10 h-10 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-500 transition-colors shrink-0"
        >
          <IconRefresh size={15} />
        </button>
      </div>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}

function LeftPanel() {
  return (
    <div
      className="hidden lg:flex flex-col relative overflow-hidden shrink-0"
      style={{ background: "#1e1b4b", width: "52%" }}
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
            style={{ background: "rgba(255,255,255,0.15)" }}
          >
            <IconPlayerPlay size={17} color="white" fill="white" />
          </div>
          <div>
            <p className="font-bold text-white text-sm leading-tight">VOD Platform</p>
            <p className="text-xs leading-tight" style={{ color: "rgba(255,255,255,0.5)" }}>
              IIT Kanpur
            </p>
          </div>
        </div>

        {/* Tagline */}
        <div className="shrink-0">
          <p style={{ fontSize: 20, fontWeight: 600, color: "white", lineHeight: 1.25 }}>
            Stream smarter.
          </p>
          <p style={{ fontSize: 20, fontWeight: 600, color: "#a5b4fc", lineHeight: 1.25 }}>
            Own the stack.
          </p>
        </div>

        {/* Topic tile grid */}
        <div className="flex-1 min-h-0 grid grid-cols-3 gap-2">
          {TOPIC_TILES.map(({ label, code, Icon, grad, accent }) => (
            <div
              key={code}
              className="relative rounded-xl overflow-hidden cursor-pointer group"
              style={{ background: grad, border: "0.5px solid rgba(255,255,255,0.08)" }}
            >
              {/* Large faded subject icon */}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <Icon size={48} style={{ color: accent, opacity: 0.13 }} />
              </div>

              {/* Centered play button */}
              <div className="absolute inset-0 flex items-center justify-center">
                <div
                  className="w-7 h-7 rounded-full flex items-center justify-center transition-all duration-200 opacity-50 group-hover:opacity-100 group-hover:scale-110"
                  style={{ background: "rgba(255,255,255,0.18)", backdropFilter: "blur(4px)" }}
                >
                  <IconPlayerPlay size={11} color="white" fill="white" />
                </div>
              </div>

              {/* Label + code */}
              <div
                className="absolute bottom-0 left-0 right-0 px-2 pb-1.5"
                style={{ background: "linear-gradient(to top, rgba(0,0,0,0.55), transparent)" }}
              >
                <p
                  className="truncate font-semibold leading-tight"
                  style={{ fontSize: 8, color: "white" }}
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

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [attempts, setAttempts] = useState(0);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [captchaValue, setCaptchaValue] = useState("");
  const [captchaError, setCaptchaError] = useState("");
  const captchaExpected = useRef<number>(0);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isLocked = lockedUntil !== null && Date.now() < lockedUntil;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setCaptchaError("");

    if (isLocked) {
      const secs = Math.ceil(((lockedUntil ?? 0) - Date.now()) / 1000);
      setError(`Too many failed attempts. Try again in ${secs}s.`);
      return;
    }

    if (!email.trim() || !password) {
      setError("Please enter both email and password.");
      return;
    }

    const userAnswer = parseInt(captchaValue.trim(), 10);
    if (!captchaValue.trim()) {
      setCaptchaError("Please solve the verification.");
      return;
    }
    if (isNaN(userAnswer) || userAnswer !== captchaExpected.current) {
      setCaptchaError("Incorrect answer. Please try again.");
      setCaptchaValue("");
      return;
    }

    setLoading(true);
    try {
      const { user } = await api.login(email.trim(), password);
      localStorage.setItem("vod_user", JSON.stringify(user));
      router.push("/dashboard");
    } catch (err: unknown) {
      const next = attempts + 1;
      setAttempts(next);
      if (next >= MAX_ATTEMPTS) {
        const until = Date.now() + LOCKOUT_MS;
        setLockedUntil(until);
        setError("Too many failed attempts. Account locked for 60 seconds.");
        lockTimer.current = setTimeout(() => {
          setLockedUntil(null);
          setAttempts(0);
          setError("");
        }, LOCKOUT_MS);
      } else {
        const msg = err instanceof Error ? err.message : "Invalid email or password";
        setError(`${msg}. ${MAX_ATTEMPTS - next} attempt(s) remaining.`);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-screen overflow-hidden flex">
      <LeftPanel />

      {/* ── Right form panel ── */}
      <div className="flex-1 flex items-center justify-center px-8 py-12 bg-white">
        <div className="w-full max-w-sm animate-fade-up">
          {/* Mobile logo */}
          <div className="lg:hidden flex items-center gap-2.5 mb-10">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{ background: "#4f46e5" }}
            >
              <IconPlayerPlay size={16} color="white" fill="white" />
            </div>
            <div>
              <p className="font-bold text-slate-900 text-base leading-tight">VOD Platform</p>
              <p className="text-xs text-indigo-500 leading-tight">IIT Kanpur</p>
            </div>
          </div>

          <h1 className="text-2xl font-bold text-slate-900 mb-1">Welcome back</h1>
          <p className="text-sm text-slate-500 mb-8">
            Sign in to your admin account to continue.
          </p>

          {error && (
            <div role="alert" className="mb-5 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700 flex items-start gap-2">
              <span className="mt-0.5 w-4 h-4 shrink-0 text-red-400">⚠</span>
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {/* Email */}
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-slate-700 mb-1.5">
                Email address
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@iitk.ac.in"
                  disabled={isLocked}
                  className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition disabled:opacity-50 bg-white text-slate-900 placeholder:text-slate-400"
                />
              </div>
            </div>

            {/* Password */}
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  id="password"
                  type={showPw ? "text" : "password"}
                  autoComplete="current-password"
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  disabled={isLocked}
                  className="w-full pl-10 pr-11 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition disabled:opacity-50 bg-white text-slate-900 placeholder:text-slate-400"
                />
                <button
                  type="button"
                  aria-label={showPw ? "Hide password" : "Show password"}
                  onClick={() => setShowPw(!showPw)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                >
                  {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <MathCaptcha
              value={captchaValue}
              onChange={v => { setCaptchaValue(v); setCaptchaError(""); }}
              onChallengeChange={v => { captchaExpected.current = v; }}
              error={captchaError}
            />

            <button
              type="submit"
              disabled={loading || isLocked}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold text-sm rounded-xl transition-colors mt-2 flex items-center justify-center gap-2 shadow-sm"
            >
              {loading ? (
                <>
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  Signing in…
                </>
              ) : (
                "Sign in"
              )}
            </button>
          </form>

          <div className="mt-4 flex items-center gap-3">
            <div className="flex-1 h-px bg-slate-200" />
            <span className="text-xs text-slate-400">or</span>
            <div className="flex-1 h-px bg-slate-200" />
          </div>

          <Link
            href="/register"
            className="mt-4 w-full py-2.5 border border-slate-300 hover:border-indigo-400 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 font-semibold text-sm rounded-xl transition-colors flex items-center justify-center gap-2"
          >
            Create an account
          </Link>
        </div>
      </div>
    </div>
  );
}
