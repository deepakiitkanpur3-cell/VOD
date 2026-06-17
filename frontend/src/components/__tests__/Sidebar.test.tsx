import { render, screen } from "@testing-library/react";
import Sidebar from "../Sidebar";

const mockPathname = jest.fn(() => "/dashboard");

jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname(),
}));

describe("Sidebar", () => {
  it("renders all navigation items", () => {
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: /dashboard/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /upload video/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /analytics/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /api keys/i })).toBeInTheDocument();
  });

  it("renders the platform name and institution", () => {
    render(<Sidebar />);
    expect(screen.getByText("VOD Platform")).toBeInTheDocument();
    expect(screen.getByText("IIT Kanpur")).toBeInTheDocument();
  });

  it("highlights the Dashboard link when pathname is /dashboard", () => {
    mockPathname.mockReturnValue("/dashboard");
    render(<Sidebar />);
    const link = screen.getByRole("link", { name: /dashboard/i });
    expect(link).toHaveClass("bg-blue-600");
  });

  it("does not highlight Dashboard when on a different route", () => {
    mockPathname.mockReturnValue("/upload/details");
    render(<Sidebar />);
    const dashLink = screen.getByRole("link", { name: /dashboard/i });
    expect(dashLink).not.toHaveClass("bg-blue-600");
  });

  it("highlights Upload Video when pathname starts with /upload", () => {
    mockPathname.mockReturnValue("/upload/details");
    render(<Sidebar />);
    const uploadLink = screen.getByRole("link", { name: /upload video/i });
    expect(uploadLink).toHaveClass("bg-blue-600");
  });
});
