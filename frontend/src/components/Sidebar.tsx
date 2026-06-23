"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LayoutDashboard, Video, BarChart2, Key, Play } from "lucide-react";

const nav = [
  { href: "/dashboard",      label: "Dashboard",    icon: LayoutDashboard },
  { href: "/upload/details", label: "Upload Video", icon: Video },
  { href: "/analytics",      label: "Analytics",    icon: BarChart2 },
  { href: "/api-keys",       label: "API Keys",     icon: Key },
];

export default function Sidebar() {
  const pathname = usePathname();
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

  return (
    <aside className="w-60 min-h-screen bg-slate-900 flex flex-col shrink-0">
      <div className="flex items-center gap-2.5 px-5 py-5 border-b border-slate-700">
        <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center">
          <Play className="w-4 h-4 text-white fill-white" />
        </div>
        <div>
          <p className="text-sm font-bold text-white leading-tight">VOD Platform</p>
          <p className="text-xs text-slate-400 leading-tight">IIT Kanpur</p>
        </div>
      </div>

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
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                active
                  ? "bg-blue-600 text-white"
                  : "text-slate-400 hover:text-white hover:bg-slate-800"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {label}
            </Link>
          );
        })}
      </nav>

      <div className="px-4 py-4 border-t border-slate-700">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center text-xs font-bold text-white">
            {initials}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium text-white">Admin</p>
            <p className="text-xs text-slate-400 truncate">{userEmail}</p>
          </div>
        </div>
      </div>
    </aside>
  );
}
