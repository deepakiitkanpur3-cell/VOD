"use client";

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RegisterPage from "../page";
import { api } from "@/lib/api";

const mockPush = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
}));

jest.mock("@/lib/api", () => ({
  api: { register: jest.fn() },
}));

beforeAll(() => jest.spyOn(console, "error").mockImplementation(() => {}));
afterAll(() => (console.error as jest.Mock).mockRestore());

beforeEach(() => {
  jest.clearAllMocks();
  (api.register as jest.Mock).mockRejectedValue(new Error("Registration failed"));
});

const VALID_PAYLOAD = {
  orgName: "IIT Kanpur",
  username: "iitk_admin",
  email: "admin@iitk.ac.in",
  password: "securepass123",
  phone: "+91-9876543210",
};

async function fillForm(user: ReturnType<typeof userEvent.setup>, overrides: Partial<typeof VALID_PAYLOAD> = {}) {
  const p = { ...VALID_PAYLOAD, ...overrides };
  await user.type(screen.getByLabelText(/organization name/i), p.orgName);
  await user.type(screen.getByLabelText(/username/i), p.username);
  await user.type(screen.getByLabelText(/email address/i), p.email);
  await user.type(screen.getByLabelText(/^password/i), p.password);
  await user.type(screen.getByLabelText(/phone number/i), p.phone);
}

describe("RegisterPage", () => {
  it("renders all required fields and the submit button", () => {
    render(<RegisterPage />);
    expect(screen.getByLabelText(/organization name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/username/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/phone number/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create account/i })).toBeInTheDocument();
  });

  it("renders the logo upload field (optional)", () => {
    render(<RegisterPage />);
    expect(screen.getByLabelText(/logo/i)).toBeInTheDocument();
  });

  it("shows a link to the login page", () => {
    render(<RegisterPage />);
    expect(screen.getByRole("link", { name: /sign in/i })).toBeInTheDocument();
  });

  it("shows an error when submitted with empty required fields", async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await user.click(screen.getByRole("button", { name: /create account/i }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("toggles password visibility", async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    const passwordInput = screen.getByLabelText(/^password/i);
    expect(passwordInput).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: /show password/i }));
    expect(passwordInput).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: /hide password/i }));
    expect(passwordInput).toHaveAttribute("type", "password");
  });

  it("calls api.register with correct payload and redirects on success", async () => {
    (api.register as jest.Mock).mockResolvedValueOnce({
      user: { id: "u1", email: "admin@iitk.ac.in", role: "admin" },
    });

    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(api.register).toHaveBeenCalledWith(
        expect.objectContaining({
          org_name: "IIT Kanpur",
          username: "iitk_admin",
          email:    "admin@iitk.ac.in",
          password: "securepass123",
          phone:    "+91-9876543210",
        })
      );
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/dashboard"));
  });

  it("shows server error message when registration fails", async () => {
    (api.register as jest.Mock).mockRejectedValueOnce(new Error("Email or username already registered"));

    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillForm(user);
    await user.click(screen.getByRole("button", { name: /create account/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /email or username already registered/i
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("disables submit button while loading", async () => {
    (api.register as jest.Mock).mockImplementation(() => new Promise(() => {}));

    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillForm(user);
    const btn = screen.getByRole("button", { name: /create account/i });
    await user.click(btn);
    expect(btn).toBeDisabled();
  });
});
