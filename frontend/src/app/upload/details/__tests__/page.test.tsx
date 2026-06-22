import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import UploadDetailsPage from "../page";
import { api } from "@/lib/api";

const mockPush = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
}));

jest.mock("@/lib/api", () => ({
  api: {
    createVideo: jest.fn(),
  },
}));

const mockCreatedVideo = {
  id: "video-123",
  title: "Algo Lecture 1",
  course: "CS101",
  department: "Computer Science",
  description: "",
  language: "English",
  status: "pending" as const,
  file_size_bytes: null,
  original_filename: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  (api.createVideo as jest.Mock).mockResolvedValue(mockCreatedVideo);
});

describe("UploadDetailsPage — Step 1", () => {
  it("renders step indicator with Step 1 active and Step 2 inactive", () => {
    render(<UploadDetailsPage />);
    expect(
      screen.getByRole("heading", { name: /video details/i })
    ).toBeInTheDocument();
    expect(screen.getByText("Select File")).toBeInTheDocument();
  });

  it("renders all required form fields", () => {
    render(<UploadDetailsPage />);
    expect(
      screen.getByPlaceholderText(/introduction to algorithms/i)
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/cs101/i)).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(/computer science/i)
    ).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(/brief description/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("renders the Next button", () => {
    render(<UploadDetailsPage />);
    expect(
      screen.getByRole("button", { name: /next/i })
    ).toBeInTheDocument();
  });

  it("shows validation errors when Next is clicked with empty required fields", async () => {
    const user = userEvent.setup();
    render(<UploadDetailsPage />);
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(
      await screen.findByText(/title is required/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/course code is required/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/department is required/i)
    ).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("does not show errors when all required fields are filled", async () => {
    const user = userEvent.setup();
    render(<UploadDetailsPage />);
    await user.type(
      screen.getByPlaceholderText(/introduction to algorithms/i),
      "Algo Lecture 1"
    );
    await user.type(screen.getByPlaceholderText(/cs101/i), "CS101");
    await user.type(
      screen.getByPlaceholderText(/computer science/i),
      "Computer Science"
    );
    await user.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() =>
      expect(screen.queryByText(/is required/i)).not.toBeInTheDocument()
    );
  });

  it("calls api.createVideo with trimmed and uppercased values", async () => {
    const user = userEvent.setup();
    render(<UploadDetailsPage />);
    await user.type(
      screen.getByPlaceholderText(/introduction to algorithms/i),
      "  Algo Lecture 1  "
    );
    await user.type(screen.getByPlaceholderText(/cs101/i), "cs101");
    await user.type(
      screen.getByPlaceholderText(/computer science/i),
      "  Computer Science  "
    );
    await user.click(screen.getByRole("button", { name: /next/i }));

    await waitFor(() =>
      expect(api.createVideo as jest.Mock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Algo Lecture 1",
          course: "CS101",
          department: "Computer Science",
        })
      )
    );
  });

  it("saves pending video to sessionStorage and navigates to /upload/file", async () => {
    const user = userEvent.setup();
    render(<UploadDetailsPage />);

    await user.type(
      screen.getByPlaceholderText(/introduction to algorithms/i),
      "Algo Lecture 1"
    );
    await user.type(screen.getByPlaceholderText(/cs101/i), "cs101");
    await user.type(
      screen.getByPlaceholderText(/computer science/i),
      "Computer Science"
    );
    await user.click(screen.getByRole("button", { name: /next/i }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith("/upload/file")
    );

    const stored = JSON.parse(
      sessionStorage.getItem("vod_pending_video") ?? "{}"
    );
    expect(stored.id).toBe("video-123");
    expect(stored.title).toBe("Algo Lecture 1");
    expect(stored.course).toBe("CS101");
  });

  it("shows an API error alert when createVideo fails", async () => {
    (api.createVideo as jest.Mock).mockRejectedValue(
      new Error("Server unavailable")
    );
    const user = userEvent.setup();
    render(<UploadDetailsPage />);

    await user.type(
      screen.getByPlaceholderText(/introduction to algorithms/i),
      "Algo Lecture 1"
    );
    await user.type(screen.getByPlaceholderText(/cs101/i), "CS101");
    await user.type(
      screen.getByPlaceholderText(/computer science/i),
      "Computer Science"
    );
    await user.click(screen.getByRole("button", { name: /next/i }));

    expect(
      await screen.findByRole("alert")
    ).toHaveTextContent(/server unavailable/i);
    expect(mockPush).not.toHaveBeenCalled();
  });
});
