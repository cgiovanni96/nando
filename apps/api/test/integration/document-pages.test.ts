import { doc } from "@nando/capability-knowledge";
import { sampleDocumentContent } from "@nando/capability-knowledge/document-schema";
import { newId } from "@nando/kernel";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { createPageRequestFactory, saveDocumentRequestFactory } from "@api/http/documents/contract";
import { app, archiveSpace, createSpace, createTask, get, handle, post } from "./tasks/helpers";
import {
  createPage,
  expectError,
  listDeleted,
  listPages,
  openNote,
  pageIds,
  postCommand,
  postSave,
  readDocument,
  runCommand,
  saveDocument,
} from "./document-helpers";

afterAll(async () => {
  await handle.close();
});

const DAY = 24 * 60 * 60 * 1000;

describe("document create and list", () => {
  it("creates an empty page in a Space or in Inbox", async () => {
    const space = await createSpace("Lavoro");
    const inSpace = await createPage({ title: "  Riunione  ", spaceId: space.id });
    const inInbox = await createPage();

    expect(inSpace).toMatchObject({
      kind: "page",
      title: "Riunione",
      spaceId: space.id,
      ownerType: null,
      ownerId: null,
      version: 1,
      deletedAt: null,
    });
    expect(inInbox).toMatchObject({ title: "", spaceId: null });
    expect((await readDocument(inInbox.id)).content.content).toHaveLength(1);

    expect(await pageIds(`?spaceId=${space.id}`)).toEqual([inSpace.id]);
    expect(await pageIds("?spaceId=inbox")).toEqual([inInbox.id]);
    expect((await pageIds()).toSorted()).toEqual([inSpace.id, inInbox.id].toSorted());
  });

  it("replays the same commandId without a second page", async () => {
    const request = createPageRequestFactory({ commandId: newId(), spaceId: null });

    const first = await (await post("/api/documents", request)).json();
    const replay = await (await post("/api/documents", request)).json();

    expect(replay).toEqual(first);
    expect(await pageIds()).toHaveLength(1);
  });

  it("orders by last change, paginates and leaves the notes out", async () => {
    const pages = [await createPage(), await createPage(), await createPage()];
    const task = await createTask({ title: "Comprare il pane" });
    await openNote("task", task.id);

    // Stesso istante per due pagine: a parità il cursore riprende per id.
    const at = new Date("2026-12-16T09:00:00.000Z");
    await handle.db.update(doc).set({ updatedAt: at });
    await handle.db
      .update(doc)
      .set({ updatedAt: new Date(at.getTime() + 1000) })
      .where(eq(doc.id, pages[2]?.id ?? ""));

    const first = await listPages("?limit=2");
    const second = await listPages(`?limit=2&cursor=${first.nextCursor}`);

    expect(first.items.map((item) => item.id)).toEqual([pages[2]?.id, pages[0]?.id]);
    expect(second.items.map((item) => item.id)).toEqual([pages[1]?.id]);
    expect(second.nextCursor).toBeNull();
  });

  it("refuses an unknown or archived Space and a missing token", async () => {
    const space = await createSpace("Archivio");
    await archiveSpace(space.id);
    const create = (spaceId: string) =>
      post("/api/documents", createPageRequestFactory({ commandId: newId(), spaceId }));

    await expectError(await create(newId()), 404, "not_found");
    await expectError(await create(space.id), 422, "domain_rule_violation");
    await expectError(await app.request("/api/documents"), 401, "unauthorized");
    await expectError(await get(`/api/documents/${newId()}`), 404, "not_found");
  });
});

