import { CenteredPage } from "@/components/centered-page";
import { API_BASE } from "@/lib/api";

import { Button } from "@mantine/core";

export function SignInRoute() {
  return (
    <CenteredPage title="Sign in to fin">
      <Button component="a" href={`${API_BASE}/api/auth/google/start`}>
        Continue with Google
      </Button>
    </CenteredPage>
  );
}
