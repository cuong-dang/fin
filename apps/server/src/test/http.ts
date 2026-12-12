/**
 * Route-test helpers. Tests build the real app (same plugins, error
 * handler, and routes as production) and drive it with `app.inject()`
 * — no network, no listening socket.
 */

import { buildApp } from "../app.js";

export type TestApp = Awaited<ReturnType<typeof buildApp>>;

export async function buildTestApp(): Promise<TestApp> {
  const app = await buildApp({ logger: false });
  await app.ready();
  return app;
}

/**
 * Headers for a workspace-scoped request made as `userId`: a JWT signed
 * with the app's own secret, plus the active-workspace header that the
 * `authenticate` hook checks against `workspace_members`.
 */
export function authHeaders(
  app: TestApp,
  ids: { userId: string; workspaceId: string },
) {
  const token = app.jwt.sign({
    userId: ids.userId,
    email: "test@example.com",
    name: "Test User",
  });
  return {
    authorization: `Bearer ${token}`,
    "x-workspace-id": ids.workspaceId,
  };
}
