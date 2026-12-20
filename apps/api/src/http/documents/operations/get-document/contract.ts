import { DOCUMENT_SCHEMA_VERSION } from "@nando/capability-knowledge/document-schema";
import { z } from "zod";

import {
  documentContentExample,
  documentContentSchema,
  documentSummaryDtoFactory,
  documentSummaryDtoSchema,
} from "@api/http/documents/contract/shared";
import { successEnvelopeSchema } from "@api/http/envelope";

export const documentDtoSchema = documentSummaryDtoSchema.extend({
  content: documentContentSchema,
  schemaVersion: z.number().int().positive(),
  /** Parti salvate che lo schema non conosce; se non è vuoto il documento è in sola lettura. */
  droppedNodes: z.array(z.string()),
});

export const documentResponseSchema = successEnvelopeSchema(documentDtoSchema);

export type DocumentDto = z.infer<typeof documentDtoSchema>;

export const documentResponseExample = documentResponseSchema.parse({
  ok: true,
  data: {
    ...documentSummaryDtoFactory(),
    content: documentContentExample,
    schemaVersion: DOCUMENT_SCHEMA_VERSION,
    droppedNodes: [],
  },
});
