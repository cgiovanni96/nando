import { doc } from "@nando/capability-knowledge";
import { newId } from "@nando/kernel";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { archiveSpace, createSpace, createTask, deleteTask, handle } from "./tasks/helpers";
import {
  expectError,
  listDeleted,
  openNote,
  pageIds,
  postCommand,
  postNote,
  postSave,
  readDocument,
  runCommand,
  saveDocument,
} from "./document-helpers";

afterAll(async () => {
  await handle.close();
});

describe("note get-or-create", () => {
  it("gives one note to each owner, task or Space", async () => {
    const space = await createSpace("Salute");
    const task = await createTask({ title: "Prenotare la visita", spaceId: space.id });

    const taskNote = await openNote("task", task.id);
    const spaceNote = await openNote("space", space.id);

    expect(taskNote).toMatchObject({
      kind: "note",
      title: "",
      spaceId: null,
      ownerType: "task",
      ownerId: task.id,
    });
    expect(spaceNote).toMatchObject({ ownerType: "space", ownerId: space.id });

    await saveDocument(taskNote.id, { title: "" });
    expect(await openNote("task", task.id)).toMatchObject({ id: taskNote.id, version: 2 });
    expect(await openNote("space", space.id)).toEqual(spaceNote);
    expect(await pageIds()).toEqual([]);
  });

  it("creates a single note when two requests race", async () => {
    const task = await createTask({ title: "Comprare il pane" });

    const notes = await Promise.all([openNote("task", task.id), openNote("task", task.id)]);

    expect(notes[0].id).toBe(notes[1].id);
    expect(await handle.db.select().from(doc)).toHaveLength(1);
  });

  it("answers 404 when the owner is missing, deleted or of the other type", async () => {
    const task = await createTask({ title: "Task cancellato" });
    await deleteTask(task.id);
    const space = await createSpace("Casa");

    for (const owner of [
      { ownerType: "task", ownerId: newId() },
      { ownerType: "space", ownerId: newId() },
      { ownerType: "task", ownerId: task.id },
      { ownerType: "task", ownerId: space.id },
    ] as const) {
      await expectError(await postNote(owner), 404, "not_found");
    }
    expect(await handle.db.select().from(doc)).toEqual([]);
  });
});

describe("note rules", () => {
  it("has no Space of its own", async () => {
    const space = await createSpace("Lavoro");
    const note = await openNote("space", space.id);

    await expectError(await postSave(note.id, { spaceId: space.id }), 422, "domain_rule_violation");
  });

  it("is read-only when the owner's Space is archived", async () => {
    const space = await createSpace("Archivio");
    const task = await createTask({ title: "Vecchio task", spaceId: space.id });
    const other = await createTask({ title: "Senza nota", spaceId: space.id });
    const notes = [await openNote("task", task.id), await openNote("space", space.id)];
    await archiveSpace(space.id);

    for (const note of notes) {
      await expectError(await postSave(note.id), 422, "domain_rule_violation");
      await expectError(await postCommand(note.id, "delete"), 422, "domain_rule_violation");
    }
    expect((await openNote("space", space.id)).id).toBe(notes[1]?.id);
    await expectError(
      await postNote({ ownerType: "task", ownerId: other.id }),
      422,
      "domain_rule_violation",
    );
  });

  it("survives its owner as a readable and writable orphan", async () => {
    const task = await createTask({ title: "Task di passaggio" });
    const note = await openNote("task", task.id);
    await deleteTask(task.id);

    expect(await saveDocument(note.id, { title: "Resta" })).toMatchObject({ version: 2 });
    expect(await readDocument(note.id)).toMatchObject({ title: "Resta", ownerId: task.id });
  });
});

describe("note restore", () => {
  it("links the note back to its owner", async () => {
    const task = await createTask({ title: "Comprare il pane" });
    const note = await openNote("task", task.id);
    await runCommand(note.id, "delete");

    expect(await listDeleted()).toMatchObject([{ id: note.id, ownerHasActiveNote: false }]);

    await runCommand(note.id, "restore");
    expect((await openNote("task", task.id)).id).toBe(note.id);
  });

  it("is refused while the owner has a new note, and the trash says so", async () => {
    const task = await createTask({ title: "Comprare il pane" });
    const old = await openNote("task", task.id);
    await runCommand(old.id, "delete");
    const fresh = await openNote("task", task.id);

    expect(fresh.id).not.toBe(old.id);
    expect(await listDeleted()).toMatchObject([{ id: old.id, ownerHasActiveNote: true }]);

    const error = await expectError(
      await postCommand(old.id, "restore"),
      422,
      "domain_rule_violation",
    );
    expect(error.message).toContain("nota nuova");
    expect((await openNote("task", task.id)).id).toBe(fresh.id);
    expect((await readDocument(old.id)).deletedAt).not.toBeNull();

    // Liberato il posto, la vecchia torna.
    await runCommand(fresh.id, "delete");
    await runCommand(old.id, "restore");
    expect((await openNote("task", task.id)).id).toBe(old.id);
  });

  it("cannot be bypassed: the database refuses a second active note", async () => {
    const task = await createTask({ title: "Comprare il pane" });
    const old = await openNote("task", task.id);
    await runCommand(old.id, "delete");
    await openNote("task", task.id);

    await expect(
      handle.db.update(doc).set({ deletedAt: null }).where(eq(doc.id, old.id)),
    ).rejects.toThrow();
  });
});
