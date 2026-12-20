import { z } from "zod";

import {
  documentContentExample,
  documentContentSchema,
  documentSummaryDtoFactory,
  documentSummaryResponseSchema,
  documentTitleSchema,
  EXAMPLE_COMMAND_ID,
  EXAMPLE_DOCUMENT_SPACE_ID,
} from "@api/http/documents/contract/shared";
import { uuidV7Schema } from "@api/http/envelope";

export const saveDocumentRequestSchema = z.object({
  commandId: uuidV7Schema,
  /** `version` letta dal client: se non è più quella corrente la risposta è 409. */
  expectedVersion: z.number().int().positive(),
  title: documentTitleSchema,
  /** Space della pagina, `null` per l'Inbox. Sempre `null` per una nota. */
  spaceId: z.uuid().nullable(),
  content: documentContentSchema,
});

export type SaveDocumentRequest = z.infer<typeof saveDocumentRequestSchema>;

export function saveDocumentRequestFactory(
  overrides: Partial<SaveDocumentRequest> = {},
): SaveDocumentRequest {
  return saveDocumentRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    expectedVersion: 1,
    title: "Protocollo digiuno",
    spaceId: EXAMPLE_DOCUMENT_SPACE_ID,
    content: documentContentExample,
    ...overrides,
  });
}

export const saveDocumentRequestExample = saveDocumentRequestFactory();

export const savedDocumentResponseExample = documentSummaryResponseSchema.parse({
  ok: true,
  data: documentSummaryDtoFactory({ version: 2, updatedAt: "2026-12-16T09:05:00.000Z" }),
});
