// ============================================================
// MarkOra — tiny XML utilities
// Used by the PPTX extractor to read slide XML.
// Avoids DOMParser when not available (it is in extensions,
// but we still wrap defensively) and provides namespace-agnostic
// helpers.
// ============================================================

/**
 * Parse an XML string into a Document. Throws on parse errors.
 * @param {string} xml
 * @returns {Document}
 */
export function parseXml(xml) {
  if (typeof DOMParser === 'undefined') {
    throw new Error('DOMParser is not available in this environment');
  }
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) {
    throw new Error('XML parse error: ' + (err.textContent || '').slice(0, 200));
  }
  return doc;
}

/**
 * Get all descendants with the given local name (ignoring XML namespace prefix).
 * This is essential for OOXML where tag names are prefixed (a:, p:, r:, etc.).
 * @param {Element|Document} root
 * @param {string} localName
 * @returns {Element[]}
 */
export function getElementsByLocalName(root, localName) {
  if (!root) return [];
  // Use getElementsByTagName('*') and filter — works with namespaces.
  const all = root.getElementsByTagName('*');
  const out = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName || all[i].nodeName.split(':').pop() === localName) {
      out.push(all[i]);
    }
  }
  return out;
}

/**
 * Get the first descendant with the given local name.
 */
export function firstByLocalName(root, localName) {
  const all = getElementsByLocalName(root, localName);
  return all.length ? all[0] : null;
}

/**
 * Concatenate all text content of an element's a:t children,
 * preserving run order. Returns '' if the element has none.
 *
 * In PPTX, <a:r><a:t>actual text</a:t></a:r> wraps each run.
 */
export function collectText(element) {
  if (!element) return '';
  const runs = getElementsByLocalName(element, 't');
  let out = '';
  for (const r of runs) out += r.textContent || '';
  return out;
}

/**
 * Read a <a:br/> as a newline marker inside a paragraph.
 * Returns the number of <a:br/> elements found.
 */
export function countBreaks(element) {
  if (!element) return 0;
  return getElementsByLocalName(element, 'br').length;
}
