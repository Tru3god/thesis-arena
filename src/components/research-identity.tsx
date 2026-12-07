/** The existing free-text identity remains editable; punctuation separates role badges. */
export function ResearchIdentity({ label }: { label?: string | null }) {
  const identities =
    label
      ?.split(/[·•,;|\n]|\.(?=\s|$)/u)
      .map((part) => part.trim())
      .filter(Boolean) ?? [];
  if (!identities.length) return null;
  return (
    <div className="research-identities" aria-label="Research identities">
      {identities.map((identity, index) => (
        <span
          key={`${identity}:${index}`}
          className={`research-identity-badge identity-tone-${index % 3}`}
        >
          {identity}
        </span>
      ))}
    </div>
  );
}
