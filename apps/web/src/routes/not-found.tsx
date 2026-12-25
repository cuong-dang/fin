import { Button, Stack, Title } from "@mantine/core";
import { Link } from "react-router";

export function NotFoundRoute() {
  return (
    <Stack align="center" h="100%" justify="center">
      <Title>Not found</Title>
      <Button component={Link} to="/">
        Go home
      </Button>
    </Stack>
  );
}
