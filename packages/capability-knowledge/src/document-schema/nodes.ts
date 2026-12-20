import { Extension, mergeAttributes, Node } from "@tiptap/core";

import { BLOCK_NODE_TYPES, isAttachmentId, isImageWidth } from "./attributes";

// Nodi propri di Nando. Qui c'è solo lo schema: le node view, i comandi e le
// scorciatoie li aggiunge l'editor di `apps/web` con `.extend()`.

/** `blockId` su ogni blocco. Non si eredita quando un blocco si divide. */
export const BlockId = Extension.create({
  name: "blockId",

  addGlobalAttributes() {
    return [
      {
        types: BLOCK_NODE_TYPES,
        attributes: {
          blockId: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => element.getAttribute("data-block-id"),
            renderHTML: ({ blockId }) => (blockId ? { "data-block-id": blockId } : {}),
          },
        },
      },
    ];
  },
});

/**
 * Immagine: solo `attachmentId`, `alt` e `width`, mai byte né URL (ADR-0016).
 * Un `<img>` senza un `attachmentId` valido non diventa un nodo.
 */
export const ImageAttachment = Node.create({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      attachmentId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-attachment-id"),
        renderHTML: ({ attachmentId }) => ({ "data-attachment-id": attachmentId }),
      },
      alt: { default: null, parseHTML: (element) => element.getAttribute("alt") },
      width: {
        default: "full",
        parseHTML: (element) => {
          const width = element.getAttribute("data-width");
          return isImageWidth(width) ? width : "full";
        },
        renderHTML: ({ width }) => ({ "data-width": width }),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "img[data-attachment-id]",
        getAttrs: (element) =>
          isAttachmentId(element.getAttribute("data-attachment-id")) ? null : false,
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["img", HTMLAttributes];
  },
});

/** Riquadro in evidenza con blocchi dentro. */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  parseHTML() {
    return [{ tag: "div[data-callout]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-callout": "" }, HTMLAttributes), 0];
  },
});

/**
 * Blocco richiudibile. Il titolo è un attributo; aperto o chiuso è stato della
 * vista e non entra nel documento.
 */
export const Toggle = Node.create({
  name: "toggle",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      summary: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-summary") ?? "",
        renderHTML: ({ summary }) => ({ "data-summary": summary }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "details[data-toggle]", contentElement: "div" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "details",
      mergeAttributes({ "data-toggle": "" }, HTMLAttributes),
      ["summary", {}, String(node.attrs.summary)],
      ["div", {}, 0],
    ];
  },
});
