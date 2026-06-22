import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import UploadFilePage from "../page";
import { api } from "@/lib/api";

jest.mock("next/navigation", () => {
  // Stable object — same reference on every useRouter() call.
  // Returning a new object each call makes useEffect([router]) re-run on every render.
  const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
  return { useRouter: () => router };
});

jest.mock("@/lib/api", () => ({
  api: {
    uploadFile: jest.fn(),
  },
}));

const getMockRouter = () =>
  (
    jest.requireMock("next/navigation") as {
      useRouter: () => { push: jest.Mock; replace: jest.Mock };
    }
  ).useRouter();

const VALID_PENDING = JSON.stringify({
  id: "video-123",
  title: "Algo Lecture 1",
  course: "CS101",
  department: "Computer Science",
  language: "English",
});

const mockUploadedVideo = {
  id: "video-123",
  title: "Algo Lecture 1",
  course: "CS101",
  department: "Computer Science",
  description: "",
  language: "English",
  status: "ready" as const,
  file_size_bytes: 1024,
  original_filename: "lecture.mp4",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

// TEST TYPE: unit
// COVERS: upload/file/page.tsx — drag-drop handler, clear-file handler, upload error path
// MUST FAIL BEFORE FIX: no — all three additions test existing implemented behaviour

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  (api.uploadFile as jest.Mock).mockResolvedValue(mockUploadedVideo);
});

afterEach(() => {
  jest.useRealTimers();
});

