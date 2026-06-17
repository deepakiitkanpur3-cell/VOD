import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import UploadFilePage from "../page";

const mockReplace = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), replace: mockReplace, back: jest.fn() }),
}));

const VALID_DETAILS = JSON.stringify({
  title: "Algo Lecture 1",
  course: "CS101",
  department: "Computer Science",
  description: "",
  language: "English",
});

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
});

describe("UploadFilePage — Step 2", () => {
  it("redirects to /upload/details when sessionStorage has no details", async () => {
    render(<UploadFilePage />);
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("/upload/details")
    );
  });

  it("renders the file drop zone when details are present", async () => {
    sessionStorage.setItem("vod_upload_details", VALID_DETAILS);
    render(<UploadFilePage />);
    await waitFor(() =>
      expect(screen.getByText(/drag & drop a video file here/i)).toBeInTheDocument()
    );
  });

  it("shows the video details summary from sessionStorage", async () => {
    sessionStorage.setItem("vod_upload_details", VALID_DETAILS);
    render(<UploadFilePage />);
    await waitFor(() => expect(screen.getByText("Algo Lecture 1")).toBeInTheDocument());
    expect(screen.getByText(/cs101/i)).toBeInTheDocument();
  });

  it("OK button is disabled when no file is selected", async () => {
    sessionStorage.setItem("vod_upload_details", VALID_DETAILS);
    render(<UploadFilePage />);
    await waitFor(() => expect(screen.getByRole("button", { name: /ok/i })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /ok/i })).toBeDisabled();
  });

  it("enables OK button after a valid video file is selected", async () => {
    sessionStorage.setItem("vod_upload_details", VALID_DETAILS);
    const user = userEvent.setup();
    render(<UploadFilePage />);

    await waitFor(() => expect(screen.getByRole("button", { name: /ok/i })).toBeInTheDocument());

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["video content"], "lecture.mp4", { type: "video/mp4" });
    await user.upload(input, file);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /ok/i })).not.toBeDisabled()
    );
  });

  it("shows an error for a disallowed file type", async () => {
    sessionStorage.setItem("vod_upload_details", VALID_DETAILS);
    const user = userEvent.setup();
    render(<UploadFilePage />);

    await waitFor(() => expect(screen.getByRole("button", { name: /ok/i })).toBeInTheDocument());

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["data"], "malware.exe", { type: "application/octet-stream" });
    await user.upload(input, file);

    expect(await screen.findByRole("alert")).toHaveTextContent(/not allowed/i);
    expect(screen.getByRole("button", { name: /ok/i })).toBeDisabled();
  });

  it("shows an error for a file that exceeds 10 GB", async () => {
    sessionStorage.setItem("vod_upload_details", VALID_DETAILS);
    const user = userEvent.setup();
    render(<UploadFilePage />);

    await waitFor(() => expect(screen.getByRole("button", { name: /ok/i })).toBeInTheDocument());

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    // Simulate an oversized file by overriding the size property
    const file = new File(["x"], "huge.mp4", { type: "video/mp4" });
    Object.defineProperty(file, "size", { value: 11 * 1024 * 1024 * 1024 });
    await user.upload(input, file);

    expect(await screen.findByRole("alert")).toHaveTextContent(/10 gb limit/i);
  });

  it("shows a progress bar and success screen on OK click", async () => {
    sessionStorage.setItem("vod_upload_details", VALID_DETAILS);
    const user = userEvent.setup();
    jest.useFakeTimers();
    render(<UploadFilePage />);

    await waitFor(() => expect(screen.getByRole("button", { name: /ok/i })).toBeInTheDocument());

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["video content"], "lecture.mp4", { type: "video/mp4" });
    await user.upload(input, file);
    await waitFor(() => expect(screen.getByRole("button", { name: /ok/i })).not.toBeDisabled());

    await user.click(screen.getByRole("button", { name: /ok/i }));
    expect(await screen.findByText(/uploading to server/i)).toBeInTheDocument();

    // Fast-forward through the simulated upload
    jest.runAllTimers();
    await waitFor(() =>
      expect(screen.getByText(/video saved successfully/i)).toBeInTheDocument()
    );

    jest.useRealTimers();
  });
});
