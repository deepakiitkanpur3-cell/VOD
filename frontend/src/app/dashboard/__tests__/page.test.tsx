import { render, screen } from "@testing-library/react";
import DashboardPage from "../page";

// DashboardPage is a server component — no navigation hooks needed
describe("DashboardPage", () => {
  it("renders the Admin Dashboard heading", () => {
    render(<DashboardPage />);
    expect(screen.getByRole("heading", { name: /admin dashboard/i })).toBeInTheDocument();
  });

  it("renders the Upload Video button that points to /upload/details", () => {
    render(<DashboardPage />);
    const link = screen.getByRole("link", { name: /upload video/i });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute("href", "/upload/details");
  });

  it("renders all three stat cards", () => {
    render(<DashboardPage />);
    expect(screen.getByText("Total Videos")).toBeInTheDocument();
    expect(screen.getByText("Total Views")).toBeInTheDocument();
    expect(screen.getByText("Storage Used")).toBeInTheDocument();
  });

  it("renders the Recent Videos table with correct column headers", () => {
    render(<DashboardPage />);
    expect(screen.getByText("Title")).toBeInTheDocument();
    expect(screen.getByText("Course")).toBeInTheDocument();
    expect(screen.getByText("Status")).toBeInTheDocument();
    expect(screen.getByText("Uploaded")).toBeInTheDocument();
  });

  it("renders at least one video row in the table", () => {
    render(<DashboardPage />);
    expect(screen.getByText("Introduction to Algorithms")).toBeInTheDocument();
  });
});
