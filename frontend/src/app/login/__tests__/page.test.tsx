import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LoginPage from "../page";
import { api } from "@/lib/api";

const mockPush = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
}));

jest.mock("@/lib/api", () => ({
  api: { login: jest.fn() },
}));

// Silence deliberate console.error noise from failed async ops in these tests
beforeAll(() => jest.spyOn(console, "error").mockImplementation(() => {}));
afterAll(() => (console.error as jest.Mock).mockRestore());

beforeEach(() => {
  jest.clearAllMocks();
  // Default: login fails so error-path tests work without per-test setup
  (api.login as jest.Mock).mockRejectedValue(new Error("Invalid email or password"));
});

// Reads the rendered CAPTCHA equation and types the correct answer into the input.
// captchaValue persists across failed login attempts (challenge is not auto-refreshed),
// so calling this once before the first submission is sufficient for multi-attempt tests.
async function solveCaptcha(user: ReturnType<typeof import("@testing-library/user-event").default.setup>) {
  const el = document.querySelector(".tracking-widest");
  const text = el?.textContent?.trim() ?? "";
  const m = text.match(/^(\d+)\s*([+\-×])\s*(\d+)/);
  if (!m) throw new Error(`Cannot parse CAPTCHA challenge: "${text}"`);
  const [, a, op, b] = m;
  const ans = op === "+" ? +a + +b : op === "-" ? +a - +b : +a * +b;
  const input = screen.getByLabelText(/verification/i);
  await user.clear(input);
  await user.type(input, String(ans));
}

describe("LoginPage", () => {
  it("renders email input, password input, and sign-in button", () => {
    render(<LoginPage />);
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
  });

  it("renders the platform name and institution", () => {
    render(<LoginPage />);
    // Both appear in the hero panel and the mobile fallback — at least one must be present
    expect(screen.getAllByText("VOD Platform").length).toBeGreaterThan(0);
    expect(screen.getAllByText("IIT Kanpur").length).toBeGreaterThan(0);
  });

  it("shows an error when submitted with empty fields", async () => {
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /please enter both email and password/i
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("shows an error when only email is provided", async () => {
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.type(screen.getByLabelText(/email address/i), "admin@iitk.ac.in");
    await user.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /please enter both email and password/i
    );
  });

  it("toggles password visibility when the eye button is clicked", async () => {
    const user = userEvent.setup();
    render(<LoginPage />);
    const passwordInput = screen.getByLabelText(/^password/i);
    expect(passwordInput).toHaveAttribute("type", "password");

    await user.click(screen.getByRole("button", { name: /show password/i }));
    expect(passwordInput).toHaveAttribute("type", "text");

    await user.click(screen.getByRole("button", { name: /hide password/i }));
    expect(passwordInput).toHaveAttribute("type", "password");
  });

  it("disables submit button while loading", async () => {
    // Keep the promise pending so the loading state persists long enough to assert
    (api.login as jest.Mock).mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.type(screen.getByLabelText(/email address/i), "admin@iitk.ac.in");
    await user.type(screen.getByLabelText(/^password/i), "password123");
    await solveCaptcha(user);

    const btn = screen.getByRole("button", { name: /sign in/i });
    await user.click(btn);
    expect(btn).toBeDisabled();
  });

  it("locks the form after 5 failed attempts", async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    // Fill inputs once — values persist across submissions
    await user.type(screen.getByLabelText(/email address/i), "admin@iitk.ac.in");
    await user.type(screen.getByLabelText(/^password/i), "wrongpassword");
    // Solve CAPTCHA once — challenge is not auto-refreshed on failed login,
    // so the same answer stays valid for all 5 attempts.
    await solveCaptcha(user);

    for (let i = 0; i < 5; i++) {
      // Wait for button to be clickable (not loading)
      const btn = await screen.findByRole("button", { name: /sign in/i });
      await user.click(btn);
      await waitFor(() => expect(screen.queryByRole("alert")).toBeInTheDocument());
    }

    expect(screen.getByRole("alert")).toHaveTextContent(/locked/i);
    expect(screen.getByLabelText(/email address/i)).toBeDisabled();
    expect(screen.getByLabelText(/^password/i)).toBeDisabled();
  });
});
