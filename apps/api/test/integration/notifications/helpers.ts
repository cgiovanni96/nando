import { createTestDatabase, parseApiConfig, TEST_OWNER_ID } from "@nando/platform";

import { createApiApp } from "@api/http/app";

export const INTERNAL_TOKEN = "0123456789abcdef0123456789abcdef";

export const config = parseApiConfig({
  NODE_ENV: "test",
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  OWNER_USER_ID: TEST_OWNER_ID,
  INTERNAL_TOKEN,
  DOCS_ENABLED: "true",
});

export const handle = createTestDatabase();
export const app = createApiApp({ config, db: handle.db });

const authHeaders = {
  authorization: `Bearer ${INTERNAL_TOKEN}`,
};

export async function post(path: string, body: unknown): Promise<Response> {
  return app.request(path, {
    method: "POST",
    headers: { ...authHeaders, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function get(path: string): Promise<Response> {
  return app.request(path, { headers: authHeaders });
}
