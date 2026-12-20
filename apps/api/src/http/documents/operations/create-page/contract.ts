import { z } from "zod";

import {
  documentSummaryDtoFactory,
  documentSummaryResponseSchema,
  documentTitleSchema,
  EXAMPLE_COMMAND_ID,
  EXAMPLE_DOCUMENT_SPACE_ID,
} from "@api/http/documents/contract/shared";
import { uuidV7Schema } from "@api/http/envelope";

export const createPageRequestSchema = z.object({
  commandId: uuidV7Schema,
  title: documentTitleSchema,
  /** `null` crea la pagina in Inbox. */
  spaceId: z.uuid().nullable(),
});

export type CreatePageRequest = z.infer<typeof createPageRequestSchema>;

export function createPageRequestFactory(
  overrides: Partial<CreatePageRequest> = {},
): CreatePageRequest {
  return createPageRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    title: "",
    spaceId: EXAMPLE_DOCUMENT_SPACE_ID,
    ...overrides,
  });
}

export const createPageRequestExample = createPageRequestFactory();

export const createdPageResponseExample = documentSummaryResponseSchema.parse({
  ok: true,
  data: documentSummaryDtoFactory({ title: "" }),
});
