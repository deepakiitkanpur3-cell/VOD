import { render, screen, waitFor } from "@testing-library/react";
import DashboardPage from "../page";
import { api } from "@/lib/api";

const mockReplace = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), replace: mockReplace, back: jest.fn() }),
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
  jest.spyOn(Storage.prototype, "getItem").mockReturnValue("fake-token");
  (api.getVideos as jest.Mock).mockResolvedValue(mockVideos);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("DashboardPage", () => {
  it("renders the Video Library heading", () => {
    render(<DashboardPage />);
    expect(
      screen.getByRole("heading", { name: /video library/i })
    ).toBeInTheDocument();
  });

  it("renders the Upload Video button that points to /upload/details", () => {
    render(<DashboardPage />);
    const link = screen.getByRole("link", { name: /upload video/i });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute("href", "/upload/details");
  });

  it("renders all three stat card labels", () => {
    render(<DashboardPage />);
    expect(screen.getByText("Total Videos")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByText("Storage Used")).toBeInTheDocument();
  });

  it("renders the video grid with course and status visible after loading", async () => {
    render(<DashboardPage />);
    await waitFor(() =>
      expect(screen.getByText("Introduction to Algorithms")).toBeInTheDocument()
    );
    expect(screen.getByText("CS101")).toBeInTheDocument();
    // "Ready" appears in the stat card label and the filter chip
    expect(screen.getAllByText(/^ready$/i).length).toBeGreaterThan(0);
  });

  it("renders video rows returned by the API", async () => {
    render(<DashboardPage />);
    await waitFor(() =>
      expect(
        screen.getByText("Introduction to Algorithms")
      ).toBeInTheDocument()
    );
    expect(screen.getByText("CS101")).toBeInTheDocument();
  });

  it("redirects to /login when no token is present", async () => {
    jest.spyOn(Storage.prototype, "getItem").mockReturnValue(null);
    render(<DashboardPage />);
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("/login")
    );
  });

  it("shows empty state when no videos exist", async () => {
    (api.getVideos as jest.Mock).mockResolvedValue([]);
    render(<DashboardPage />);
    await waitFor(() =>
      expect(screen.getByText(/no videos yet/i)).toBeInTheDocument()
    );
  });

  it("shows an error message when the API call fails", async () => {
    (api.getVideos as jest.Mock).mockRejectedValue(
      new Error("Network error")
    );
    render(<DashboardPage />);
    await waitFor(() =>
      expect(screen.getByText(/network error/i)).toBeInTheDocument()
    );
  });
});
