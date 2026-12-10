import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { Feed } from "@/components/thesis-ui";
import { ResearchCard } from "@/components/research-card";
import { ResearchIdentity } from "@/components/research-identity";
import { sampleTheses, thesisRouteId } from "@/lib/theses";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
    ...props
  }: {
    children: ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a href={to.replace("$id", params?.["id"] ?? "")} {...props}>
      {children}
    </a>
  ),
}));
afterEach(cleanup);
const thesis = {
  ...sampleTheses[0]!,
  demo: false,
  uuid: "11111111-1111-4111-8111-111111111111",
  reasoning: "Details belong inside the full thesis",
  headline: "A published prediction",
  conviction: 8,
};
it("Home and Profile publish the same minimal record with a working read destination", () => {
  render(
    <>
      <Feed compact theses={[thesis]} />
      <ResearchCard compact thesis={thesis} />
    </>,
  );
  for (const card of screen.getAllByRole("article")) {
    const record = within(card);
    expect(record.getByRole("heading", { name: thesis.headline })).toBeInTheDocument();
    expect(record.getByText(thesis.position)).toBeInTheDocument();
    expect(record.getByText(thesis.status)).toBeInTheDocument();
    expect(record.getByText("8/10")).toBeInTheDocument();
    expect(record.getByRole("link", { name: "Read thesis" })).toHaveAttribute(
      "href",
      `/thesis/${thesisRouteId(thesis)}`,
    );
    expect(record.queryByRole("button")).not.toBeInTheDocument();
    for (const hidden of [
      thesis.reasoning,
      thesis.author,
      thesis.horizon,
      "Save thesis",
      "Tip USDC",
    ])
      expect(record.queryByText(hidden)).not.toBeInTheDocument();
  }
});
it("retains the actual resolution status and labels sample content honestly", () => {
  render(
    <Feed compact theses={[{ ...thesis, status: "Expired", position: "Bearish", local: true }]} />,
  );
  const card = within(screen.getByRole("article"));
  expect(card.getByText("Expired")).toBeInTheDocument();
  expect(card.getByText("Bearish")).toBeInTheDocument();
  expect(card.getByText("Local demo")).toBeInTheDocument();
});
it("embeds homepage records without a duplicate title or nested page-width container", () => {
  const { container } = render(
    <section>
      <h2>THESES ON THIS TOKEN.</h2>
      <Feed compact embedded theses={[thesis]} kicker="FOLLOWING FIRST · NEWEST IN EACH GROUP" />
    </section>,
  );
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
  expect(screen.queryByText("THE COMMUNITY FEED.")).not.toBeInTheDocument();
  expect(screen.getByText("FOLLOWING FIRST · NEWEST IN EACH GROUP")).toBeInTheDocument();
  const feed = container.querySelector(".feed-embedded");
  expect(feed).not.toHaveAttribute("id", "feed");
  expect(feed?.querySelector(".container-wide")).toBeNull();
  const card = within(screen.getByRole("article"));
  expect(screen.getByRole("article")).toHaveClass("published-thesis-card");
  expect(card.getByRole("link", { name: "Read thesis" })).toHaveAttribute(
    "href",
    `/thesis/${thesisRouteId(thesis)}`,
  );
  expect(card.queryByText(thesis.reasoning)).not.toBeInTheDocument();
  expect(card.queryByRole("button")).not.toBeInTheDocument();
});
it("separates existing period or middle-dot research identities from a biography", () => {
  const { rerender } = render(<ResearchIdentity label="RESEARCHER. CREATOR. TRADER." />);
  expect(
    within(screen.getByLabelText("Research identities")).getAllByText(/RESEARCHER|CREATOR|TRADER/),
  ).toHaveLength(3);
  rerender(<ResearchIdentity label="Web3 researcher · Creator · Trader" />);
  expect(screen.getByText("Web3 researcher")).toBeInTheDocument();
  rerender(<ResearchIdentity label={null} />);
  expect(screen.queryByLabelText("Research identities")).not.toBeInTheDocument();
});
