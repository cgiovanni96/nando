import type { DocumentModule } from "@nando/capability-knowledge";
import { Hono } from "hono";

import { bearerAuth } from "@api/http/middleware/auth";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import { createCreatePageRoute } from "./operations/create-page/route";
import { createDeleteDocumentRoute } from "./operations/delete-document/route";
import { createGetDocumentRoute } from "./operations/get-document/route";
import { createGetOrCreateNoteRoute } from "./operations/get-or-create-note/route";
import { createListDeletedDocumentsRoute } from "./operations/list-deleted-documents/route";
import { createListPagesRoute } from "./operations/list-pages/route";
import { createRestoreDocumentRoute } from "./operations/restore-document/route";
import { createSaveDocumentRoute } from "./operations/save-document/route";

/**
 * Composizione del route group `documents`.
 *
 * `/deleted` è registrata prima di `/:docId`: Hono sceglie la prima route che
 * corrisponde. Le route sono concatenate per conservare i tipi in `hc<AppType>`.
 */
export function createDocumentRoutes(deps: ApiDeps, documents: DocumentModule) {
  const auth = bearerAuth(deps.config.INTERNAL_TOKEN, deps.config.OWNER_USER_ID);

  return new Hono<ApiEnv>()
    .use("/api/documents", auth)
    .use("/api/documents/*", auth)
    .route("/", createListPagesRoute(documents))
    .route("/", createListDeletedDocumentsRoute(documents))
    .route("/", createGetDocumentRoute(documents))
    .route("/", createCreatePageRoute(deps, documents))
    .route("/", createGetOrCreateNoteRoute(deps, documents))
    .route("/", createSaveDocumentRoute(deps, documents))
    .route("/", createDeleteDocumentRoute(deps, documents))
    .route("/", createRestoreDocumentRoute(deps, documents));
}
