import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Line } from "@/lib/returnwise/analytics";

const ask = vi.fn();
vi.mock("@/lib/returnwise/server.functions", () => ({ askAssistant: (...a: unknown[]) => ask(...a) }));
vi.mock("@/lib/returnwise/client", () => ({ getToken: () => "t".repeat(30) }));
import { AssistantPanel } from "@/components/returnwise/AssistantPanel";

const line = (i: number): Line => ({
  order_ref: "o" + i, platform: "Meesho", product_id: "k1", product_name: "Cotton Kurti", category: "Fashion", order_date: "2026-10-05",
  price: 800, quantity: 1, discount: 0, payment_type: i % 2 ? "COD" : "Prepaid", returned: i < 6, returned_qty: i < 6 ? 1 : 0,
  reason_category: i < 6 ? "Size & fit" : null, reason_label: i < 6 ? "Size too small" : null,
});
const lines = Array.from({ length: 24 }, (_, i) => line(i));

describe("Ask ReturnWise panel", () => {
  it("answers a ready-made question from the data without calling AI", () => {
    render(<AssistantPanel lines={lines} all={lines} month="all" />);
    fireEvent.click(screen.getByRole("button", { name: "Ask ReturnWise" }));
    fireEvent.click(screen.getByRole("button", { name: "Which product is losing me the most money?" }));
    expect(screen.getByText(/Cotton Kurti is losing you the most/)).toBeTruthy();
    expect(ask).not.toHaveBeenCalled();
  });
  it("shows the AI answer for a typed question, and falls back to data when AI is down", async () => {
    ask.mockResolvedValueOnce({ ok: true, answer: "Fix the size chart first.", source: "Gemini" });
    render(<AssistantPanel lines={lines} all={lines} month="all" />);
    fireEvent.click(screen.getByRole("button", { name: "Ask ReturnWise" }));
    const box = screen.getByLabelText("Your question");
    fireEvent.change(box, { target: { value: "What should I do?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByText("Fix the size chart first.")).toBeTruthy());
    expect(screen.getByText("AI · Gemini")).toBeTruthy();
    const sent = ask.mock.calls[0]![0].data.facts as string;
    expect(sent).not.toContain("o1");

    ask.mockResolvedValueOnce({ ok: false });
    fireEvent.change(box, { target: { value: "do cod orders come back more?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByText(/AI is unavailable right now, so here is the closest answer/)).toBeTruthy());
  });
});
