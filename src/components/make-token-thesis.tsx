import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import type { TokenIdentity } from "@/lib/market-input";
import { tokenPrefillSearch } from "@/lib/thesis-token-prefill";
import { Button } from "./ui/button";

export function MakeTokenThesis({ token }: { token: TokenIdentity }) {
  return (
    <Button asChild>
      <Link to="/create" search={tokenPrefillSearch(token)}>
        <Plus aria-hidden="true" /> Make a thesis
      </Link>
    </Button>
  );
}
