import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import UploadFilePage from "../page";
import { api } from "@/lib/api";
import {
  countChunks,
  findFirstMissingChunk,
  CHUNK_SIZE,
} from "../_components/UploadFileClient";

jest.mock("next/navigation", () => {
  const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
  return { useRouter: () => router };
});

jest.mock("@/lib/api", () => ({
  api: {
    initUpload:      jest.fn(),
    uploadChunk:     jest.fn(),
    getVideoStatus:  jest.fn(),
    getUploadStatus: jest.fn(),
    uploadThumbnail: jest.fn(),
    // legacy method kept so existing mock shape doesn't break anything
    uploadFile:      jest.fn(),
  },
}));

// jsdom doesn't implement these — the thumbnail preview calls them synchronously on selection
global.URL.createObjectURL = jest.fn(() => "blob:mock-thumbnail-url");
global.URL.revokeObjectURL = jest.fn();

const getMockRouter = () =>
  (
    jest.requireMock("next/navigation") as {
      useRouter: () => { push: jest.Mock; replace: jest.Mock };
    }
  ).useRouter();

const VALID_PENDING = JSON.stringify({
  id: "video-123",
  title: "Algo Lecture 1",
});

// ── Pure utility tests (no React rendering) ──────────────────────────────────

describe("Chunk utility functions", () => {
  it("countChunks: 12 MB file with 5 MB chunks → 3 chunks", () => {
    expect(countChunks(12 * 1024 * 1024)).toBe(3);
  });

  it("countChunks: exact multiple of chunk size → no extra chunk", () => {
    expect(countChunks(10 * 1024 * 1024)).toBe(2);
  });

  it("countChunks: 1-byte file → 1 chunk", () => {
    expect(countChunks(1)).toBe(1);
  });

  it("CHUNK_SIZE is 5 MB", () => {
    expect(CHUNK_SIZE).toBe(5 * 1024 * 1024);
  });

  it("findFirstMissingChunk: receivedChunks [0,1,2] → next is 3", () => {
    expect(findFirstMissingChunk([0, 1, 2], 4)).toBe(3);
  });

  it("findFirstMissingChunk: gap at 1 in [0,2,3] → next is 1", () => {
    expect(findFirstMissingChunk([0, 2, 3], 4)).toBe(1);
  });

  it("findFirstMissingChunk: all received → returns totalChunks", () => {
    expect(findFirstMissingChunk([0, 1, 2], 3)).toBe(3);
  });
});

