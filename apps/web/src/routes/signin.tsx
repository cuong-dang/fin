import { API_BASE } from "@/lib/api";

import { Button, Stack, Title } from "@mantine/core";

export function SignInRoute() {
  return (
    <Stack align="center" h="100%" justify="center">
      <Title order={4}>Sign in to fin</Title>
      <Button component="a" href={`${API_BASE}/api/auth/google/start`}>
        Continue with Google
      </Button>
    </Stack>
  );
}
