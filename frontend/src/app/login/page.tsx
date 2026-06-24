"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Play, Eye, EyeOff, Mail, Lock, Shield, CheckCircle2 } from "lucide-react";
import { api } from "@/lib/api";

const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 60_000;

const FEATURES = [
  "AES-128 encrypted video delivery",
  "Multi-quality HLS adaptive streaming",
  "Full OWASP Top 10 security compliance",
  "Real-time analytics with ClickHouse",
];

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [attempts, setAttempts] = useState(0);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isLocked = lockedUntil !== null && Date.now() < lockedUntil;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (isLocked) {
      const secs = Math.ceil(((lockedUntil ?? 0) - Date.now()) / 1000);
      setError(`Too many failed attempts. Try again in ${secs}s.`);
      return;
    }

    if (!email.trim() || !password) {
      setError("Please enter both email and password.");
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
    <div className="min-h-screen flex">
      {/* ── Left hero panel ── */}
      <div className="hidden lg:flex flex-col w-[52%] bg-gradient-to-br from-indigo-600 via-indigo-700 to-indigo-900 p-12 relative overflow-hidden">
        {/* Background decoration */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-24 -right-24 w-96 h-96 bg-white/5 rounded-full" />
          <div className="absolute -bottom-32 -left-20 w-80 h-80 bg-white/5 rounded-full" />
          <div className="absolute top-1/2 right-12 w-48 h-48 bg-indigo-500/30 rounded-full blur-2xl" />
        </div>

        {/* Logo */}
        <div className="relative flex items-center gap-3 mb-auto">
          <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center backdrop-blur-sm">
            <Play className="w-5 h-5 text-white fill-white" />
          </div>
          <div>
            <p className="font-bold text-white text-lg leading-tight">VOD Platform</p>
            <p className="text-indigo-300 text-xs leading-tight">IIT Kanpur</p>
          </div>
        </div>

        {/* Hero copy */}
        <div className="relative my-auto">
          <h2 className="text-4xl font-bold text-white leading-tight mb-4">
            Stream knowledge.<br />Everywhere.
          </h2>
          <p className="text-indigo-200 text-base mb-10 leading-relaxed max-w-sm">
            In-house video delivery built for IIT Kanpur — secure, fast, and fully campus-owned.
          </p>

          <div className="space-y-3.5">
            {FEATURES.map((f, i) => (
              <div
                key={f}
                className="flex items-center gap-3 animate-fade-up"
                style={{ animationDelay: `${i * 80}ms` }}
              >
                <CheckCircle2 className="w-4 h-4 text-indigo-300 shrink-0" />
                <span className="text-indigo-100 text-sm">{f}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom badge */}
        <div className="relative mt-auto">
          <div className="inline-flex items-center gap-2 bg-white/10 backdrop-blur-sm rounded-full px-4 py-2 text-xs text-indigo-200 border border-white/10">
            <span className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse" />
            IIT Kanpur Learning Management System
          </div>
        </div>
      </div>

      {/* ── Right form panel ── */}
      <div className="flex-1 flex items-center justify-center px-8 py-12 bg-white">
        <div className="w-full max-w-sm animate-fade-up">
          {/* Mobile logo */}
          <div className="lg:hidden flex items-center gap-2.5 mb-10">
            <div className="w-9 h-9 bg-indigo-600 rounded-xl flex items-center justify-center shadow-sm">
              <Play className="w-4 h-4 text-white fill-white" />
            </div>
            <div>
              <p className="font-bold text-slate-900 text-base leading-tight">VOD Platform</p>
              <p className="text-xs text-indigo-500 leading-tight">IIT Kanpur</p>
            </div>
          </div>

          <h1 className="text-2xl font-bold text-slate-900 mb-1">Welcome back</h1>
          <p className="text-sm text-slate-500 mb-8">
            Sign in to your admin account to continue, or{" "}
            <Link href="/register" className="text-indigo-600 font-medium hover:underline">
              create an account
            </Link>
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

          <div className="mt-8 flex items-center justify-center gap-1.5 text-xs text-slate-400">
            <Shield className="w-3.5 h-3.5" />
            <span>Secured with OWASP-compliant authentication</span>
          </div>
        </div>
      </div>
    </div>
  );
}
