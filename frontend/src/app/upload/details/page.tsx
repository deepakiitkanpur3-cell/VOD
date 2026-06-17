"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { api } from "@/lib/api";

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
      // Pass the video id + summary to the file-pick step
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
    <div className="p-8 max-w-xl">
      <div className="flex items-center gap-2 mb-8">
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">1</span>
          <span className="text-sm font-semibold text-blue-600">Video Details</span>
        </div>
        <div className="flex-1 h-px bg-slate-300 mx-2" />
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-full bg-slate-200 text-slate-500 text-xs font-bold flex items-center justify-center">2</span>
          <span className="text-sm font-medium text-slate-400">Select File</span>
        </div>
      </div>

      <h1 className="text-2xl font-bold text-slate-800 mb-1">Video Details</h1>
      <p className="text-slate-500 text-sm mb-6">Fill in the information about the lecture video</p>

      {apiError && (
        <div role="alert" className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {apiError}
        </div>
      )}

      <form onSubmit={handleNext} noValidate className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1.5">
            Video Title <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            value={form.title}
            onChange={(e) => field("title", e.target.value)}
            placeholder="e.g. Introduction to Algorithms"
            maxLength={200}
            className={`w-full px-4 py-2.5 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition ${
              errors.title ? "border-red-400 bg-red-50" : "border-slate-300"
            }`}
          />
          {errors.title && <p className="text-xs text-red-500 mt-1">{errors.title}</p>}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Course Code <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={form.course}
              onChange={(e) => field("course", e.target.value)}
              placeholder="e.g. CS101"
              maxLength={20}
              className={`w-full px-4 py-2.5 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition ${
                errors.course ? "border-red-400 bg-red-50" : "border-slate-300"
              }`}
            />
            {errors.course && <p className="text-xs text-red-500 mt-1">{errors.course}</p>}
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Department <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={form.department}
              onChange={(e) => field("department", e.target.value)}
              placeholder="e.g. Computer Science"
              maxLength={100}
              className={`w-full px-4 py-2.5 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition ${
                errors.department ? "border-red-400 bg-red-50" : "border-slate-300"
              }`}
            />
            {errors.department && <p className="text-xs text-red-500 mt-1">{errors.department}</p>}
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1.5">
            Description <span className="text-slate-400 font-normal">(optional)</span>
          </label>
          <textarea
            value={form.description}
            onChange={(e) => field("description", e.target.value)}
            placeholder="Brief description of this lecture…"
            rows={3}
            className="w-full px-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition resize-none"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1.5">Language</label>
          <select
            value={form.language}
            onChange={(e) => field("language", e.target.value)}
            className="w-full px-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white transition"
          >
            <option>English</option>
            <option>Hindi</option>
            <option>English + Hindi</option>
          </select>
        </div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white font-semibold text-sm rounded-lg transition"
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
        </div>
      </form>
    </div>
  );
}
