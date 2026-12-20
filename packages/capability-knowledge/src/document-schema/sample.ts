import type { DocumentContent, DocumentNodeJson } from "./content";
import { withBlockIds } from "./content";

export const SAMPLE_ATTACHMENT_ID = "0199a4c2-7a10-7000-8000-000000000701";

const text = (value: string, ...marks: string[]): DocumentNodeJson => ({
  type: "text",
  ...(marks.length > 0 ? { marks: marks.map((type) => ({ type })) } : {}),
  text: value,
});

const paragraph = (...content: DocumentNodeJson[]): DocumentNodeJson => ({
  type: "paragraph",
  content,
});

/**
 * Documento con tutti i nodi e i mark v1 e `blockId` deterministici: esempio
 * della documentazione e fixture dei test di api e web.
 */
export function sampleDocumentContent(): DocumentContent {
  let next = 0x800;

  return withBlockIds(
    {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [text("Protocollo digiuno")] },
        paragraph(
          text("Leggere "),
          text("prima", "bold"),
          text(", "),
          text("con calma", "italic"),
          text(", "),
          text("tutto", "underline"),
          text(" "),
          text("subito", "strike"),
          text(" "),
          text("orari.md", "code"),
          { type: "hardBreak" },
          {
            type: "text",
            marks: [{ type: "link", attrs: { href: "https://example.com/digiuno" } }],
            text: "Fonte",
          },
        ),
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                paragraph(text("Acqua")),
                {
                  type: "orderedList",
                  content: [{ type: "listItem", content: [paragraph(text("Due litri"))] }],
                },
              ],
            },
          ],
        },
        { type: "blockquote", content: [paragraph(text("Meglio poco e spesso."))] },
        { type: "codeBlock", attrs: { language: "ts" }, content: [text("const ore = 16;")] },
        { type: "horizontalRule" },
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", content: [paragraph(text("Giorno"))] },
                { type: "tableHeader", content: [paragraph(text("Ore"))] },
              ],
            },
            {
              type: "tableRow",
              content: [
                { type: "tableCell", content: [paragraph(text("Lunedì"))] },
                { type: "tableCell", content: [paragraph(text("16"))] },
              ],
            },
          ],
        },
        {
          type: "image",
          attrs: { attachmentId: SAMPLE_ATTACHMENT_ID, alt: "Diario", width: "medium" },
        },
        { type: "callout", content: [paragraph(text("Rileggere il diario della settimana."))] },
        {
          type: "toggle",
          attrs: { summary: "Domande da approfondire" },
          content: [paragraph(text("Quali osservazioni conservare?"))],
        },
      ],
    },
    () => `0199a4c2-7a10-7000-8000-${(next++).toString(16).padStart(12, "0")}`,
  );
}
