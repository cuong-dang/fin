import { Anchor } from "@mantine/core";
import { useNavigate } from "react-router";

export function BackLink() {
  const navigate = useNavigate();
  return (
    <Anchor
      c="dimmed"
      component="button"
      // A Stack stretches its children, which would make Back a
      // full-width button.
      w="fit-content"
      onClick={() => navigate(-1)}
    >
      ← Back
    </Anchor>
  );
}
