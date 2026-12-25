import { SaxesParser, type SaxesTagNS } from 'saxes';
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
  // Microsoft Office DrawingML / PresentationML extensions
  ['http://schemas.microsoft.com/office/drawing/2008/diagram', 'dsp'],
  ['http://schemas.microsoft.com/office/drawing/2010/main', 'a14'],
  ['http://schemas.microsoft.com/office/drawing/2010/chart', 'c14'],
  ['http://schemas.microsoft.com/office/drawing/2012/chart', 'c15'],
  ['http://schemas.microsoft.com/office/drawing/2014/main', 'a16'],
  ['http://schemas.microsoft.com/office/drawing/2014/chartex', 'cx'],
  ['http://schemas.microsoft.com/office/drawing/2016/SVG/main', 'asvg'],
  ['http://schemas.microsoft.com/office/powerpoint/2010/main', 'p14'],
  ['http://schemas.microsoft.com/office/powerpoint/2012/main', 'p15'],
  ['http://schemas.microsoft.com/office/powerpoint/2015/main', 'p159'],
  ['http://schemas.microsoft.com/office/powerpoint/2015/09/main', 'p159'],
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

interface ScopeFrame {
  readonly closeName: string;
  readonly origPrefixToUri: Map<string, string>;
  readonly outPrefixToUri: Map<string, string>;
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
  const usedUnknownPrefixes = new Set<string>();
  let nextUnknownIndex = 0;
  let sawRoot = false;
  let failure: PreviewRenderError | undefined;

  const fail = (cause?: unknown): void => {
    failure ??= new PreviewRenderError('preview_file_damaged', cause ? { cause } : undefined);
  };

  const resolveOutputPrefix = (uri: string, requireNonEmpty: boolean, origPrefix: string): string => {
    if (!uri) return '';
    if (uri === XML_NS) return 'xml';
    const canonical = CANONICAL_PREFIX_BY_URI.get(uri);
    if (canonical !== undefined && (canonical.length > 0 || !requireNonEmpty)) {
      return canonical;
    }
    const existing = unknownPrefixByUri.get(uri);
    if (existing !== undefined) return existing;

    let chosen: string;
    if (
      origPrefix.length > 0 &&
      !RESERVED_PREFIXES.has(origPrefix) &&
      !usedUnknownPrefixes.has(origPrefix) &&
      !/^u\d+$/u.test(origPrefix)
    ) {
      chosen = origPrefix;
    } else {
      do {
        chosen = `u${nextUnknownIndex++}`;
      } while (usedUnknownPrefixes.has(chosen));
    }
    unknownPrefixByUri.set(uri, chosen);
    usedUnknownPrefixes.add(chosen);
    return chosen;
  };

  const remapMcAttributeValue = (
    value: string,
    origPrefixToUri: Map<string, string>,
    neededBindings: Map<string, string>,
    qNameList: boolean,
  ): string =>
    value.replace(/\S+/gu, (token) => {
      if (qNameList) {
        const colon = token.indexOf(':');
        if (colon <= 0) return token;
        const origPrefix = token.slice(0, colon);
        const local = token.slice(colon + 1);
        const uri = origPrefixToUri.get(origPrefix);
        if (!uri) return token;
        const outPrefix = resolveOutputPrefix(uri, true, origPrefix);
        if (uri !== XML_NS && !neededBindings.has(outPrefix)) {
          neededBindings.set(outPrefix, uri);
        }
        return `${outPrefix}:${local}`;
      }
      const uri = origPrefixToUri.get(token);
      if (!uri) return token;
      const outPrefix = resolveOutputPrefix(uri, true, token);
      if (uri !== XML_NS && !neededBindings.has(outPrefix)) {
        neededBindings.set(outPrefix, uri);
      }
      return outPrefix;
    });

  sax.on('error', (err) => fail(err));
  sax.on('doctype', () => fail());

  sax.on('opentag', (tag: SaxesTagNS) => {
    if (failure) return;
    sawRoot = true;

    const parent = stack[stack.length - 1];
    const origPrefixToUri = new Map<string, string>(parent?.origPrefixToUri);
    for (const [origPrefix, uri] of Object.entries(tag.ns)) {
      if (uri) origPrefixToUri.set(origPrefix, uri);
      else origPrefixToUri.delete(origPrefix);
    }

    const outPrefixToUri = new Map<string, string>(parent?.outPrefixToUri);
    const neededBindings = new Map<string, string>();
    const registerBinding = (outPrefix: string, uri: string, priority: boolean): void => {
      if (uri === XML_NS) return;
      if (outPrefix.length === 0) {
        if (priority || !neededBindings.has('')) neededBindings.set('', uri);
        return;
      }
      if (!uri) return;
      if (priority || !neededBindings.has(outPrefix)) {
        neededBindings.set(outPrefix, uri);
      }
    };

    const elemPrefix = resolveOutputPrefix(tag.uri, false, tag.prefix);
    const elemQName = elemPrefix ? `${elemPrefix}:${tag.local}` : tag.local;
    registerBinding(elemPrefix, tag.uri, true);

    const seenAttrNames = new Set<string>();
    const serializedAttrs: string[] = [];
    for (const attr of Object.values(tag.attributes)) {
      if (attr.uri === XMLNS_NS) continue;
      const attrPrefix = resolveOutputPrefix(attr.uri, true, attr.prefix);
      const attrQName = attrPrefix ? `${attrPrefix}:${attr.local}` : attr.local;
      if (seenAttrNames.has(attrQName)) {
        fail();
        return;
      }
      seenAttrNames.add(attrQName);
      if (attrPrefix) registerBinding(attrPrefix, attr.uri, true);

      let attrValue = attr.value;
      if (
        (attr.uri === MC_NS && (attr.local === 'Ignorable' || attr.local === 'MustUnderstand')) ||
        (tag.uri === MC_NS && tag.local === 'Choice' && attr.uri === '' && attr.local === 'Requires')
      ) {
        attrValue = remapMcAttributeValue(attrValue, origPrefixToUri, neededBindings, false);
      } else if (attr.uri === MC_NS && attr.local === 'ProcessContent') {
        attrValue = remapMcAttributeValue(attrValue, origPrefixToUri, neededBindings, true);
      }

      serializedAttrs.push(` ${attrQName}="${escapeAttr(attrValue)}"`);
    }

    // Preserve lexical scope hoisting for declared namespaces not directly used
    // on this element (e.g. root-level xmlns declarations for child elements).
    for (const [origPrefix, uri] of Object.entries(tag.ns)) {
      if (!uri) continue;
      const outPrefix = resolveOutputPrefix(uri, false, origPrefix);
      registerBinding(outPrefix, uri, false);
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

    parts.push(`<${elemQName}${xmlnsAttrs}${serializedAttrs.join('')}>`);
    stack.push({ closeName: elemQName, origPrefixToUri, outPrefixToUri });
  });

  const appendText = (text: string): void => {
    if (failure || stack.length === 0) return;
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
