"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import {
  Video, HardDrive, CheckCircle2, Building2,
  TrendingUp, Loader2,
} from "lucide-react";
import { api, type Analytics } from "@/lib/api";

// ── Helpers ────────────────────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function formatDate(iso: string): string {
  return new Date(iso + "T00:00:00").toLocaleDateString("en-IN", {
    day: "numeric", month: "short",
  });
}

// ── Colour maps ────────────────────────────────────────────────────────────

const STATUS_COLORS: Record<string, string> = {
  ready:       "#10b981",
  transcoding: "#f59e0b",
  pending:     "#94a3b8",
  error:       "#ef4444",
};

const DEPT_COLORS = ["#6366f1", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#14b8a6"];

// ── Sub-components ─────────────────────────────────────────────────────────

function StatCard({
  label, value, sub, icon: Icon, color, delay,
}: {
  label: string; value: string; sub?: string;
  icon: React.ElementType; color: string; delay: number;
}) {
  return (
    <div
      className="bg-white rounded-2xl border border-slate-200 p-5 animate-fade-up"
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${color}`}>
          <Icon className="w-4 h-4" />
        </div>
      </div>
      <p className="text-3xl font-bold text-slate-900 tabular-nums">{value}</p>
      {sub && <p className="text-xs text-slate-400 mt-1">{sub}</p>}
    </div>
  );
}

interface TooltipProps {
  active?: boolean;
  payload?: { value: number; name?: string; color?: string }[];
  label?: string;
}

function AreaTooltip({ active, payload, label }: TooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-lg px-3 py-2 text-sm">
      <p className="text-slate-500 text-xs mb-1">{label}</p>
      <p className="font-semibold text-indigo-600">{payload[0].value} upload{payload[0].value !== 1 ? "s" : ""}</p>
    </div>
  );
}

function BarTooltip({ active, payload }: TooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-lg px-3 py-2 text-sm">
      <p className="font-semibold text-slate-700">{payload[0].value} video{(payload[0].value ?? 0) !== 1 ? "s" : ""}</p>
      <p className="text-xs text-slate-400">{formatBytes(payload[1]?.value ?? 0)} storage</p>
    </div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────

export default function AnalyticsPage() {
  const router = useRouter();
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!localStorage.getItem("vod_user")) { router.replace("/login"); return; }
    api.getAnalytics()
      .then(setData)
      .catch((err: Error) => {
        if (err.message.includes("401")) { localStorage.removeItem("vod_user"); router.replace("/login"); }
        else setError(err.message);
      })
      .finally(() => setLoading(false));
  }, [router]);

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 text-slate-400 animate-spin" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-8 max-w-4xl">
        <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-red-700 text-sm">{error || "Failed to load analytics"}</div>
      </div>
    );
  }

  const { summary, byStatus, byDepartment, uploadsByDay } = data;

  // Fill gaps in the upload trend — recharts needs continuous data
  const trendData = (() => {
    const map = new Map(uploadsByDay.map((d) => [d.date, d.count]));
    const days: { date: string; uploads: number }[] = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      days.push({ date: formatDate(key), uploads: map.get(key) ?? 0 });
    }
    return days;
  })();

  const deptChartData = byDepartment.map((d) => ({
    dept:    d.department.replace("Electrical Engineering", "Elec. Engg"),
    videos:  d.count,
    storage: d.storageBytes,
  }));

  const readyPct = summary.totalVideos > 0
    ? Math.round((summary.readyCount / summary.totalVideos) * 100)
    : 0;

  return (
    <div className="p-8 max-w-7xl animate-fade-up">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Analytics</h1>
          <p className="text-slate-500 text-sm mt-0.5">
            {summary.totalVideos} videos · {summary.departmentCount} departments · last 30 days
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 text-indigo-600 text-xs font-semibold rounded-full border border-indigo-100">
          <TrendingUp className="w-3.5 h-3.5" /> Live data
        </span>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-4 gap-4 mb-8">
        <StatCard label="Total Videos"  value={String(summary.totalVideos)}     sub={`${summary.departmentCount} departments`}        icon={Video}        color="bg-indigo-50 text-indigo-600"  delay={0} />
        <StatCard label="Storage Used"  value={formatBytes(summary.storageBytes)} sub="across all videos"                              icon={HardDrive}    color="bg-slate-100 text-slate-500"   delay={60} />
        <StatCard label="Ready"         value={String(summary.readyCount)}       sub={`${readyPct}% of library`}                      icon={CheckCircle2} color="bg-emerald-50 text-emerald-600" delay={120} />
        <StatCard label="Departments"   value={String(summary.departmentCount)}  sub={`${summary.transcodingCount} transcoding now`}  icon={Building2}    color="bg-violet-50 text-violet-600"  delay={180} />
      </div>

      {/* Upload trend + Status donut */}
      <div className="grid grid-cols-3 gap-6 mb-6">
        {/* Upload trend — 2/3 width */}
        <div className="col-span-2 bg-white rounded-2xl border border-slate-200 p-6">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="font-semibold text-slate-800">Upload Activity</h2>
              <p className="text-xs text-slate-400 mt-0.5">Videos uploaded per day · last 30 days</p>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={trendData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="uploadGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%"  stopColor="#6366f1" stopOpacity={0.15} />
                  <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 11, fill: "#94a3b8" }}
                tickLine={false}
                axisLine={false}
                interval={4}
              />
              <YAxis
                tick={{ fontSize: 11, fill: "#94a3b8" }}
                tickLine={false}
                axisLine={false}
                allowDecimals={false}
              />
              <Tooltip content={<AreaTooltip />} cursor={{ stroke: "#6366f1", strokeWidth: 1, strokeDasharray: "4 4" }} />
              <Area
                type="monotone"
                dataKey="uploads"
                stroke="#6366f1"
                strokeWidth={2.5}
                fill="url(#uploadGrad)"
                dot={false}
                activeDot={{ r: 5, fill: "#6366f1", strokeWidth: 0 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Status donut — 1/3 width */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6">
          <h2 className="font-semibold text-slate-800 mb-1">Status Distribution</h2>
          <p className="text-xs text-slate-400 mb-4">Current library breakdown</p>
          <ResponsiveContainer width="100%" height={160}>
            <PieChart>
              <Pie
                data={byStatus}
                dataKey="count"
                nameKey="status"
                cx="50%"
                cy="50%"
                innerRadius={48}
                outerRadius={72}
                paddingAngle={3}
                strokeWidth={0}
              >
                {byStatus.map((entry) => (
                  <Cell key={entry.status} fill={STATUS_COLORS[entry.status] ?? "#94a3b8"} />
                ))}
              </Pie>
              <Tooltip
                formatter={(v: number, name: string) => [`${v} videos`, name]}
                contentStyle={{ borderRadius: "12px", border: "1px solid #e2e8f0", fontSize: 12 }}
              />
            </PieChart>
          </ResponsiveContainer>
          {/* Legend */}
          <div className="space-y-2 mt-2">
            {byStatus.map((s) => (
              <div key={s.status} className="flex items-center justify-between text-sm">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: STATUS_COLORS[s.status] ?? "#94a3b8" }} />
                  <span className="text-slate-600 capitalize">{s.status}</span>
                </div>
                <span className="font-semibold text-slate-800 tabular-nums">{s.count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Department breakdown */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6">
        <div className="mb-6">
          <h2 className="font-semibold text-slate-800">Department Breakdown</h2>
          <p className="text-xs text-slate-400 mt-0.5">Videos and storage by department</p>
        </div>
        <div className="grid grid-cols-2 gap-8">
          {/* Bar chart */}
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={deptChartData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }} barCategoryGap="35%">
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              <XAxis dataKey="dept" tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 11, fill: "#94a3b8" }} tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip content={<BarTooltip />} cursor={{ fill: "#f8fafc" }} />
              <Bar dataKey="videos" radius={[6, 6, 0, 0]} maxBarSize={48}>
                {deptChartData.map((_, i) => (
                  <Cell key={i} fill={DEPT_COLORS[i % DEPT_COLORS.length]} />
                ))}
              </Bar>
              <Bar dataKey="storage" hide />
            </BarChart>
          </ResponsiveContainer>

          {/* Dept list with storage bars */}
          <div className="space-y-4 self-center">
            {byDepartment.map((d, i) => {
              const maxStorage = Math.max(...byDepartment.map((x) => x.storageBytes));
              const pct = maxStorage > 0 ? (d.storageBytes / maxStorage) * 100 : 0;
              return (
                <div key={d.department}>
                  <div className="flex items-center justify-between text-sm mb-1.5">
                    <span className="font-medium text-slate-700 truncate max-w-[180px]">{d.department}</span>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-slate-400 text-xs">{d.count} videos</span>
                      <span className="font-semibold text-slate-700 text-xs tabular-nums w-16 text-right">{formatBytes(d.storageBytes)}</span>
                    </div>
                  </div>
                  <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-700"
                      style={{ width: `${pct}%`, background: DEPT_COLORS[i % DEPT_COLORS.length] }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
