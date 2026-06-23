"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, ChevronLeft, FileVideo, Globe, BookOpen } from "lucide-react";
import Link from "next/link";
import { api } from "@/lib/api";

function Stepper({ step }: { step: 1 | 2 }) {
  return (
    <div className="flex items-center gap-0 mb-10">
      {/* Step 1 */}
      <div className="flex items-center gap-2.5">
        <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-colors ${
          step === 1 ? "bg-indigo-600 text-white shadow-sm shadow-indigo-200" : "bg-emerald-500 text-white"
        }`}>
          {step > 1 ? "✓" : "1"}
        </div>
        <span className={`text-sm font-semibold ${step === 1 ? "text-indigo-600" : "text-emerald-600"}`}>
          Video Details
        </span>
      </div>

      {/* Connector */}
      <div className="flex-1 mx-4 h-px bg-slate-200 relative">
        <div className={`absolute inset-y-0 left-0 bg-indigo-600 transition-all duration-500 ${step > 1 ? "w-full" : "w-0"}`} />
      </div>

      {/* Step 2 */}
      <div className="flex items-center gap-2.5">
        <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-colors ${
          step === 2 ? "bg-indigo-600 text-white shadow-sm shadow-indigo-200" : "bg-slate-200 text-slate-500"
        }`}>
          2
        </div>
        <span className={`text-sm font-medium ${step === 2 ? "text-indigo-600 font-semibold" : "text-slate-400"}`}>
          Select File
        </span>
      </div>
    </div>
  );
}

const INPUT_BASE = "w-full px-3.5 py-2.5 text-sm border rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition text-slate-900 placeholder:text-slate-400 bg-white";
const INPUT_ERROR = "border-red-300 bg-red-50 focus:ring-red-400";
const INPUT_NORMAL = "border-slate-200 hover:border-slate-300";

export default function UploadDetailsPage() {
  const router = useRouter();

  const [form, setForm] = useState({
    title: "",
    course: "",
    department: "",
    description: "",
    language: "English",
  });
  const [errors, setErrors] = useState<Partial<typeof form>>({});
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState("");

  function validate() {
    const e: Partial<typeof form> = {};
    if (!form.title.trim())      e.title      = "Title is required";
    if (!form.course.trim())     e.course     = "Course code is required";
    if (!form.department.trim()) e.department = "Department is required";
    return e;
  }

  async function handleNext(e: React.FormEvent) {
    e.preventDefault();
    setApiError("");
    const errs = validate();
    if (Object.keys(errs).length > 0) { setErrors(errs); return; }

    setSubmitting(true);
    try {
      const video = await api.createVideo({
        title:       form.title.trim(),
        course:      form.course.trim().toUpperCase(),
        department:  form.department.trim(),
        description: form.description.trim(),
        language:    form.language,
      });
      sessionStorage.setItem("vod_pending_video", JSON.stringify({
        id:         video.id,
        title:      video.title,
        course:     video.course,
        department: video.department,
        language:   video.language,
      }));
      router.push("/upload/file");
    } catch (err: unknown) {
      setApiError(err instanceof Error ? err.message : "Failed to save details");
    } finally {
      setSubmitting(false);
    }
  }

  function field(key: keyof typeof form, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  return (
    <div className="p-8 max-w-2xl animate-fade-up">
      {/* Back link */}
      <Link
        href="/dashboard"
        className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-indigo-600 transition-colors mb-6"
      >
        <ChevronLeft className="w-4 h-4" /> Dashboard
      </Link>

      <Stepper step={1} />

      <div className="mb-7">
        <h1 className="text-2xl font-bold text-slate-900 mb-1">Video Details</h1>
        <p className="text-slate-500 text-sm">Fill in the information about the lecture video</p>
      </div>

      {apiError && (
        <div role="alert" className="mb-5 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700 flex items-center gap-2">
          <span className="shrink-0">⚠</span> {apiError}
        </div>
      )}

      <form onSubmit={handleNext} noValidate className="bg-white rounded-2xl border border-slate-200 shadow-sm p-7 space-y-6">

        {/* Title */}
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1.5">
            Video Title <span className="text-red-400">*</span>
          </label>
          <div className="relative">
            <FileVideo className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={form.title}
              onChange={(e) => field("title", e.target.value)}
              placeholder="e.g. Introduction to Algorithms"
              maxLength={200}
              className={`${INPUT_BASE} pl-10 ${errors.title ? INPUT_ERROR : INPUT_NORMAL}`}
            />
            <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs text-slate-300 tabular-nums">
              {form.title.length}/200
            </span>
          </div>
          {errors.title && <p className="text-xs text-red-500 mt-1.5 flex items-center gap-1"><span>⚠</span> {errors.title}</p>}
        </div>

        {/* Course + Department */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Course Code <span className="text-red-400">*</span>
            </label>
            <div className="relative">
              <BookOpen className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={form.course}
                onChange={(e) => field("course", e.target.value)}
                placeholder="e.g. CS101"
                maxLength={20}
                className={`${INPUT_BASE} pl-10 uppercase font-mono ${errors.course ? INPUT_ERROR : INPUT_NORMAL}`}
              />
            </div>
            {errors.course && <p className="text-xs text-red-500 mt-1.5">{errors.course}</p>}
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Department <span className="text-red-400">*</span>
            </label>
            <input
              type="text"
              value={form.department}
              onChange={(e) => field("department", e.target.value)}
              placeholder="e.g. Computer Science"
              maxLength={100}
              className={`${INPUT_BASE} ${errors.department ? INPUT_ERROR : INPUT_NORMAL}`}
            />
            {errors.department && <p className="text-xs text-red-500 mt-1.5">{errors.department}</p>}
          </div>
        </div>

        {/* Description */}
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1.5">
            Description <span className="text-slate-400 font-normal text-xs">(optional)</span>
          </label>
          <textarea
            value={form.description}
            onChange={(e) => field("description", e.target.value)}
            placeholder="Brief description of this lecture…"
            rows={3}
            maxLength={2000}
            className={`${INPUT_BASE} resize-none leading-relaxed ${INPUT_NORMAL}`}
          />
          <p className="text-xs text-slate-300 text-right mt-1 tabular-nums">{form.description.length}/2000</p>
        </div>

        {/* Language */}
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1.5">
            <Globe className="inline w-3.5 h-3.5 mr-1 text-slate-400" />
            Language
          </label>
          <select
            value={form.language}
            onChange={(e) => field("language", e.target.value)}
            className={`${INPUT_BASE} ${INPUT_NORMAL} appearance-none cursor-pointer`}
          >
            <option>English</option>
            <option>Hindi</option>
            <option>English + Hindi</option>
          </select>
        </div>

        {/* Divider */}
        <div className="border-t border-slate-100 pt-2">
          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold text-sm rounded-xl transition-colors shadow-sm"
          >
            {submitting ? (
              <>
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Saving…
              </>
            ) : (
              <>
                Next <ChevronRight className="w-4 h-4" />
              </>
            )}
          </button>
          <p className="text-xs text-slate-400 text-center mt-3">
            <span className="text-red-400">*</span> Required fields
          </p>
        </div>
      </form>
    </div>
  );
}
