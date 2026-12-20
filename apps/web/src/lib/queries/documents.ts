import type { DocumentContent } from "@nando/capability-knowledge/document-schema";
import { queryOptions } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";

import { toApiError } from "@web/lib/api-error";
import { browserApiClient } from "@web/lib/browser-api-client";

type PageListResponse = InferResponseType<typeof browserApiClient.api.documents.$get, 200>;
type DeletedDocumentListResponse = InferResponseType<
  typeof browserApiClient.api.documents.deleted.$get,
  200
>;
type DocumentResponse = InferResponseType<
  (typeof browserApiClient.api.documents)[":docId"]["$get"],
  200
>;

/** Pagina o nota senza contenuto: la forma di elenchi e comandi. */
export type DocumentItem = PageListResponse["data"]["items"][number];
export type DeletedDocumentItem = DeletedDocumentListResponse["data"]["items"][number];

/** Il contract descrive solo la radice del contenuto; i nodi li tipa lo schema condiviso. */
export type DocumentDetail = Omit<DocumentResponse["data"], "content"> & {
  content: DocumentContent;
};

/** Filtro Space dell'elenco: uno Space, le pagine senza Space o tutte (`null`). */
export type DocumentSpaceFilter = string | "inbox" | null;

/** Le pagine si concatenano seguendo `nextCursor`, in ordine del server. */
async function fetchPages(spaceId: DocumentSpaceFilter): Promise<DocumentItem[]> {
  const items: DocumentItem[] = [];
  let cursor: string | null = null;

  do {
    const response = await browserApiClient.api.documents.$get({
      query: {
        limit: "100",
        ...(spaceId === null ? {} : { spaceId }),
        ...(cursor === null ? {} : { cursor }),
      },
    });

    if (!response.ok) {
      throw await toApiError(response, "Non è stato possibile caricare i documenti.");
    }

    const page: PageListResponse["data"] = ((await response.json()) as PageListResponse).data;

    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null);

  return items;
}

export function pagesQueryOptions(spaceId: DocumentSpaceFilter) {
  return queryOptions({
    queryKey: ["documents", "pages", spaceId] as const,
    queryFn: () => fetchPages(spaceId),
    staleTime: 30_000,
  });
}

async function fetchDeletedDocuments(): Promise<DeletedDocumentItem[]> {
  const response = await browserApiClient.api.documents.deleted.$get({ query: { limit: "50" } });

  if (!response.ok) {
    throw await toApiError(response, "Non è stato possibile caricare il cestino.");
  }

  return ((await response.json()) as DeletedDocumentListResponse).data.items;
}

/** Pagine e note nel cestino, accanto a `["trash", "tasks"]`. */
export const deletedDocumentsQueryOptions = queryOptions({
  queryKey: ["trash", "documents"] as const,
  queryFn: fetchDeletedDocuments,
  staleTime: 30_000,
});

async function fetchDocument(docId: string): Promise<DocumentDetail> {
  const response = await browserApiClient.api.documents[":docId"].$get({ param: { docId } });

  if (!response.ok) {
    throw await toApiError(response, "Non è stato possibile caricare il documento.");
  }

  return ((await response.json()) as { data: DocumentDetail }).data;
}

/** Documento col contenuto e la `version` da rimandare al salvataggio. */
export function documentQueryOptions(docId: string) {
  return queryOptions({
    queryKey: ["documents", "detail", docId] as const,
    queryFn: () => fetchDocument(docId),
    staleTime: 30_000,
  });
}
