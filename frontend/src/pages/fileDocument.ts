import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships'
const part = 'word/document.xml'
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
function paragraphs(doc: XMLDocument) {
  return Array.from(doc.getElementsByTagNameNS(word, 'p'))
}
export function readDocx(bytes: ArrayBuffer) {
  let total = 0
  const archive = unzipSync(new Uint8Array(bytes), {
    filter(entry) {
      total += entry.originalSize
      if (total > 40 * 1024 * 1024) throw new Error('Document is too large to expand.')
      return true
    },
  })
  if (!archive[part]) throw new Error('Unable to read this Word document.')
  const doc = new DOMParser().parseFromString(strFromU8(archive[part]), 'application/xml')
  const lines = paragraphs(doc)
  if (!lines.length) throw new Error('No readable paragraphs.')
  const text = lines
    .map((p) =>
      Array.from(p.getElementsByTagNameNS(word, 't'))
        .map((t) => t.textContent)
        .join(''),
    )
    .join('\n')
  // Only overwrite simple text documents. Keep rich originals available for download.
  const plain = Array.from(doc.getElementsByTagNameNS(word, '*')).every((node) =>
    ['document', 'body', 'p', 'r', 't', 'sectPr', 'pgSz', 'pgMar'].includes(node.localName),
  )
  return { text, plain }
}
export function makeDocx(text: string) {
  const doc = document.implementation.createDocument(word, 'w:document')
  const body = doc.documentElement.appendChild(doc.createElementNS(word, 'w:body'))
  for (const line of text.split(/\r?\n/)) {
    const paragraph = body.appendChild(doc.createElementNS(word, 'w:p'))
    const run = paragraph.appendChild(doc.createElementNS(word, 'w:r'))
    const node = run.appendChild(doc.createElementNS(word, 'w:t'))
    node.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
    node.textContent = line
  }
  const data = zipSync({
    '[Content_Types].xml': strToU8(
      xml +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      xml +
        `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    [part]: strToU8(xml + new XMLSerializer().serializeToString(doc)),
  })
  return new Blob([new Uint8Array(data)], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
}
