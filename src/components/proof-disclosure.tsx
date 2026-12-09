import type { ReactNode } from "react";
import { ChevronDown, ShieldCheck } from "lucide-react";

export function ProofDisclosure({
  cluster,
  anchored,
  children,
}: {
  cluster: string;
  anchored: boolean;
  children: ReactNode;
}) {
  return (
    <details className="proof-disclosure">
      <summary>
        <span className="proof-disclosure-title">
          <ShieldCheck aria-hidden="true" /> Proof of Thesis
        </span>
        <span className="proof-disclosure-status">
          {anchored ? `Anchored on Solana ${cluster}` : "Not anchored"}
          <ChevronDown aria-hidden="true" />
        </span>
      </summary>
      <div className="proof-disclosure-body space-y-3">{children}</div>
    </details>
  );
}
