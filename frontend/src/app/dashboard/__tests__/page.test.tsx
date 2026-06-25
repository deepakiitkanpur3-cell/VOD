import { render, screen, waitFor } from "@testing-library/react";
import DashboardPage from "../page";
import { api } from "@/lib/api";
import { cookies } from "next/headers";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  redirect: (url: string) => { throw new Error(url); },
}));

jest.mock("next/headers", () => ({
  cookies: jest.fn(),
}));

jest.mock("@/lib/api", () => ({
  api: {
    getVideos: jest.fn(),
  },
}));

const mockVideos = [
  {
    id: "vid-1",
    title: "Introduction to Algorithms",
    course: "CS101",
    department: "Computer Science",
    description: "Intro lecture",
    language: "English",
    status: "ready" as const,
    file_size_bytes: 104857600,
    original_filename: "algo.mp4",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
];

beforeEach(() => {
  jest.clearAllMocks();
  (cookies as jest.Mock).mockResolvedValue({
    get: (name: string) =>
      name === "vod_token" ? { name: "vod_token", value: "fake-token" } : undefined,
  });
  (api.getVideos as jest.Mock).mockResolvedValue(mockVideos);
});

async function renderPage() {
  const jsx = await DashboardPage();
  return render(jsx as React.ReactElement);
}

describe("DashboardPage", () => {
  it("renders the Video Library heading", async () => {
    await renderPage();
    expect(
      screen.getByRole("heading", { name: /video library/i })
    ).toBeInTheDocument();
  });

  it("renders the Upload Video button that points to /upload/details", async () => {
    await renderPage();
    const link = screen.getByRole("link", { name: /upload video/i });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute("href", "/upload/details");
  });

  it("renders all three stat card labels", async () => {
    await renderPage();
    expect(screen.getByText("Total Videos")).toBeInTheDocument();
    expect(screen.getAllByText("Ready").length).toBeGreaterThan(0);
    expect(screen.getByText("Storage Used")).toBeInTheDocument();
  });

  it("renders the video grid with course and status visible after loading", async () => {
    await renderPage();
    await waitFor(() =>
      expect(screen.getByText("Introduction to Algorithms")).toBeInTheDocument()
    );
    expect(screen.getByText("CS101")).toBeInTheDocument();
    // "Ready" appears in the stat card label and the video status badge
    expect(screen.getAllByText(/^ready$/i).length).toBeGreaterThan(0);
  });

  it("renders video rows returned by the API", async () => {
    await renderPage();
    await waitFor(() =>
      expect(
        screen.getByText("Introduction to Algorithms")
      ).toBeInTheDocument()
    );
    expect(screen.getByText("CS101")).toBeInTheDocument();
  });

  it("redirects to /login when no token is present", async () => {
    (cookies as jest.Mock).mockResolvedValue({ get: () => undefined });
    await expect(DashboardPage()).rejects.toThrow("/login");
  });

  it("shows empty state when no videos exist", async () => {
    (api.getVideos as jest.Mock).mockResolvedValue([]);
    await renderPage();
    await waitFor(() =>
      expect(screen.getByText(/no videos yet/i)).toBeInTheDocument()
    );
  });

  it("shows an error message when the API call fails", async () => {
    (api.getVideos as jest.Mock).mockRejectedValue(
      new Error("Network error")
    );
    await renderPage();
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/network error/i)
    );
  });
});