describe("UploadFilePage — Step 2", () => {
  it("redirects to /upload/details when sessionStorage has no details", async () => {
    render(<UploadFilePage />);
    await waitFor(() =>
      expect(getMockRouter().replace).toHaveBeenCalledWith("/upload/details")
    );
  });

  it("renders the file drop zone when details are present", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    render(<UploadFilePage />);
    await waitFor(() =>
      expect(
        screen.getByText(/drag & drop a video file here/i)
      ).toBeInTheDocument()
    );
  });

  it("shows the video details summary from sessionStorage", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    render(<UploadFilePage />);
    await waitFor(() =>
      expect(screen.getByText("Algo Lecture 1")).toBeInTheDocument()
    );
    expect(screen.getByText(/cs101/i)).toBeInTheDocument();
  });

  it("Upload Video button is disabled when no file is selected", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    render(<UploadFilePage />);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /upload video/i })
      ).toBeInTheDocument()
    );
    expect(
      screen.getByRole("button", { name: /upload video/i })
    ).toBeDisabled();
  });

  it("enables Upload Video button after a valid video file is selected", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    const user = userEvent.setup();
    render(<UploadFilePage />);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /upload video/i })
      ).toBeInTheDocument()
    );

    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(["video content"], "lecture.mp4", {
      type: "video/mp4",
    });
    await user.upload(input, file);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /upload video/i })
      ).not.toBeDisabled()
    );
  });

  it("shows an error for a disallowed file type", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    render(<UploadFilePage />);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /upload video/i })
      ).toBeInTheDocument()
    );

    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(["data"], "malware.exe", {
      type: "application/octet-stream",
    });
    // fireEvent bypasses userEvent's accept-attribute filtering so client-side validation runs
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByRole("alert")).toHaveTextContent(/not allowed/i);
    expect(
      screen.getByRole("button", { name: /upload video/i })
    ).toBeDisabled();
  });

  it("shows an error for a file that exceeds 10 GB", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    const user = userEvent.setup();
    render(<UploadFilePage />);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /upload video/i })
      ).toBeInTheDocument()
    );

    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(["x"], "huge.mp4", { type: "video/mp4" });
    Object.defineProperty(file, "size", {
      value: 11 * 1024 * 1024 * 1024,
    });
    await user.upload(input, file);

    expect(await screen.findByRole("alert")).toHaveTextContent(/10 gb limit/i);
  });

  it("shows a progress bar and success screen after upload completes", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    const user = userEvent.setup();

    // Deferred promise — no fake timers needed (avoids runAllTimers OOM with waitFor's setInterval)
    let resolveUpload: (v: typeof mockUploadedVideo) => void = () => {};
    (api.uploadFile as jest.Mock).mockImplementation(
      () =>
        new Promise<typeof mockUploadedVideo>((resolve) => {
          resolveUpload = resolve;
        })
    );

    render(<UploadFilePage />);

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /upload video/i })
      ).toBeInTheDocument()
    );

    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(["video content"], "lecture.mp4", {
      type: "video/mp4",
    });
    await user.upload(input, file);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /upload video/i })
      ).not.toBeDisabled()
    );

    await user.click(screen.getByRole("button", { name: /upload video/i }));
    expect(
      await screen.findByText(/uploading to server/i)
    ).toBeInTheDocument();

    await act(async () => {
      resolveUpload(mockUploadedVideo);
    });

    await waitFor(() =>
      expect(
        screen.getByText(/video saved successfully/i)
      ).toBeInTheDocument()
    );
  });

  // ── COV-02: drag-drop handler ──────────────────────────────────────────────
  // handleDrop() (page.tsx:60–65) was at 0% function coverage.
  // The drag event path is the primary desktop UX and must be exercised.

  it('given a valid video file dragged onto the drop zone, when dropped, then the file name is shown and upload button is enabled', async () => {
    // Arrange
    sessionStorage.setItem('vod_pending_video', VALID_PENDING);
    render(<UploadFilePage />);
    await waitFor(() => screen.getByText(/drag & drop a video file here/i));

    const dropTarget = screen.getByText(/drag & drop a video file here/i)
      .closest('[class*="rounded-xl border-2"]') as HTMLElement;
    const file = new File(['video content'], 'lecture.mp4', { type: 'video/mp4' });

    // Act
    fireEvent.drop(dropTarget, {
      dataTransfer: { files: [file] },
    });

    // Assert
    await waitFor(() =>
      expect(screen.getByText('lecture.mp4')).toBeInTheDocument()
    );
    expect(
      screen.getByRole('button', { name: /upload video/i })
    ).not.toBeDisabled();
  });

  // ── COV-02: clear-file handler ─────────────────────────────────────────────
  // clearFile() (page.tsx:72–77) was at 0% function coverage.
  // The × button is the primary way to deselect a file before uploading.

  it('given a file has been selected, when the clear button is clicked, then the drop zone resets to idle state', async () => {
    // Arrange — select a file first via the hidden input
    sessionStorage.setItem('vod_pending_video', VALID_PENDING);
    const user = userEvent.setup();
    render(<UploadFilePage />);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /upload video/i })).toBeInTheDocument()
    );

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(['v'], 'lecture.mp4', { type: 'video/mp4' }));
    await waitFor(() => screen.getByText('lecture.mp4'));

    // Act — click the × (clear) button; it sits at absolute top-3 right-3 inside the drop zone
    const clearBtn = document.querySelector('button.absolute') as HTMLButtonElement;
    await user.click(clearBtn);

    // Assert
    await waitFor(() =>
      expect(screen.queryByText('lecture.mp4')).not.toBeInTheDocument()
    );
    expect(screen.getByText(/drag & drop a video file here/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /upload video/i })).toBeDisabled();
  });

  // ── COV-02: upload error path ──────────────────────────────────────────────
  // The catch block in handleUpload() (page.tsx:89–92) was at 0% coverage.
  // A server rejection must surface to the user, not swallow silently.

  it('given the upload API rejects with an error message, when the user submits a file, then the error message is displayed', async () => {
    // Arrange
    sessionStorage.setItem('vod_pending_video', VALID_PENDING);
    (api.uploadFile as jest.Mock).mockRejectedValueOnce(
      new Error('File type rejected by server')
    );
    const user = userEvent.setup();
    render(<UploadFilePage />);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /upload video/i })).toBeInTheDocument()
    );

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(['v'], 'lecture.mp4', { type: 'video/mp4' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /upload video/i })).not.toBeDisabled()
    );

    // Act
    await user.click(screen.getByRole('button', { name: /upload video/i }));

    // Assert
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/file type rejected by server/i)
    );
    expect(screen.queryByText(/video saved successfully/i)).not.toBeInTheDocument();
  });
});
