import { Tooltip } from "@mantine/core";
import { Info, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * A small dimmed icon, `Info` unless `icon` says otherwise, that
 * explains itself in a tooltip: what a chart shows, or what a mark
 * beside a name means.
 */
export function InfoTip({
  label,
  icon: Icon = Info,
  "aria-label": ariaLabel,
}: {
  label: ReactNode;
  icon?: LucideIcon;
  "aria-label"?: string;
}) {
  return (
    <Tooltip label={label}>
      <Icon
        aria-label={ariaLabel}
        color="var(--mantine-color-dimmed)"
        size={14}
      />
    </Tooltip>
  );
}
