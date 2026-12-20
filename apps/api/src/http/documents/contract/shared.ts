import {
  DOCUMENT_KINDS,
  DOCUMENT_TITLE_MAX_LENGTH,
  NOTE_OWNER_TYPES,
} from "@nando/capability-knowledge";
import { sampleDocumentContent } from "@nando/capability-knowledge/document-schema";
import { z } from "zod";

import { successEnvelopeSchema, uuidV7Schema } from "@api/http/envelope";

export const EXAMPLE_COMMAND_ID = "0199a4c2-7a10-7000-8000-000000000001";
export const EXAMPLE_DOCUMENT_ID = "0199a4c2-7a10-7000-8000-000000000601";
export const EXAMPLE_NOTE_ID = "0199a4c2-7a10-7000-8000-000000000602";
export const EXAMPLE_DOCUMENT_SPACE_ID = "0199a4c2-7a10-7000-8000-000000000401";
export const EXAMPLE_NOTE_OWNER_ID = "0199a4c2-7a10-7000-8000-000000000301";
export const EXAMPLE_TIMESTAMP = "2026-12-16T09:00:00.000Z";

/** Può essere vuoto: un documento nasce prima di avere un titolo. */
export const documentTitleSchema = z.string().trim().max(DOCUMENT_TITLE_MAX_LENGTH);

/**
 * JSON ProseMirror. Qui si controlla solo la radice: nodi, attributi e
 * `blockId` li valida il modulo con lo schema condiviso con l'editor
 * (`@nando/capability-knowledge/document-schema`).
 */
export const documentContentSchema = z.strictObject({
  type: z.literal("doc"),
  content: z.array(z.looseObject({ type: z.string().min(1) })).min(1),
});

/** Un documento senza contenuto: elenchi e risposte dei comandi. */
export const documentSummaryDtoSchema = z.object({
  id: z.uuid(),
  kind: z.enum(DOCUMENT_KINDS),
  title: z.string(),
  /** Space della pagina; `null` in Inbox e per ogni nota. */
  spaceId: z.uuid().nullable(),
  /** Proprietario della nota; `null` per una pagina. */
  ownerType: z.enum(NOTE_OWNER_TYPES).nullable(),
  ownerId: z.uuid().nullable(),
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  deletedAt: z.iso.datetime().nullable(),
  restorableUntil: z.iso.datetime().nullable(),
});

export const documentIdParamsSchema = z.object({ docId: z.uuid() });

export const documentCommandRequestSchema = z.object({ commandId: uuidV7Schema });

/** Paginazione condivisa dagli elenchi. */
export const documentPageQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const documentSummaryResponseSchema = successEnvelopeSchema(documentSummaryDtoSchema);

export type DocumentSummaryDto = z.infer<typeof documentSummaryDtoSchema>;
export type DocumentCommandRequest = z.infer<typeof documentCommandRequestSchema>;

export function documentSummaryDtoFactory(
  overrides: Partial<DocumentSummaryDto> = {},
): DocumentSummaryDto {
  return documentSummaryDtoSchema.parse({
    id: EXAMPLE_DOCUMENT_ID,
    kind: "page",
    title: "Protocollo digiuno",
    spaceId: EXAMPLE_DOCUMENT_SPACE_ID,
    ownerType: null,
    ownerId: null,
    version: 1,
    createdAt: EXAMPLE_TIMESTAMP,
    updatedAt: EXAMPLE_TIMESTAMP,
    deletedAt: null,
    restorableUntil: null,
    ...overrides,
  });
}

/** Nota vuota di un task, come nasce dal get-or-create. */
export function noteSummaryDtoFactory(
  overrides: Partial<DocumentSummaryDto> = {},
): DocumentSummaryDto {
  return documentSummaryDtoFactory({
    id: EXAMPLE_NOTE_ID,
    kind: "note",
    title: "",
    spaceId: null,
    ownerType: "task",
    ownerId: EXAMPLE_NOTE_OWNER_ID,
    ...overrides,
  });
}

export function documentCommandRequestFactory(
  overrides: Partial<DocumentCommandRequest> = {},
): DocumentCommandRequest {
  return documentCommandRequestSchema.parse({ commandId: EXAMPLE_COMMAND_ID, ...overrides });
}

export const documentCommandRequestExample = documentCommandRequestFactory();

/** Contenuto d'esempio con tutti i nodi e i mark v1. */
export const documentContentExample = documentContentSchema.parse(sampleDocumentContent());
