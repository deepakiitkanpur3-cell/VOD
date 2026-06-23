"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LayoutDashboard, Video, BarChart2, Users, Play, LogOut } from "lucide-react";
import { api } from "@/lib/api";

const nav = [
  { href: "/dashboard",      label: "Dashboard",    icon: LayoutDashboard },
  { href: "/upload/details", label: "Upload Video", icon: Video },
  { href: "/analytics",      label: "Analytics",    icon: BarChart2 },
  { href: "/team",           label: "Team",         icon: Users },
];

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const [userEmail, setUserEmail] = useState("admin@iitk.ac.in");
  const [initials, setInitials] = useState("A");

  useEffect(() => {
    try {
      const raw = localStorage.getItem("vod_user");
      if (raw) {
        const user = JSON.parse(raw) as { email: string };
        setUserEmail(user.email);
        setInitials(user.email[0].toUpperCase());
      }
    } catch {
      // keep defaults
    }
  }, []);

  async function handleLogout() {
    await api.logout();
    router.push("/login");
  }

  return (
    <aside className="w-64 min-h-screen bg-white border-r border-slate-200 flex flex-col shrink-0">
      {/* Logo */}
      <div className="flex items-center gap-3 px-6 py-5 border-b border-slate-100">
        <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center shadow-sm">
          <Play className="w-4 h-4 text-white fill-white" />
        </div>
        <div>
          <p className="text-sm font-bold text-slate-900 leading-tight">VOD Platform</p>
          <p className="text-xs text-indigo-500 font-medium leading-tight">IIT Kanpur</p>
        </div>
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 py-4 space-y-0.5">
        {nav.map(({ href, label, icon: Icon }) => {
          const active =
            href === "/dashboard"
              ? pathname === "/dashboard" || pathname.startsWith("/dashboard/videos")
              : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              className={`group flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-150 ${
                active
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-500 hover:text-slate-900 hover:bg-slate-50"
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 transition-colors ${active ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-600"}`} />
              {label}
              {active && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-indigo-600" />}
            </Link>
          );
        })}
      </nav>

      {/* User */}
      <div className="px-3 py-4 border-t border-slate-100">
        <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-slate-50 transition-colors group">
          <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center text-xs font-bold text-indigo-700 shrink-0 ring-2 ring-indigo-100">
            {initials}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-800 truncate">{userEmail}</p>
            <p className="text-xs text-slate-400">Admin</p>
          </div>
          <button
            onClick={handleLogout}
            title="Sign out"
            className="opacity-0 group-hover:opacity-100 transition-opacity text-slate-400 hover:text-red-500"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
