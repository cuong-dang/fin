import { LoadError } from "@/components/load-state";
import { getToken, getWorkspaceId, setToken, setWorkspaceId } from "@/lib/auth";
import { me } from "@/lib/endpoints";

import { Button, Stack, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";

/**
 * Captures #token=... from the URL fragment set by the server's OAuth
 * callback redirect, stores it in localStorage, then fetches /me to learn
 * which workspaces the user belongs to and stashes a default group id
 * before navigating home.
 *
 * StrictMode idempotency: the first effect run reads the fragment, stores
 * the token, and strips the fragment from the URL. The second run sees an
 * empty fragment but reads the stored token back from localStorage — so
 * we decide "signed in?" from storage, never from the fragment's presence.
 * Without that, run 2 would wrongly bounce the user to /signin.
 */
export function AuthCallbackRoute() {
  const navigate = useNavigate();
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const fragmentToken = hash.get("token");
    if (fragmentToken) {
      setToken(fragmentToken);
      window.history.replaceState(null, "", "/auth/callback");
    }

    const token = getToken();
    if (!token) {
      navigate("/signin", { replace: true });
      return;
    }

    // Short-circuit if already bootstrapped — e.g., user refreshes
    // /auth/callback after the first visit completed. Avoids a redundant
    // /me round-trip. (Doesn't apply to StrictMode's double-effect, since
    // both runs fire before the first's /me resolves.)
    if (getWorkspaceId()) {
      navigate("/", { replace: true });
      return;
    }

    me()
      .then(({ workspaces }) => {
        // TODO: Support multiple workspaces.
        const [first] = workspaces;
        if (!first) {
          throw new Error("Invariant: /me returned a user with no workspace");
        }
        setWorkspaceId(first.id);
        navigate("/charts", { replace: true });
      })
      .catch((e: Error) => setError(e));
  }, [navigate]);

  // Laid out like Not found. A Back link would return to Google's
  // consent page, so the way out is a fresh sign-in.
  if (error) {
    return (
      <Stack align="center" h="100%" justify="center">
        <Title order={4}>Sign-in failed</Title>
        <LoadError error={error} />
        <Button component={Link} to="/signin">
          Back to sign in
        </Button>
      </Stack>
    );
  }
  return null;
}
