import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { Thesis } from "@/lib/theses";
import { chartIdentities } from "@/lib/chart-identities";
import { sameToken, tokenIdSchema } from "@/lib/market-input";
import { onchainSchema } from "@/lib/onchain-input";

/** Prefer the publication's saved identity. Legacy symbols alone never identify a contract. */
export function ThesisTokenLink({
  thesis,
  children,
  className,
}: {
  thesis: Thesis;
  children: ReactNode;
  className?: string;
}) {
  if (thesis.local || thesis.demo) return <span className={className}>{children}</span>;
  const onchain = onchainSchema.safeParse(thesis.marketIdentity);
  const tokenId = tokenIdSchema.safeParse(thesis.marketTokenId);
  const known = Object.values(chartIdentities).find((token) =>
    sameToken(token, thesis.asset, thesis.ticker),
  );
  const props = { className, title: `View ${thesis.asset} market information and chart` };
  if (onchain.success)
    return (
      <Link {...props} to="/onchain/$network/$address" params={onchain.data}>
        {children}
      </Link>
    );
  if (tokenId.success || known)
    return (
      <Link
        {...props}
        to="/tokens/$tokenId"
        params={{ tokenId: tokenId.success ? tokenId.data : known!.id }}
      >
        {children}
      </Link>
    );
  return (
    <Link {...props} to="/tokens" search={{ query: thesis.asset }}>
      {children}
    </Link>
  );
}
