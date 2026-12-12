import { PageShell } from "@/components/page-shell.js";

import { NavLink } from "@mantine/core";
import { Link } from "react-router";

export function SettingsRoute() {
  return (
    <PageShell title="Settings">
      <NavLink
        component={Link}
        description="Manage accounts and account groups, archive paid-off loans"
        label="Accounts"
        to="/settings/accounts"
      />
      <NavLink
        component={Link}
        description="Choose which accounts each transaction picker lists"
        label="Account pickers"
        to="/settings/account-pickers"
      />
      <NavLink
        component={Link}
        description="Categories, subcategories, and tags"
        label="Categories & tags"
        to="/settings/categories"
      />
      <NavLink
        component={Link}
        description="Recurring charges — utilities, subscriptions, taxes & fees"
        label="Bills"
        to="/settings/bills"
      />
      <NavLink
        component={Link}
        description="Set spending caps and income targets per category"
        label="Budgets"
        to="/settings/budgets"
      />
    </PageShell>
  );
}
