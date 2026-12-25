import { CenteredPage } from "@/components/centered-page";

import { Button } from "@mantine/core";
import { Link } from "react-router";

export function NotFoundRoute() {
  return (
    <CenteredPage title="Not found">
      <Button component={Link} to="/">
        Go home
      </Button>
    </CenteredPage>
  );
}
