import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { searchOnchainTokens, searchTokens } from "@/lib/market.functions";
import type { TokenIdentity } from "@/lib/market-input";
export function TokenPicker({
  selected,
  onSelect,
}: {
  selected: TokenIdentity | null;
  onSelect: (token: TokenIdentity | null) => void;
}) {
  const [onchain, setOnchain] = useState(false);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const results = useQuery({
    queryKey: ["token-search", query, onchain],
    queryFn: () =>
      onchain ? searchOnchainTokens({ data: { query } }) : searchTokens({ data: { query } }),
    enabled: query.length >= 2,
    staleTime: 300_000,
    retry: false,
  });
  return (
    <div className="token-picker">
      <label htmlFor="publication-token-search">Link a market token (optional)</label>
      <label>
        <input
          type="checkbox"
          checked={onchain}
          onChange={(e) => {
            setOnchain(e.target.checked);
            setQuery("");
            onSelect(null);
          }}
        />{" "}
        Discover on-chain tokens (DexScreener)
      </label>
      <div className="market-toolbar">
        <input
          id="publication-token-search"
          maxLength={64}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={
            onchain ? "Name, ticker or contract/mint address" : "Search token name or ticker"
          }
        />
        <Button
          type="button"
          variant="outline"
          disabled={input.trim().length < 2}
          onClick={() => setQuery(input.trim())}
        >
          Find token
        </Button>
      </div>
      {selected && (
        <p>
          Linked to {selected.name} / {selected.id}.{" "}
          <Button type="button" variant="ghost" onClick={() => onSelect(null)}>
            Clear link
          </Button>
        </p>
      )}
      {query &&
        !selected &&
        (results.isPending ? (
          <p role="status">Searching tokens…</p>
        ) : results.isError ? (
          <p role="alert">
            Token search is unavailable. You can still enter the asset and ticker manually.{" "}
            <Button type="button" variant="outline" onClick={() => void results.refetch()}>
              Retry
            </Button>
          </p>
        ) : (
          <>
            <ul className="token-results">
              {results.data?.tokens.map((token) => {
                const supported =
                  token.name.length <= 60 && /^[A-Z0-9]{1,10}$/.test(token.symbol.toUpperCase());
                return (
                  <li key={token.id}>
                    <span>
                      {token.name} · {token.symbol.toUpperCase()}
                      <small>{token.id}</small>
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!supported}
                      onClick={() => onSelect(token)}
                    >
                      {supported ? "Use token" : "Unsupported ticker"}
                    </Button>
                  </li>
                );
              })}
            </ul>
            {!results.data?.tokens.length && <p>No matching tokens.</p>}
            {results.data?.hasMore && <p>Refine your search for more specific matches.</p>}
          </>
        ))}
      <p className="field-hint">
        Selecting a token sets its canonical name and ticker. Editing either field clears the link.
        Existing publications stay immutable.
      </p>
    </div>
  );
}
