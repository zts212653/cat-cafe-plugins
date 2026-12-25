import { SaxesParser, type SaxesAttributeNS, type SaxesTagNS } from 'saxes';
import { PreviewRenderError } from '../src/preview-errors';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const XML_CHUNK_LENGTH = 64 * 1024;

// Canonical prefixes expected by the frozen @genoffice/pptx-engine parser and
// byte-level slide/section/diagram scanners. Empty string denotes the default
// (unprefixed) namespace for OPC package parts.
const CANONICAL_PREFIX_BY_URI: ReadonlyMap<string, string> = new Map([
  // OPC package parts
  ['http://schemas.openxmlformats.org/package/2006/relationships', ''],
  ['http://schemas.openxmlformats.org/package/2006/content-types', ''],
  // OOXML Transitional (ECMA-376 / ISO 29500 Transitional)
  ['http://schemas.openxmlformats.org/presentationml/2006/main', 'p'],
  ['http://schemas.openxmlformats.org/drawingml/2006/main', 'a'],
  ['http://schemas.openxmlformats.org/drawingml/2006/chart', 'c'],
  ['http://schemas.openxmlformats.org/drawingml/2006/chartDrawing', 'cdr'],
  ['http://schemas.openxmlformats.org/drawingml/2006/diagram', 'dgm'],
  ['http://schemas.openxmlformats.org/drawingml/2006/picture', 'pic'],
  ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'r'],
  [MC_NS, 'mc'],
  // OOXML Strict (ISO/IEC 29500 Strict)
  ['http://purl.oclc.org/ooxml/presentationml/main', 'p'],
  ['http://purl.oclc.org/ooxml/drawingml/main', 'a'],
  ['http://purl.oclc.org/ooxml/drawingml/chart', 'c'],
  ['http://purl.oclc.org/ooxml/drawingml/chartDrawing', 'cdr'],
  ['http://purl.oclc.org/ooxml/drawingml/diagram', 'dgm'],
  ['http://purl.oclc.org/ooxml/drawingml/picture', 'pic'],
  ['http://purl.oclc.org/ooxml/officeDocument/relationships', 'r'],
  // Microsoft Office DrawingML / PresentationML extensions (MS-PPTX / MS-ODRAWXML)
  ['http://schemas.microsoft.com/office/drawing/2008/diagram', 'dsp'],
  ['http://schemas.microsoft.com/office/drawing/2010/main', 'a14'],
  ['http://schemas.microsoft.com/office/drawing/2010/chart', 'c14'],
  ['http://schemas.microsoft.com/office/drawing/2012/chart', 'c15'],
  ['http://schemas.microsoft.com/office/drawing/2014/main', 'a16'],
  ['http://schemas.microsoft.com/office/drawing/2014/chartex', 'cx'],
  ['http://schemas.microsoft.com/office/drawing/2016/SVG/main', 'asvg'],
  ['http://schemas.microsoft.com/office/powerpoint/2010/main', 'p14'],
  ['http://schemas.microsoft.com/office/powerpoint/2012/main', 'p15'],
  ['http://schemas.microsoft.com/office/powerpoint/2015/09/main', 'p159'],
  ['http://schemas.microsoft.com/office/powerpoint/2015/main', 'p16'],
  // Legacy VML / Office drawing namespaces
  ['urn:schemas-microsoft-com:vml', 'v'],
  ['urn:schemas-microsoft-com:office:office', 'o'],
  // Standard XML / Schema namespaces
  [XML_NS, 'xml'],
  ['http://www.w3.org/2001/XMLSchema-instance', 'xsi'],
]);

const RESERVED_PREFIXES: ReadonlySet<string> = new Set([
  'xmlns',
  ...[...CANONICAL_PREFIX_BY_URI.values()].filter((prefix) => prefix.length > 0),
]);

// `pptx-engine/src/scan.ts` matches `<p:spTree ...>` and requires a matching
// `</p:spTree>` closing tag even for empty slides, while regexes in `parse.ts`,
// `comments.ts`, and `sections.ts` require self-closing `/>` for empty elements
// such as `<a:schemeClr val="..."/>`, `<a:srgbClr val="..."/>`, `<p:sldId/>`.
const EXPLICIT_CLOSE_ELEMENTS: ReadonlySet<string> = new Set(['p:spTree']);

