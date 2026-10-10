import type { ThesisNotification } from "./notifications";
import { displayAmount } from "./wallet/networks";
export function notificationText(note: ThesisNotification) {
  const who = note.actor_username ? `@${note.actor_username}` : "Someone";
  const net = note.net_atomic ? `${displayAmount(note.net_atomic, 6)} USDC` : "";
  switch (note.kind) {
    case "tip_received":
      return `${who} tipped you. You received ${net}.`;
    case "tip_sent":
      return `Your tip to ${who} is confirmed.`;
    case "premium_earned":
      return `Someone unlocked your Premium Thesis. You earned ${net}.`;
    case "purchase_confirmed":
      return "Your Premium Thesis purchase is confirmed.";
    case "subscription_earned":
      return `You received ${net} from a subscription payment.`;
    case "new_inner_thesian":
      return `${who} joined your Inner Thesians. You earned ${net}.`;
    case "subscription_confirmed":
      return `Your subscription to ${who} is confirmed.`;
    case "renewal_earned":
      return `You earned ${net} from a monthly renewal.`;
    case "renewal_confirmed":
      return `Your monthly subscription payment to ${who} is confirmed.`;
    case "renewal_attention":
      return `Your monthly renewal for ${who} needs attention. Check your wallet and subscription; a submitted payment may still be awaiting verification.`;
    case "new_thesis":
      return `${who} published a new thesis.`;
  }
}
