import { NOTE_OWNER_TYPES } from "@nando/capability-knowledge";
import { z } from "zod";

import {
  documentSummaryResponseSchema,
  EXAMPLE_COMMAND_ID,
  EXAMPLE_NOTE_OWNER_ID,
  noteSummaryDtoFactory,
} from "@api/http/documents/contract/shared";
import { uuidV7Schema } from "@api/http/envelope";

export const getOrCreateNoteRequestSchema = z.object({
  commandId: uuidV7Schema,
  ownerType: z.enum(NOTE_OWNER_TYPES),
  ownerId: z.uuid(),
});

export type GetOrCreateNoteRequest = z.infer<typeof getOrCreateNoteRequestSchema>;

export function getOrCreateNoteRequestFactory(
  overrides: Partial<GetOrCreateNoteRequest> = {},
): GetOrCreateNoteRequest {
  return getOrCreateNoteRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    ownerType: "task",
    ownerId: EXAMPLE_NOTE_OWNER_ID,
    ...overrides,
  });
}

export const getOrCreateNoteRequestExample = getOrCreateNoteRequestFactory();

export const noteResponseExample = documentSummaryResponseSchema.parse({
  ok: true,
  data: noteSummaryDtoFactory(),
});
