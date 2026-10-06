import { createFileRoute } from "@tanstack/react-router";
import { WalletPage } from "@/components/wallet/page";
export const Route = createFileRoute("/wallet")({
  head: () => ({
    meta: [{ title: "Your wallet — THESIS" }, { name: "robots", content: "noindex" }],
  }),
  component: WalletPage,
});
