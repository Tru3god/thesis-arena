// Authentication adapter for the editor and independent hosting.

import type { Provider } from "@supabase/supabase-js";
import type { OAuthProvider } from "@lovable.dev/cloud-auth-js";
import { supabase } from "../supabase/client";


type SignInOptions = {
  redirect_uri?: string;
  extraParams?: Record<string, string>;
};

export const lovable = {
  auth: {
    signInWithOAuth: async (provider: OAuthProvider, opts?: SignInOptions) => {
      if (import.meta.env["VITE_AUTH_PROVIDER"] === "supabase") {
        return supabase.auth.signInWithOAuth({
          provider: provider as Provider,
          options: {
            ...(opts?.redirect_uri ? { redirectTo: opts.redirect_uri } : {}),
            ...(opts?.extraParams ? { queryParams: opts.extraParams } : {}),
          },
        });
      }
      const { createLovableAuth } = await import("@lovable.dev/cloud-auth-js");
      const result = await createLovableAuth().signInWithOAuth(provider, {
        ...opts,
        extraParams: {
          ...opts?.extraParams,
        },
      });

      if (result.redirected) {
        return result;
      }

      if (result.error) {
        return result;
      }

      try {
        await supabase.auth.setSession(result.tokens);
      } catch (e) {
        return { error: e instanceof Error ? e : new Error(String(e)) };
      }
      return result;
    },
  },
};
