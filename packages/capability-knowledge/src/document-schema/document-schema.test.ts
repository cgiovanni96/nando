import { newId } from "@nando/kernel";
import { describe, expect, it } from "vitest";

import { BLOCK_NODE_TYPES, isAllowedLink, markAttributes, nodeAttributes } from "./attributes";
import {
  emptyDocumentContent,
  parseDocumentContent,
  readDocumentContent,
  withBlockIds,
  type DocumentContent,
  type DocumentNodeJson,
} from "./content";
import { documentSchema } from "./extensions";
import { sampleDocumentContent } from "./sample";

const V1_NODES = [
  "blockquote",
  "bulletList",
  "callout",
  "codeBlock",
  "doc",
  "hardBreak",
  "heading",
  "horizontalRule",
  "image",
  "listItem",
  "orderedList",
  "paragraph",
  "table",
  "tableCell",
  "tableHeader",
  "tableRow",
  "text",
  "toggle",
];
const V1_MARKS = ["bold", "code", "italic", "link", "strike", "underline"];

function doc(...content: DocumentNodeJson[]): DocumentContent {
  return { type: "doc", content };
}

function paragraph(...content: DocumentNodeJson[]): DocumentNodeJson {
  return {
    type: "paragraph",
    attrs: { blockId: newId() },
    ...(content.length > 0 ? { content } : {}),
  };
}

function collect(content: DocumentContent): DocumentNodeJson[] {
  const visit = (node: DocumentNodeJson): DocumentNodeJson[] => [
    node,
    ...(node.content ?? []).flatMap(visit),
  ];
  return visit(content);
}

function issuesOf(input: unknown): string {
  const result = parseDocumentContent(input);
  expect(result.ok).toBe(false);
  return result.ok ? "" : JSON.stringify(result.error.details);
}

describe("schema v1", () => {
  it("has exactly the v1 nodes and marks, without wikilink", () => {
    expect(Object.keys(documentSchema.nodes).toSorted()).toEqual(V1_NODES);
    expect(Object.keys(documentSchema.marks).toSorted()).toEqual(V1_MARKS);
  });

  it("validates every attribute that the editor extensions declare", () => {
    for (const [name, type] of Object.entries(documentSchema.nodes)) {
      expect(Object.keys(nodeAttributes[name]?.shape ?? {}).toSorted(), name).toEqual(
        Object.keys(type.spec.attrs ?? {}).toSorted(),
      );
    }
    for (const [name, type] of Object.entries(documentSchema.marks)) {
      expect(Object.keys(markAttributes[name]?.shape ?? {}).toSorted(), name).toEqual(
        Object.keys(type.spec.attrs ?? {}).toSorted(),
      );
    }
  });

  it("gives a blockId to every block node and to nothing else", () => {
    const blocks = Object.values(documentSchema.nodes)
      .filter((type) => type.isBlock && type !== documentSchema.topNodeType)
      .map((type) => type.name);

    expect(BLOCK_NODE_TYPES.toSorted()).toEqual(blocks.toSorted());
  });
});

describe("blockId", () => {
  it("assigns a distinct UUIDv7 to every block at any depth", () => {
    const bare = JSON.parse(
      JSON.stringify(sampleDocumentContent(), (key, value: unknown) =>
        key === "blockId" ? undefined : value,
      ),
    ) as DocumentContent;

    const assigned = withBlockIds(bare, newId);
    const blocks = collect(assigned).filter((node) => BLOCK_NODE_TYPES.includes(node.type));
    const ids = blocks.map((node) => node.attrs?.blockId);

    expect(new Set(ids).size).toBe(blocks.length);
    expect(parseDocumentContent(assigned).ok).toBe(true);
  });

  it("keeps existing ids and replaces only the repeated one", () => {
    const first = paragraph();
    const copy = structuredClone(first);

    const [kept, replaced] = withBlockIds(doc(first, copy), newId).content;

    expect(kept?.attrs?.blockId).toBe(first.attrs?.blockId);
    expect(replaced?.attrs?.blockId).not.toBe(first.attrs?.blockId);
  });
});