describe("document save", () => {
  it("returns the same JSON for a document with every v1 node", async () => {
    const created = await createPage();
    const content = sampleDocumentContent();

    const saved = await saveDocument(created.id, { title: "Protocollo", content });
    const read = await readDocument(created.id);

    expect(saved).toMatchObject({ title: "Protocollo", version: 2 });
    expect(read).toMatchObject({ version: 2, schemaVersion: 1, droppedNodes: [] });
    expect(read.content).toEqual(content);
  });

  it("answers 409 to an old version and writes nothing", async () => {
    const created = await createPage();
    await saveDocument(created.id, { title: "Dal telefono" });
    const before = await readDocument(created.id);

    const response = await postSave(created.id, { title: "Dal desktop", expectedVersion: 1 });
    const error = await expectError(response, 409, "version_conflict");

    expect(error.details).toEqual({ currentVersion: 2 });
    expect(await readDocument(created.id)).toEqual(before);
  });

  it("lets only one of two concurrent saves through", async () => {
    const created = await createPage();

    const responses = await Promise.all([
      postSave(created.id, { title: "A" }),
      postSave(created.id, { title: "B" }),
    ]);

    expect(responses.map((response) => response.status).toSorted()).toEqual([200, 409]);
    expect((await readDocument(created.id)).version).toBe(2);
  });

  it("moves a page between Inbox and a Space", async () => {
    const space = await createSpace("Salute");
    const created = await createPage();

    await saveDocument(created.id, { spaceId: space.id });
    expect(await pageIds("?spaceId=inbox")).toEqual([]);
    expect(await pageIds(`?spaceId=${space.id}`)).toEqual([created.id]);

    await saveDocument(created.id, { spaceId: null, expectedVersion: 2 });
    expect(await pageIds("?spaceId=inbox")).toEqual([created.id]);
  });

  it("rejects content outside the shared schema and says where", async () => {
    const created = await createPage();
    const content = {
      type: "doc" as const,
      content: [
        {
          type: "paragraph",
          attrs: { blockId: newId() },
          content: [{ type: "wikilink", attrs: { docId: null, label: "Digiuno" } }],
        },
      ],
    };

    const error = await expectError(
      await postSave(created.id, { content }),
      400,
      "validation_error",
    );

    expect(error.details).toEqual({
      issues: [{ path: "doc.content.0.content.0", reason: "Nodo sconosciuto: wikilink." }],
    });
    expect((await readDocument(created.id)).version).toBe(1);
  });

  it("marks a document with unknown nodes and refuses to overwrite it", async () => {
    const created = await createPage();
    const paragraph = { type: "paragraph", attrs: { blockId: newId() } };
    const stored = {
      type: "doc",
      content: [paragraph, { type: "video", attrs: { blockId: newId() } }],
    };
    await handle.db.update(doc).set({ content: stored }).where(eq(doc.id, created.id));

    const read = await readDocument(created.id);
    expect(read.droppedNodes).toEqual(["video"]);
    expect(read.content.content).toEqual([paragraph]);

    await expectError(await postSave(created.id), 422, "domain_rule_violation");
    const [row] = await handle.db.select().from(doc).where(eq(doc.id, created.id));
    expect(row?.content).toEqual(stored);
  });

  it("keeps a page of an archived Space read-only", async () => {
    const space = await createSpace("Archivio");
    const created = await createPage({ spaceId: space.id });
    await archiveSpace(space.id);

    // Nemmeno spostarla fuori: prima si riattiva lo Space.
    for (const spaceId of [space.id, null]) {
      await expectError(await postSave(created.id, { spaceId }), 422, "domain_rule_violation");
    }
    await expectError(await postCommand(created.id, "delete"), 422, "domain_rule_violation");
  });

  it("answers 404 for an unknown or deleted document", async () => {
    const created = await createPage();
    await runCommand(created.id, "delete");

    await expectError(await postSave(newId()), 404, "not_found");
    await expectError(await postSave(created.id, { expectedVersion: 2 }), 404, "not_found");
  });

  it("refuses the same commandId with a different payload", async () => {
    const created = await createPage();
    const request = saveDocumentRequestFactory({ commandId: newId(), spaceId: null });
    await post(`/api/documents/${created.id}/save`, request);

    const response = await post(`/api/documents/${created.id}/save`, {
      ...request,
      title: "Altro",
    });

    await expectError(response, 409, "idempotency_key_reuse");
  });
});

describe("document deletion with grace", () => {
  it("moves a page to the trash and back", async () => {
    const created = await createPage({ title: "Idee" });

    const deleted = await runCommand(created.id, "delete");

    expect(Date.parse(deleted.restorableUntil ?? "") - Date.parse(deleted.deletedAt ?? "")).toBe(
      7 * DAY,
    );
    expect(await pageIds()).toEqual([]);
    expect(await listDeleted()).toEqual([{ ...deleted, ownerHasActiveNote: false }]);
    expect((await readDocument(created.id)).deletedAt).toBe(deleted.deletedAt);
    expect(await runCommand(created.id, "delete")).toEqual(deleted);

    const restored = await runCommand(created.id, "restore");

    expect(restored).toMatchObject({ deletedAt: null, restorableUntil: null, version: 3 });
    expect(await pageIds()).toEqual([created.id]);
    expect(await listDeleted()).toEqual([]);
    expect(await runCommand(created.id, "restore")).toEqual(restored);
  });

  it("refuses a restore after the grace window", async () => {
    const created = await createPage();
    await runCommand(created.id, "delete");
    await handle.db
      .update(doc)
      .set({ deletedAt: new Date(Date.now() - 8 * DAY) })
      .where(eq(doc.id, created.id));

    await expectError(await postCommand(created.id, "restore"), 422, "domain_rule_violation");
  });

  it("answers 404 for an unknown document", async () => {
    await expectError(await postCommand(newId(), "delete"), 404, "not_found");
    await expectError(await postCommand(newId(), "restore"), 404, "not_found");
  });
});
