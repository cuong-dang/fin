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

const queryClient = new QueryClient({
  defaultOptions: {
    // Failed queries show their error at once. By default TanStack
    // retries three times over about 7 seconds, and pages render nothing
    // while they load, so a deleted record's Not found took that long.
    queries: { retry: false },
    // The one place that reports a failed save, delete or other change.
    // A mutation's own `onError` would replace it, so one that has
    // something to undo does it in `onSettled`.
    mutations: { onError: (e) => alert(e.message) },
  },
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
