import { prepareThesisAnchor, confirmThesisAnchor } from "./thesis-anchor.functions";
import { anchorQuoteSchema, anchorStorageKey, validateAnchorSnapshot } from "./thesis-anchor";
import type { WalletState } from "@/components/wallet/context";

/** Called once by an explicit Publish action, never by mounting or revisiting a page. */
export async function anchorPublishedThesis(
  thesisId: string,
  authorId: string,
  wallet: WalletState,
) {
  if (wallet.status !== "ready" || !wallet.sendThesisAnchor)
    return "Published and fingerprinted. Anchor pending: open your THESIS wallet to continue.";
  try {
    const prepared = await prepareThesisAnchor({ data: { thesisId } });
    if (!prepared.ok) return `Published. Anchor pending: ${prepared.error}`;
    const { record, quote } = prepared.value;
    await validateAnchorSnapshot(record);
    if (record.thesis_id !== thesisId || record.author_id !== authorId)
      throw new Error("Proof identity changed.");
    if (record.signature) return `Published. Already anchored on ${record.cluster}.`;
    const key = anchorStorageKey(authorId, thesisId, record.cluster);
    // Never automatically resubmit a prior attempt, even after a publication retry.
    if (localStorage.getItem(key))
      return "Published. Check the existing anchor attempt on your thesis page before signing again.";
    const q = anchorQuoteSchema.parse(quote);
    if (
      q.thesisId !== thesisId ||
      q.hash !== record.content_hash ||
      q.address !== record.signer ||
      q.address !== wallet.addresses.solana ||
      q.cluster !== record.cluster ||
      q.expires <= Date.now()
    )
      throw new Error("Proof preparation changed or expired.");
    // Persist before opening Privy. If storage fails, do not risk an unrecoverable broadcast.
    localStorage.setItem(key, JSON.stringify({ hash: q.hash, uncertain: true }));
    const signature = await wallet.sendThesisAnchor(q);
    localStorage.setItem(key, JSON.stringify({ hash: q.hash, signature, uncertain: false }));
    const confirmed = await confirmThesisAnchor({ data: { thesisId, signature } });
    return confirmed.ok && confirmed.value.status === "verified"
      ? `Published and anchored on Solana ${record.cluster}.`
      : "Published. Anchor pending: check the submitted transaction on your thesis page; do not sign again.";
  } catch {
    return "Published. Anchor pending: approval or verification did not complete. Check your thesis page for the existing attempt before signing again.";
  }
}