interface ScopeFrame {
  readonly closeName: string;
  readonly origPrefixToUri: Map<string, string>;
  readonly outPrefixToUri: Map<string, string>;
  hasContent: boolean;
}

const textCacheByArchive = new WeakMap<Map<string, Uint8Array>, Map<string, string>>();

function escapeText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\r', '&#xD;');
}

function escapeAttr(value: string): string {
  return escapeText(value)
    .replaceAll('"', '&quot;')
    .replaceAll('\n', '&#xA;')
    .replaceAll('\t', '&#x9;');
}

function decodeXmlBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes);
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes);
    }
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Canonicalize XML namespace prefixes in a PPTX/OPC XML part using a strict
 * XML-Namespaces parser while keeping expanded (namespaceURI, localName) trees,
 * text content, and attributes semantically identical.
 *
 * Fails closed with `preview_file_damaged` on malformed XML, DOCTYPE/entity
 * declarations, unbound prefixes, missing roots, or duplicate canonical attributes.
 */
export function canonicalizePptxXml(xml: string): string {
  const input = xml.startsWith('\uFEFF') ? xml.slice(1) : xml;
  const sax = new SaxesParser({ xmlns: true });
  const parts: string[] = [];
  const stack: ScopeFrame[] = [];
  const unknownPrefixByUri = new Map<string, string>();
  const fallbackPrefixByUri = new Map<string, string>();
  const usedSyntheticPrefixes = new Set<string>();
  let nextSyntheticIndex = 0;
  let sawRoot = false;
  let failure: PreviewRenderError | undefined;

  const fail = (cause?: unknown): void => {
    failure ??= new PreviewRenderError('preview_file_damaged', cause ? { cause } : undefined);
  };

  const allocateSyntheticPrefix = (
    preferredOriginal: string,
    forbidden: ReadonlyMap<string, string>,
  ): string => {
    if (
      preferredOriginal.length > 0 &&
      !RESERVED_PREFIXES.has(preferredOriginal) &&
      !usedSyntheticPrefixes.has(preferredOriginal) &&
      !forbidden.has(preferredOriginal) &&
      !/^u\d+$/u.test(preferredOriginal)
    ) {
      usedSyntheticPrefixes.add(preferredOriginal);
      return preferredOriginal;
    }
    let chosen: string;
    do {
      chosen = `u${nextSyntheticIndex++}`;
    } while (usedSyntheticPrefixes.has(chosen) || forbidden.has(chosen));
    usedSyntheticPrefixes.add(chosen);
    return chosen;
  };

  const resolvePreferredPrefix = (
    uri: string,
    requireNonEmpty: boolean,
    origPrefix: string,
  ): string => {
    if (!uri) return '';
    if (uri === XML_NS) return 'xml';
    const canonical = CANONICAL_PREFIX_BY_URI.get(uri);
    if (canonical !== undefined && (canonical.length > 0 || !requireNonEmpty)) {
      return canonical;
    }
    const existing = unknownPrefixByUri.get(uri);
    if (existing !== undefined) return existing;

    const chosen = allocateSyntheticPrefix(origPrefix, new Map());
    unknownPrefixByUri.set(uri, chosen);
    return chosen;
  };

  sax.on('error', (err) => fail(err));
  sax.on('doctype', () => fail());

  sax.on('opentag', (tag: SaxesTagNS) => {
    if (failure) return;
    sawRoot = true;

    const parent = stack[stack.length - 1];
    if (parent && !parent.hasContent) {
      parts.push('>');
      parent.hasContent = true;
    }

    const origPrefixToUri = new Map<string, string>(parent?.origPrefixToUri);
    for (const [origPrefix, uri] of Object.entries(tag.ns)) {
      if (uri) origPrefixToUri.set(origPrefix, uri);
      else origPrefixToUri.delete(origPrefix);
    }

    const outPrefixToUri = new Map<string, string>(parent?.outPrefixToUri);
    const neededBindings = new Map<string, string>();
    // Track per-tag URI -> bound prefix so multiple uses of the same conflicting
    // URI on one start tag share one collision-free fallback prefix.
    const tagPrefixByUri = new Map<string, string>();

    const bindUriForTag = (
      uri: string,
      requireNonEmpty: boolean,
      origPrefix: string,
    ): string => {
      if (!uri) {
        if (!requireNonEmpty && !neededBindings.has('')) {
          neededBindings.set('', '');
        }
        return '';
      }
      if (uri === XML_NS) return 'xml';

      const alreadyBound = tagPrefixByUri.get(uri);
      if (alreadyBound !== undefined && (alreadyBound.length > 0 || !requireNonEmpty)) {
        return alreadyBound;
      }

      const preferred = resolvePreferredPrefix(uri, requireNonEmpty, origPrefix);
      const existingOnTag = neededBindings.get(preferred);
      if (existingOnTag === undefined || existingOnTag === uri) {
        neededBindings.set(preferred, uri);
        if (preferred.length > 0 || !tagPrefixByUri.has(uri)) {
          tagPrefixByUri.set(uri, preferred);
        }
        return preferred;
      }

      // Another URI already claimed `preferred` on this start tag (e.g.
      // Transitional and Strict OOXML coexisting on one element). Allocate a
      // non-colliding fallback prefix so expanded (uri, localName) stays exact.
      const savedFallback = fallbackPrefixByUri.get(uri);
      let fallback: string;
      if (
        savedFallback !== undefined &&
        (neededBindings.get(savedFallback) === undefined || neededBindings.get(savedFallback) === uri)
      ) {
        fallback = savedFallback;
      } else {
        fallback = allocateSyntheticPrefix(origPrefix, neededBindings);
        fallbackPrefixByUri.set(uri, fallback);
      }
      neededBindings.set(fallback, uri);
      tagPrefixByUri.set(uri, fallback);
      return fallback;
    };

    const remapMcAttributeValue = (value: string, qNameList: boolean): string =>
      value.replace(/\S+/gu, (token) => {
        if (qNameList) {
          const colon = token.indexOf(':');
          if (colon <= 0) return token;
          const origPrefix = token.slice(0, colon);
          const local = token.slice(colon + 1);
          const uri = origPrefixToUri.get(origPrefix);
          if (!uri) return token;
          const outPrefix = bindUriForTag(uri, true, origPrefix);
          return `${outPrefix}:${local}`;
        }
        const uri = origPrefixToUri.get(token);
        if (!uri) return token;
        return bindUriForTag(uri, true, token);
      });

    // 1. Element namespace gets first priority on this start tag.
    const elemPrefix = bindUriForTag(tag.uri, false, tag.prefix);
    const elemQName = elemPrefix ? `${elemPrefix}:${tag.local}` : tag.local;

    // 2. Bind real attributes next, enforcing fail-closed rejection when two
    //    attributes collapse onto the same canonical QName (e.g. Transitional +
    //    Strict `r:id` on the same element).
    const seenCanonicalAttrs = new Set<string>();
    const seenEmittedAttrs = new Set<string>();
    const resolvedAttrs: { attr: SaxesAttributeNS; qName: string }[] = [];
    for (const attr of Object.values(tag.attributes)) {
      if (attr.uri === XMLNS_NS) continue;
      const preferredAttrPrefix = resolvePreferredPrefix(attr.uri, true, attr.prefix);
      const canonicalAttrKey = preferredAttrPrefix
        ? `${preferredAttrPrefix}:${attr.local}`
        : attr.local;
      if (seenCanonicalAttrs.has(canonicalAttrKey)) {
        fail();
        return;
      }
      seenCanonicalAttrs.add(canonicalAttrKey);

      const boundAttrPrefix = bindUriForTag(attr.uri, true, attr.prefix);
      const emittedAttrQName = boundAttrPrefix ? `${boundAttrPrefix}:${attr.local}` : attr.local;
      if (seenEmittedAttrs.has(emittedAttrQName)) {
        fail();
        return;
      }
      seenEmittedAttrs.add(emittedAttrQName);
      resolvedAttrs.push({ attr, qName: emittedAttrQName });
    }

    // 3. Serialize attribute values, remapping Markup Compatibility prefix lists
    //    after real attributes have claimed their canonical prefixes.
    const serializedAttrs: string[] = [];
    for (const { attr, qName } of resolvedAttrs) {
      let attrValue = attr.value;
      if (
        (attr.uri === MC_NS && (attr.local === 'Ignorable' || attr.local === 'MustUnderstand')) ||
        (tag.uri === MC_NS && tag.local === 'Choice' && attr.uri === '' && attr.local === 'Requires')
      ) {
        attrValue = remapMcAttributeValue(attrValue, false);
      } else if (attr.uri === MC_NS && attr.local === 'ProcessContent') {
        attrValue = remapMcAttributeValue(attrValue, true);
      }
      serializedAttrs.push(` ${qName}="${escapeAttr(attrValue)}"`);
    }

    // 4. Preserve lexical scope hoisting for declared namespaces not directly
    //    used on this element, without overwriting higher-priority bindings.
    for (const [origPrefix, uri] of Object.entries(tag.ns)) {
      if (!uri || uri === XML_NS) continue;
      const outPrefix = resolvePreferredPrefix(uri, false, origPrefix);
      if (!neededBindings.has(outPrefix)) {
        neededBindings.set(outPrefix, uri);
      }
    }

    let xmlnsAttrs = '';
    for (const [outPrefix, uri] of neededBindings) {
      const inherited = outPrefixToUri.get(outPrefix) ?? '';
      if (inherited === uri) continue;
      if (outPrefix.length === 0) {
        xmlnsAttrs += ` xmlns="${escapeAttr(uri)}"`;
        if (uri) outPrefixToUri.set('', uri);
        else outPrefixToUri.delete('');
      } else {
        xmlnsAttrs += ` xmlns:${outPrefix}="${escapeAttr(uri)}"`;
        outPrefixToUri.set(outPrefix, uri);
      }
    }

    // Emit original attributes before any local xmlns declarations so downstream
    // regexes that anchor on the first attribute (e.g. `<dgm:styleLbl name="…">`,
    // `<dgm:constr type="…">`) continue to match.
    parts.push(`<${elemQName}${serializedAttrs.join('')}${xmlnsAttrs}`);
    stack.push({ closeName: elemQName, origPrefixToUri, outPrefixToUri, hasContent: false });
  });

  const appendText = (text: string): void => {
    if (failure || stack.length === 0 || text.length === 0) return;
    const top = stack[stack.length - 1]!;
    if (!top.hasContent) {
      parts.push('>');
      top.hasContent = true;
    }
    parts.push(escapeText(text));
  };
  sax.on('text', appendText);
  sax.on('cdata', appendText);

  sax.on('closetag', () => {
    if (failure) return;
    const frame = stack.pop();
    if (!frame) {
      fail();
      return;
    }
    if (!frame.hasContent) {
      if (EXPLICIT_CLOSE_ELEMENTS.has(frame.closeName)) {
        parts.push(`></${frame.closeName}>`);
      } else {
        parts.push('/>');
      }
      return;
    }
    parts.push(`</${frame.closeName}>`);
  });

  try {
    for (let start = 0; start < input.length && !failure; start += XML_CHUNK_LENGTH) {
      sax.write(input.slice(start, start + XML_CHUNK_LENGTH));
    }
    if (!failure) sax.close();
  } catch (err) {
    fail(err);
  }

  if (failure || !sawRoot || stack.length !== 0) {
    throw failure ?? new PreviewRenderError('preview_file_damaged');
  }
  return parts.join('');
}

/**
 * Read a PPTX archive text part without mutating the original archive bytes.
 * XML and `.rels` parts are namespace-canonicalized once per archive instance;
 * legacy `.vml` parts attempt canonicalization (still rejecting DOCTYPE);
 * non-XML text parts are returned verbatim.
 */
export function readCanonicalPptxText(entries: Map<string, Uint8Array>, path: string): string | null {
  let cache = textCacheByArchive.get(entries);
  const cached = cache?.get(path);
  if (cached !== undefined) return cached;

  const bytes = entries.get(path);
  if (!bytes) return null;

  const raw = decodeXmlBytes(bytes);
  const lower = path.toLowerCase();
  let result: string;
  if (lower.endsWith('.xml') || lower.endsWith('.rels')) {
    result = canonicalizePptxXml(raw);
  } else if (lower.endsWith('.vml')) {
    if (/<!doctype\b/iu.test(raw)) {
      throw new PreviewRenderError('preview_file_damaged');
    }
    try {
      result = canonicalizePptxXml(raw);
    } catch {
      result = raw;
    }
  } else {
    result = raw;
  }

  if (!cache) {
    cache = new Map();
    textCacheByArchive.set(entries, cache);
  }
  cache.set(path, result);
  return result;
}
