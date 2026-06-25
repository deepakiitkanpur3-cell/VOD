import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import TeamPage from "../page";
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
    getUsers: jest.fn(),
    createUser: jest.fn(),
  },
}));

const mockUsers = [
  { id: "u1", email: "admin@iitk.ac.in", role: "admin", created_at: "2026-06-22T00:00:00Z" },
  { id: "u2", email: "staff@iitk.ac.in", role: "operator", created_at: "2026-06-23T00:00:00Z" },
];

beforeEach(() => {
  jest.clearAllMocks();
  (cookies as jest.Mock).mockResolvedValue({
    get: (name: string) =>
      name === "vod_token" ? { name: "vod_token", value: "fake-token" } : undefined,
  });
  (api.getUsers as jest.Mock).mockResolvedValue(mockUsers);
});

async function renderPage() {
  const jsx = await TeamPage();
  return render(jsx as React.ReactElement);
}

describe("TeamPage", () => {
  it("renders the Team heading", async () => {
    await renderPage();
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: /team/i })).toBeInTheDocument()
    );
  });

  it("renders user emails after loading", async () => {
    await renderPage();
    await waitFor(() => {
      expect(screen.getByText("admin@iitk.ac.in")).toBeInTheDocument();
      expect(screen.getByText("staff@iitk.ac.in")).toBeInTheDocument();
    });
  });

  it("shows Admin badge for admin users", async () => {
    await renderPage();
    await waitFor(() => {
      expect(screen.getByText("Admin")).toBeInTheDocument();
    });
  });

  it("shows Operator badge for operator users", async () => {
    await renderPage();
    await waitFor(() => {
      expect(screen.getByText("Operator")).toBeInTheDocument();
    });
  });

  it("shows member count in subtitle", async () => {
    await renderPage();
    await waitFor(() => {
      expect(screen.getByText(/2 members/i)).toBeInTheDocument();
    });
  });

  it("redirects to /login when no token is present", async () => {
    (cookies as jest.Mock).mockResolvedValue({ get: () => undefined });
    await expect(TeamPage()).rejects.toThrow("/login");
  });

  it("shows Add Member button", async () => {
    await renderPage();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /add member/i })).toBeInTheDocument();
    });
  });

  it("opens the modal when Add Member is clicked", async () => {
    await renderPage();
    await waitFor(() => screen.getByRole("button", { name: /add member/i }));
    fireEvent.click(screen.getByRole("button", { name: /add member/i }));
    expect(screen.getByRole("heading", { name: /add team member/i })).toBeInTheDocument();
  });

  it("closes modal when X button is clicked", async () => {
    await renderPage();
    await waitFor(() => screen.getByRole("button", { name: /add member/i }));
    fireEvent.click(screen.getByRole("button", { name: /add member/i }));
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: /add team member/i })).not.toBeInTheDocument();
    });
  });

  it("calls api.createUser and appends new user on success", async () => {
    const newUser = { id: "u3", email: "new@iitk.ac.in", role: "admin", created_at: "2026-06-23T12:00:00Z" };
    (api.createUser as jest.Mock).mockResolvedValue(newUser);

    await renderPage();
    await waitFor(() => screen.getByRole("button", { name: /add member/i }));
    fireEvent.click(screen.getByRole("button", { name: /add member/i }));

    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: "new@iitk.ac.in" } });
    fireEvent.change(screen.getByLabelText(/temporary password/i), { target: { value: "Password123!" } });
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(api.createUser).toHaveBeenCalledWith({
        email: "new@iitk.ac.in",
        password: "Password123!",
        role: "admin",
      });
      expect(screen.getByText("new@iitk.ac.in")).toBeInTheDocument();
    });
  });

  it("shows error from api.createUser", async () => {
    (api.createUser as jest.Mock).mockRejectedValue(new Error("Email already registered"));

    await renderPage();
    await waitFor(() => screen.getByRole("button", { name: /add member/i }));
    fireEvent.click(screen.getByRole("button", { name: /add member/i }));

    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: "dup@iitk.ac.in" } });
    fireEvent.change(screen.getByLabelText(/temporary password/i), { target: { value: "Password123!" } });
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Email already registered");
    });
  });

  it("shows local validation error when password is too short", async () => {
    await renderPage();
    await waitFor(() => screen.getByRole("button", { name: /add member/i }));
    fireEvent.click(screen.getByRole("button", { name: /add member/i }));

    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: "x@iitk.ac.in" } });
    fireEvent.change(screen.getByLabelText(/temporary password/i), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/at least 8 characters/i);
    });
    expect(api.createUser).not.toHaveBeenCalled();
  });

  it("shows empty state when there are no users", async () => {
    (api.getUsers as jest.Mock).mockResolvedValue([]);
    await renderPage();
    await waitFor(() => {
      expect(screen.getByText(/no team members yet/i)).toBeInTheDocument();
    });
  });

  it("shows error message when api.getUsers fails", async () => {
    (api.getUsers as jest.Mock).mockRejectedValue(new Error("Server error"));
    await renderPage();
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Server error");
    });
  });
});
