import { createFileRoute } from "@tanstack/react-router";
import { WalletPage } from "@/components/wallet/page";
export const Route = createFileRoute("/wallet")({
  head: () => ({
    meta: [
      { title: "Your wallet — THESIS" },
      {
        name: "description",
        content: "Your THESIS wallet for Solana assets, transfers and transaction history.",
      },
      { property: "og:title", content: "Your wallet — THESIS" },
      {
        property: "og:description",
        content: "Your THESIS wallet for Solana assets, transfers and transaction history.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: WalletPage,
});