// ── Component tests ───────────────────────────────────────────────────────────

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();

  // Default happy-path mocks
  (api.initUpload as jest.Mock).mockResolvedValue({
    uploadId: "test-upload-id",
    chunkSizeBytes: CHUNK_SIZE,
  });
  (api.uploadChunk as jest.Mock).mockResolvedValue({
    complete: true,
    videoId: "video-123",
    status: "ready",
  });
  (api.getVideoStatus as jest.Mock).mockResolvedValue({
    id: "video-123",
    status: "ready",
    updatedAt: "2026-01-01T00:00:00Z",
  });
  (api.getUploadStatus as jest.Mock).mockResolvedValue({
    uploadId: "test-upload-id",
    receivedChunks: [],
    totalChunks: 1,
    createdAt: "2026-01-01T00:00:00Z",
  });
  (api.uploadThumbnail as jest.Mock).mockResolvedValue(undefined);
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

  // ── Resuming a paused upload ────────────────────────────────────────────────
  //
  // A File object can't survive a reload, so the user re-picks it by hand. The
  // remaining chunks are sliced from whatever is selected *now* and appended to the
  // existing server-side session, so resuming with the wrong file quietly assembles
  // a corrupted video. Name + size is the only identity check available.
  describe("resuming with a re-selected file", () => {
    const ORIGINAL = { name: "lecture.mp4", size: 3 * CHUNK_SIZE };

    // A paused session: 1 of 3 chunks landed before the page was reloaded.
    function primePausedSession() {
      sessionStorage.setItem("vod_pending_video", VALID_PENDING);
      sessionStorage.setItem(
        "vod_active_upload",
        JSON.stringify({
          uploadId: "test-upload-id",
          videoId: "video-123",
          totalChunks: 3,
          fileName: ORIGINAL.name,
          fileSize: ORIGINAL.size,
        })
      );
      (api.getUploadStatus as jest.Mock).mockResolvedValue({
        uploadId: "test-upload-id",
        receivedChunks: [0],
        totalChunks: 3,
        createdAt: "2026-01-01T00:00:00Z",
      });
    }

    function makeFile(name: string, size: number) {
      const file = new File(["x"], name, { type: "video/mp4" });
      // File size is read-only and jsdom won't honour real content of this size.
      Object.defineProperty(file, "size", { value: size });
      return file;
    }

    async function selectAndUpload(file: File) {
      const user = userEvent.setup();
      render(<UploadFilePage />);

      await waitFor(() =>
        expect(screen.getByText(/previous upload found/i)).toBeInTheDocument()
      );

      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      await user.upload(input, file);
      await user.click(await screen.findByRole("button", { name: /resume upload/i }));
    }

    it("refuses to resume when a different file is selected, and uploads nothing", async () => {
      primePausedSession();
      await selectAndUpload(makeFile("some-other-lecture.mp4", ORIGINAL.size));

      expect(
        await screen.findByText(/not the file this upload was started with/i)
      ).toBeInTheDocument();
      expect(api.uploadChunk).not.toHaveBeenCalled();
    });

    // Same name, different bytes — e.g. the file was re-exported or re-encoded.
    it("refuses to resume when the file name matches but the size does not", async () => {
      primePausedSession();
      await selectAndUpload(makeFile(ORIGINAL.name, ORIGINAL.size + 1));

      expect(
        await screen.findByText(/not the file this upload was started with/i)
      ).toBeInTheDocument();
      expect(api.uploadChunk).not.toHaveBeenCalled();
    });

    it("resumes from the first missing chunk when the same file is re-selected", async () => {
      primePausedSession();
      await selectAndUpload(makeFile(ORIGINAL.name, ORIGINAL.size));

      // Chunk 0 already landed, so the resume must start at chunk 1 — and must not
      // re-init a new upload session.
      await waitFor(() => expect(api.uploadChunk).toHaveBeenCalled());
      expect(api.initUpload).not.toHaveBeenCalled();
      const firstChunkIndex = (api.uploadChunk as jest.Mock).mock.calls[0][2];
      expect(firstChunkIndex).toBe(1);
    });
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

    let resolveChunk!: (v: { complete: boolean; videoId: string; status: string }) => void;
    (api.initUpload as jest.Mock).mockResolvedValue({
      uploadId: "test-upload-id",
      chunkSizeBytes: CHUNK_SIZE,
    });
    (api.uploadChunk as jest.Mock).mockImplementation(
      () =>
        new Promise<{ complete: boolean; videoId: string; status: string }>(
          (resolve) => { resolveChunk = resolve; }
        )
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
    expect(await screen.findByText(/uploading to server/i)).toBeInTheDocument();

    await act(async () => {
      resolveChunk({ complete: true, videoId: "video-123", status: "ready" });
    });

    await waitFor(() =>
      expect(screen.getByText(/your video is ready/i)).toBeInTheDocument()
    );
  });

  // ── COV-02: drag-drop handler ──────────────────────────────────────────────

  it("given a valid video file dragged onto the drop zone, when dropped, then the file name is shown and upload button is enabled", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    render(<UploadFilePage />);
    await waitFor(() => screen.getByText(/drag & drop a video file here/i));

    const dropTarget = screen
      .getByText(/drag & drop a video file here/i)
      .closest('[class*="rounded-xl border-2"]') as HTMLElement;
    const file = new File(["video content"], "lecture.mp4", {
      type: "video/mp4",
    });

    fireEvent.drop(dropTarget, {
      dataTransfer: { files: [file] },
    });

    await waitFor(() =>
      expect(screen.getByText("lecture.mp4")).toBeInTheDocument()
    );
    expect(
      screen.getByRole("button", { name: /upload video/i })
    ).not.toBeDisabled();
  });

  // ── COV-02: clear-file handler ─────────────────────────────────────────────

  it("given a file has been selected, when the clear button is clicked, then the drop zone resets to idle state", async () => {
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
    await user.upload(
      input,
      new File(["v"], "lecture.mp4", { type: "video/mp4" })
    );
    await waitFor(() => screen.getByText("lecture.mp4"));

    const clearBtn = document.querySelector(
      "button.absolute"
    ) as HTMLButtonElement;
    await user.click(clearBtn);

    await waitFor(() =>
      expect(screen.queryByText("lecture.mp4")).not.toBeInTheDocument()
    );
    expect(screen.getByText(/drag & drop a video file here/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /upload video/i })
    ).toBeDisabled();
  });

  // ── COV-02: upload error path ──────────────────────────────────────────────

  it("given initUpload rejects, then the error message is displayed", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    (api.initUpload as jest.Mock).mockRejectedValueOnce(
      new Error("File type rejected by server")
    );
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
    await user.upload(
      input,
      new File(["v"], "lecture.mp4", { type: "video/mp4" })
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /upload video/i })
      ).not.toBeDisabled()
    );

    await user.click(screen.getByRole("button", { name: /upload video/i }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        /file type rejected by server/i
      )
    );
    expect(
      screen.queryByText(/video saved successfully/i)
    ).not.toBeInTheDocument();
  });

  // ── Chunked upload: sessionStorage cleared on success ─────────────────────

  it("clears vod_active_upload from sessionStorage on successful completion", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    sessionStorage.setItem(
      "vod_active_upload",
      JSON.stringify({
        uploadId: "old-id",
        videoId: "video-123",
        totalChunks: 1,
        fileName: "lecture.mp4",
        // Must match the file selected below (1 byte), or the resume guard refuses it.
        fileSize: 1,
      })
    );
    // The session is still live server-side, so this resumes rather than starting
    // fresh — the point of the test is that completing it clears both storage keys.
    (api.getUploadStatus as jest.Mock).mockResolvedValue({
      uploadId: "old-id",
      receivedChunks: [],
      totalChunks: 1,
      createdAt: "2026-01-01T00:00:00Z",
    });
    (api.initUpload as jest.Mock).mockResolvedValue({
      uploadId: "new-id",
      chunkSizeBytes: CHUNK_SIZE,
    });
    (api.uploadChunk as jest.Mock).mockResolvedValue({
      complete: true,
      videoId: "video-123",
      status: "ready",
    });

    const user = userEvent.setup();
    render(<UploadFilePage />);

    // Wait until resuming check is done
    await waitFor(() =>
      expect(screen.queryByText(/checking previous upload/i)).not.toBeInTheDocument()
    );

    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    await user.upload(
      input,
      new File(["v"], "lecture.mp4", { type: "video/mp4" })
    );

    // Click whichever upload/resume button is visible
    const uploadBtn = await screen.findByRole("button", {
      name: /upload|resume/i,
    });
    await user.click(uploadBtn);

    await waitFor(() =>
      expect(screen.getByText(/your video is ready/i)).toBeInTheDocument()
    );

    expect(sessionStorage.getItem("vod_active_upload")).toBeNull();
    expect(sessionStorage.getItem("vod_pending_video")).toBeNull();
  });

  // ── Paused state on max retries ───────────────────────────────────────────

  it("shows paused UI and Resume button when uploadChunk fails max retries", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);

    (api.initUpload as jest.Mock).mockResolvedValue({
      uploadId: "test-upload-id",
      chunkSizeBytes: CHUNK_SIZE,
    });
    // Fail every call — triggers max retries → paused state
    (api.uploadChunk as jest.Mock).mockRejectedValue(new Error("Network error"));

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
    await user.upload(
      input,
      new File(["v"], "lecture.mp4", { type: "video/mp4" })
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /upload video/i })
      ).not.toBeDisabled()
    );

    await user.click(screen.getByRole("button", { name: /upload video/i }));

    // After max retries the paused banner must appear
    await waitFor(
      () =>
        expect(
          screen.getByRole("alert", { hidden: true })
        ).toHaveTextContent(/upload paused/i),
      { timeout: 15_000 }
    );
    expect(screen.getByRole("button", { name: /resume/i })).toBeInTheDocument();
  }, 20_000);

  // ── getUploadStatus 404 clears sessionStorage ────────────────────────────

  it("clears vod_active_upload when the previous session is expired (404)", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    sessionStorage.setItem(
      "vod_active_upload",
      JSON.stringify({
        uploadId: "expired-id",
        videoId: "video-123",  // matches VALID_PENDING.id
        totalChunks: 3,
        fileName: "lecture.mp4",
      })
    );

    (api.getUploadStatus as jest.Mock).mockRejectedValueOnce(
      new Error("No active upload session found")
    );

    render(<UploadFilePage />);

    await waitFor(() =>
      expect(screen.queryByText(/checking previous upload/i)).not.toBeInTheDocument()
    );

    expect(sessionStorage.getItem("vod_active_upload")).toBeNull();
    expect(
      screen.getByRole("button", { name: /upload video/i })
    ).toBeInTheDocument();
  });

  // ── vod_active_upload for a different video is cleared immediately ─────

  it("clears vod_active_upload silently when it belongs to a different video", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING); // video-123
    sessionStorage.setItem(
      "vod_active_upload",
      JSON.stringify({
        uploadId: "old-upload-id",
        videoId: "different-video-id",  // ← mismatch
        totalChunks: 2,
        fileName: "old.mp4",
      })
    );

    render(<UploadFilePage />);

    // Should never enter the "Checking" state — mismatch is detected synchronously
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /upload video/i })).toBeInTheDocument()
    );

    // getUploadStatus must NOT have been called for a different video's session
    expect(api.getUploadStatus).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("vod_active_upload")).toBeNull();
    // No "Checking previous upload" screen ever shown
    expect(screen.queryByText(/checking previous upload/i)).not.toBeInTheDocument();
  });

  // ── Thumbnail picker (optional) ─────────────────────────────────────────

  function getThumbnailInput() {
    return document.querySelector(
      'input[accept*="image"]'
    ) as HTMLInputElement;
  }

  it("shows the selected thumbnail's filename after picking a valid image", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    render(<UploadFilePage />);

    await waitFor(() => expect(getThumbnailInput()).toBeInTheDocument());
    const file = new File(["img"], "cover.jpg", { type: "image/jpeg" });
    fireEvent.change(getThumbnailInput(), { target: { files: [file] } });

    expect(await screen.findByText("cover.jpg")).toBeInTheDocument();
  });

  it("shows an error for a disallowed thumbnail type", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    render(<UploadFilePage />);

    await waitFor(() => expect(getThumbnailInput()).toBeInTheDocument());
    const file = new File(["data"], "notanimage.txt", { type: "text/plain" });
    fireEvent.change(getThumbnailInput(), { target: { files: [file] } });

    expect(await screen.findByRole("alert")).toHaveTextContent(/not allowed/i);
  });

  it("shows an error for a thumbnail exceeding 5 MB", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    render(<UploadFilePage />);

    await waitFor(() => expect(getThumbnailInput()).toBeInTheDocument());
    const file = new File(["img"], "huge.jpg", { type: "image/jpeg" });
    Object.defineProperty(file, "size", { value: 6 * 1024 * 1024 });
    fireEvent.change(getThumbnailInput(), { target: { files: [file] } });

    expect(await screen.findByRole("alert")).toHaveTextContent(/5 mb limit/i);
  });

  it("clears the selected thumbnail when the remove button is clicked", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    render(<UploadFilePage />);

    await waitFor(() => expect(getThumbnailInput()).toBeInTheDocument());
    const file = new File(["img"], "cover.jpg", { type: "image/jpeg" });
    fireEvent.change(getThumbnailInput(), { target: { files: [file] } });
    expect(await screen.findByText("cover.jpg")).toBeInTheDocument();

    const removeButtons = screen.getAllByRole("button").filter(
      (b) => b.querySelector("svg.lucide-x")
    );
    fireEvent.click(removeButtons[removeButtons.length - 1]);

    expect(screen.queryByText("cover.jpg")).not.toBeInTheDocument();
  });

  it("uploads the thumbnail alongside the video when Upload Video is clicked", async () => {
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    const user = userEvent.setup();
    render(<UploadFilePage />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /upload video/i })).toBeInTheDocument()
    );

    const videoInput = document.querySelector('input[type="file"]:not([accept*="image"])') as HTMLInputElement;
    await user.upload(videoInput, new File(["video content"], "lecture.mp4", { type: "video/mp4" }));

    fireEvent.change(getThumbnailInput(), {
      target: { files: [new File(["img"], "cover.jpg", { type: "image/jpeg" })] },
    });
    await screen.findByText("cover.jpg");

    await user.click(screen.getByRole("button", { name: /upload video/i }));

    await waitFor(() =>
      expect(api.uploadThumbnail).toHaveBeenCalledWith(
        "video-123",
        expect.objectContaining({ name: "cover.jpg" })
      )
    );
  });

  it("does not block the video upload when the thumbnail upload fails", async () => {
    (api.uploadThumbnail as jest.Mock).mockRejectedValue(new Error("thumb failed"));
    sessionStorage.setItem("vod_pending_video", VALID_PENDING);
    const user = userEvent.setup();
    render(<UploadFilePage />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /upload video/i })).toBeInTheDocument()
    );

    const videoInput = document.querySelector('input[type="file"]:not([accept*="image"])') as HTMLInputElement;
    await user.upload(videoInput, new File(["video content"], "lecture.mp4", { type: "video/mp4" }));

    fireEvent.change(getThumbnailInput(), {
      target: { files: [new File(["img"], "cover.jpg", { type: "image/jpeg" })] },
    });
    await screen.findByText("cover.jpg");

    await user.click(screen.getByRole("button", { name: /upload video/i }));

    await waitFor(() =>
      expect(screen.getByText(/your video is ready/i)).toBeInTheDocument()
    );
  });
});
