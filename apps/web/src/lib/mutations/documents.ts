import type { DocumentContent } from "@nando/capability-knowledge/document-schema";
import { mutationOptions } from "@tanstack/react-query";
import type { InferRequestType } from "hono/client";

import { toApiError } from "@web/lib/api-error";
import { browserApiClient } from "@web/lib/browser-api-client";
import type { DocumentItem } from "@web/lib/queries/documents";

const documents = browserApiClient.api.documents;

type DocumentEndpoints = (typeof documents)[":docId"];

/** Body dei comandi, derivati dal contract delle route: nessuna seconda copia. */
export type CreatePageInput = InferRequestType<typeof documents.$post>["json"];
export type GetOrCreateNoteInput = InferRequestType<typeof documents.note.$post>["json"];
export type DocumentCommandInput = InferRequestType<DocumentEndpoints["delete"]["$post"]>["json"];
export type SaveDocumentInput = Omit<
  InferRequestType<DocumentEndpoints["save"]["$post"]>["json"],
  "content"
> & { content: DocumentContent };

/** I comandi rispondono col documento senza contenuto, attraverso l'idempotenza. */
async function readDocumentItem(response: Response, fallbackMessage: string) {
  if (!response.ok) throw await toApiError(response, fallbackMessage);

  return ((await response.json()) as { data: DocumentItem }).data;
}

export const createPageMutationOptions = mutationOptions({
  mutationFn: async (input: CreatePageInput) =>
    readDocumentItem(
      await documents.$post({ json: input }),
      "Non è stato possibile creare il documento.",
    ),
});

/** Nota del task o dello Space: quella che c'è già, o una nuova e vuota. */
export const getOrCreateNoteMutationOptions = mutationOptions({
  mutationFn: async (input: GetOrCreateNoteInput) =>
    readDocumentItem(
      await documents.note.$post({ json: input }),
      "Non è stato possibile aprire la nota.",
    ),
});

/**
 * Salvataggio con la `version` letta. Un 409 `version_conflict` vuol dire
 * «modificato altrove»: il chiamante smette di salvare e non riprova.
 */
export const saveDocumentMutationOptions = mutationOptions({
  mutationFn: async ({ docId, input }: { docId: string; input: SaveDocumentInput }) =>
    readDocumentItem(
      await documents[":docId"].save.$post({ param: { docId }, json: input }),
      "Non è stato possibile salvare il documento.",
    ),
});

export const deleteDocumentMutationOptions = mutationOptions({
  mutationFn: async ({ docId, input }: { docId: string; input: DocumentCommandInput }) =>
    readDocumentItem(
      await documents[":docId"].delete.$post({ param: { docId }, json: input }),
      "Non è stato possibile cancellare il documento.",
    ),
});

export const restoreDocumentMutationOptions = mutationOptions({
  mutationFn: async ({ docId, input }: { docId: string; input: DocumentCommandInput }) =>
    readDocumentItem(
      await documents[":docId"].restore.$post({ param: { docId }, json: input }),
      "Non è stato possibile ripristinare il documento.",
    ),
});
