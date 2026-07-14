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
    mediaToken: jest.fn(),
    thumbnailUrl: jest.fn((id: string) => `/api/videos/${id}/thumbnail`),
  },
}));

const mockVideos = [
  {
    id: "vid-1",
    title: "Introduction to Algorithms",
    description: "Intro lecture",
    status: "ready" as const,
    file_size_bytes: 104857600,
    original_filename: "algo.mp4",
    // Set so the grid actually renders an <img> — the thumbnail URL is where the
    // media token has to show up instead of the access token.
    thumbnail_path: "/uploads/thumbs/vid-1.jpg",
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
  (api.mediaToken as jest.Mock).mockResolvedValue("fake-media-token");
});

async function renderPage() {
  const jsx = await DashboardPage();
  return render(jsx as React.ReactElement);
}

describe("DashboardPage", () => {
  // The access token is httpOnly precisely so it never reaches the browser. Thumbnail
  // URLs are rendered into the DOM, so what goes in them must be the read-only media
  // token — never `fake-token`, the access token from the cookie.
  it("builds thumbnail URLs from the media token, never the access token", async () => {
    await renderPage();

    expect(api.mediaToken).toHaveBeenCalledWith("fake-token");
    const tokensUsed = (api.thumbnailUrl as jest.Mock).mock.calls.map(([, token]) => token);
    expect(tokensUsed.length).toBeGreaterThan(0);
    expect(tokensUsed).not.toContain("fake-token");
    expect(new Set(tokensUsed)).toEqual(new Set(["fake-media-token"]));
  });

  it("still renders the library when minting the media token fails", async () => {
    (api.mediaToken as jest.Mock).mockRejectedValue(new Error("mint failed"));
    await renderPage();
    expect(
      screen.getByRole("heading", { name: /video library/i })
    ).toBeInTheDocument();
    expect(screen.getByText("Introduction to Algorithms")).toBeInTheDocument();
  });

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

  it("renders the video grid with title and status visible after loading", async () => {
    await renderPage();
    await waitFor(() =>
      expect(screen.getByText("Introduction to Algorithms")).toBeInTheDocument()
    );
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
