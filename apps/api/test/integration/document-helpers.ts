import { newId } from "@nando/kernel";
import { expect } from "vitest";
import type { z } from "zod";

import {
  createPageRequestFactory,
  deletedDocumentListResponseSchema,
  documentCommandRequestFactory,
  documentResponseSchema,
  documentSummaryResponseSchema,
  getOrCreateNoteRequestFactory,
  pageListResponseSchema,
  saveDocumentRequestFactory,
  type DeletedDocumentDto,
  type DocumentDto,
  type DocumentSummaryDto,
  type GetOrCreateNoteRequest,
  type SaveDocumentRequest,
} from "@api/http/documents/contract";
import { errorEnvelopeSchema } from "@api/http/envelope";
import { get, post } from "./tasks/helpers";

/** Verifica lo status e legge il body con lo schema documentato. */
async function parse<T extends z.ZodType>(response: Response, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await response.json());

  expect(response.status).toBe(200);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
  return parsed.data;
}

export async function expectError(response: Response, status: number, code: string) {
  const parsed = errorEnvelopeSchema.parse(await response.json());

  expect({ status: response.status, code: parsed.error.code }).toEqual({ status, code });
  return parsed.error;
}

export async function createPage(
  input: { title?: string; spaceId?: string | null } = {},
): Promise<DocumentSummaryDto> {
  const response = await post(
    "/api/documents",
    createPageRequestFactory({ commandId: newId(), spaceId: null, ...input }),
  );
  return (await parse(response, documentSummaryResponseSchema)).data;
}

export function postNote(owner: Pick<GetOrCreateNoteRequest, "ownerType" | "ownerId">) {
  return post(
    "/api/documents/note",
    getOrCreateNoteRequestFactory({ commandId: newId(), ...owner }),
  );
}

export async function openNote(
  ownerType: GetOrCreateNoteRequest["ownerType"],
  ownerId: string,
): Promise<DocumentSummaryDto> {
  const response = await postNote({ ownerType, ownerId });
  return (await parse(response, documentSummaryResponseSchema)).data;
}

export async function readDocument(docId: string): Promise<DocumentDto> {
  return (await parse(await get(`/api/documents/${docId}`), documentResponseSchema)).data;
}

export function postSave(docId: string, input: Partial<SaveDocumentRequest> = {}) {
  return post(
    `/api/documents/${docId}/save`,
    saveDocumentRequestFactory({ commandId: newId(), spaceId: null, ...input }),
  );
}

export async function saveDocument(
  docId: string,
  input: Partial<SaveDocumentRequest> = {},
): Promise<DocumentSummaryDto> {
  return (await parse(await postSave(docId, input), documentSummaryResponseSchema)).data;
}

export function postCommand(docId: string, command: "delete" | "restore") {
  return post(
    `/api/documents/${docId}/${command}`,
    documentCommandRequestFactory({ commandId: newId() }),
  );
}

export async function runCommand(
  docId: string,
  command: "delete" | "restore",
): Promise<DocumentSummaryDto> {
  return (await parse(await postCommand(docId, command), documentSummaryResponseSchema)).data;
}

export async function listPages(query = "") {
  return (await parse(await get(`/api/documents${query}`), pageListResponseSchema)).data;
}

export async function pageIds(query = ""): Promise<string[]> {
  return (await listPages(query)).items.map((item) => item.id);
}

export async function listDeleted(query = ""): Promise<DeletedDocumentDto[]> {
  const response = await get(`/api/documents/deleted${query}`);
  return (await parse(response, deletedDocumentListResponseSchema)).data.items;
}