describe("parseDocumentContent", () => {
  it("round-trips a document with every v1 node and mark", () => {
    const sample = sampleDocumentContent();
    const nodes = collect(sample);

    expect([...new Set(nodes.map((node) => node.type))].toSorted()).toEqual(V1_NODES);
    expect(
      [...new Set(nodes.flatMap((node) => node.marks ?? []).map((mark) => mark.type))].toSorted(),
    ).toEqual(V1_MARKS);
    expect(parseDocumentContent(sample)).toEqual({ ok: true, value: sample });
  });

  it("accepts a new empty document", () => {
    expect(parseDocumentContent(emptyDocumentContent(newId)).ok).toBe(true);
  });

  it("rejects a wikilink", () => {
    const link = { type: "wikilink", attrs: { docId: null, label: "Digiuno" } };

    expect(issuesOf(doc(paragraph(link)))).toContain("Nodo sconosciuto: wikilink.");
  });

  it("rejects blocks without a valid, unique blockId", () => {
    const repeated = paragraph();

    expect(issuesOf(doc({ type: "paragraph" }))).toContain("blockId");
    expect(
      issuesOf(
        doc({ type: "paragraph", attrs: { blockId: "7f0c3a52-5d1e-4c39-9f6a-0d2f6f1f7a11" } }),
      ),
    ).toContain("blockId");
    expect(issuesOf(doc(repeated, structuredClone(repeated)))).toContain("blockId ripetuto.");
  });

  it("rejects bytes, external URLs and unknown widths in an image", () => {
    const image = (attrs: Record<string, unknown>): DocumentNodeJson => ({
      type: "image",
      attrs: { blockId: newId(), attachmentId: newId(), ...attrs },
    });

    expect(parseDocumentContent(doc(image({ width: "small" }))).ok).toBe(true);
    expect(issuesOf(doc(image({ src: "data:image/png;base64,AAAA" })))).toContain("src");
    expect(issuesOf(doc(image({ attachmentId: null })))).toContain("attachmentId");
    expect(issuesOf(doc(image({ width: 400 })))).toContain("width");
  });

  it("rejects links that are not http, https, mailto, tel or relative", () => {
    const linked = (href: string): DocumentContent =>
      doc(paragraph({ type: "text", text: "qui", marks: [{ type: "link", attrs: { href } }] }));

    expect(parseDocumentContent(linked("https://example.com")).ok).toBe(true);
    expect(issuesOf(linked("javascript:alert(1)"))).toContain("Link non ammesso.");
    for (const href of ["java\nscript:alert(1)", " data:text/html,x", "ftp://example.com", ""]) {
      expect(isAllowedLink(href), href).toBe(false);
    }
    for (const href of ["mailto:a@example.com", "tel:+39000", "/tasks", "example.com"]) {
      expect(isAllowedLink(href), href).toBe(true);
    }
  });

  it("rejects a structure that ProseMirror does not allow", () => {
    expect(parseDocumentContent(doc()).ok).toBe(false);
    expect(parseDocumentContent(paragraph()).ok).toBe(false);
    expect(parseDocumentContent(doc({ type: "text", text: "sciolto" })).ok).toBe(false);
    expect(parseDocumentContent(doc(paragraph({ type: "text", text: "a\0b" }))).ok).toBe(false);
    expect(parseDocumentContent(null).ok).toBe(false);
  });
});

describe("readDocumentContent", () => {
  it("returns a known document untouched and unmarked", () => {
    const sample = sampleDocumentContent();

    expect(readDocumentContent(sample, newId)).toEqual({ content: sample, dropped: [] });
  });

  it("drops what it does not know, says so and keeps the rest", () => {
    const kept = paragraph({ type: "text", text: "Vedi " });
    const stored = doc(
      {
        ...kept,
        attrs: { ...kept.attrs, color: "red" },
        content: [
          { type: "text", text: "Vedi ", marks: [{ type: "highlight" }] },
          { type: "wikilink", attrs: { docId: null, label: "Digiuno" } },
        ],
      },
      { type: "video", attrs: { blockId: newId() } },
    );

    const read = readDocumentContent(stored, newId);

    expect(read.content).toEqual(doc(kept));
    expect(read.dropped.toSorted()).toEqual([
      "mark:highlight",
      "paragraph.color",
      "video",
      "wikilink",
    ]);
  });

  it("stays valid when a container loses all its blocks", () => {
    const stored = doc({
      type: "callout",
      attrs: { blockId: newId() },
      content: [{ type: "video" }],
    });

    const read = readDocumentContent(stored, newId);

    expect(read.dropped).toEqual(["video"]);
    expect(read.content.content[0]?.type).toBe("callout");
    expect(parseDocumentContent(read.content).ok).toBe(true);
  });

  it("falls back to an empty marked document when the root is unreadable", () => {
    const read = readDocumentContent({ foo: 1 }, newId);

    expect(read.dropped).toContain("doc");
    expect(parseDocumentContent(read.content).ok).toBe(true);
  });
});
