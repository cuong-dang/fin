import "@mantine/core/styles.css";
import "@mantine/charts/styles.css";
import "./globals.css";

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LucideProvider } from "lucide-react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";

import { App } from "./app";
import { ICON_SIZE, theme } from "./theme";

// Failed queries show their error at once. By default TanStack
// retries three times over about 7 seconds, and pages render nothing
// while they load, so a deleted record's Not found took that long.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MantineProvider theme={theme}>
      <LucideProvider size={ICON_SIZE}>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </QueryClientProvider>
      </LucideProvider>
    </MantineProvider>
  </StrictMode>,
);
