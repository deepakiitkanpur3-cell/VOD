import { render, screen } from "@testing-library/react";
import Sidebar from "../Sidebar";

const mockPathname = jest.fn(() => "/dashboard");
const mockPush = jest.fn();

jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname(),
  useRouter:   () => ({ push: mockPush }),
}));

jest.mock("@/lib/api", () => ({
  api: {
    logout: jest.fn(),
  },
}));

const mockUser = { id: 'u1', email: 'admin@iitk.ac.in', role: 'admin' };

describe("Sidebar", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPathname.mockReturnValue("/dashboard");
  });

  it("renders all navigation items", () => {
    render(<Sidebar user={mockUser} />);
    expect(screen.getByRole("link", { name: /dashboard/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /upload video/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /analytics/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /team/i })).toBeInTheDocument();
  });

  it("renders the platform name and institution", () => {
    render(<Sidebar user={mockUser} />);
    expect(screen.getByText("VOD Platform")).toBeInTheDocument();
    expect(screen.getByText("IIT Kanpur")).toBeInTheDocument();
  });

  it("highlights the Dashboard link when pathname is /dashboard", () => {
    mockPathname.mockReturnValue("/dashboard");
    render(<Sidebar user={mockUser} />);
    const link = screen.getByRole("link", { name: /dashboard/i });
    expect(link).toHaveClass("bg-indigo-50");
    expect(link).toHaveClass("text-indigo-700");
  });

  it("does not highlight Dashboard when on a different route", () => {
    mockPathname.mockReturnValue("/upload/details");
    render(<Sidebar user={mockUser} />);
    const dashLink = screen.getByRole("link", { name: /dashboard/i });
    expect(dashLink).not.toHaveClass("bg-indigo-50");
  });

  it("highlights Upload Video when pathname starts with /upload", () => {
    mockPathname.mockReturnValue("/upload/details");
    render(<Sidebar user={mockUser} />);
    const uploadLink = screen.getByRole("link", { name: /upload video/i });
    expect(uploadLink).toHaveClass("bg-indigo-50");
    expect(uploadLink).toHaveClass("text-indigo-700");
  });
});
