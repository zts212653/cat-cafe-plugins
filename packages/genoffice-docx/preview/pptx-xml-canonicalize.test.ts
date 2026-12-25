import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { XMLParser } from 'fast-xml-parser';
import { SaxesParser, type SaxesTagNS } from 'saxes';

import { canonicalizePptxXml, readCanonicalPptxText } from './pptx-xml-canonicalize';

const NS_CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const NS_OPC_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const NS_DGM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const NS_CX = 'http://schemas.microsoft.com/office/drawing/2014/chartex';
const NS_P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
const NS_P159 = 'http://schemas.microsoft.com/office/powerpoint/2015/09/main';
const NS_P16 = 'http://schemas.microsoft.com/office/powerpoint/2015/main';
const NS_C15 = 'http://schemas.microsoft.com/office/drawing/2012/chart';
const NS_A16 = 'http://schemas.microsoft.com/office/drawing/2014/main';
const NS_ASVG = 'http://schemas.microsoft.com/office/drawing/2016/SVG/main';
const NS_STRICT_P = 'http://purl.oclc.org/ooxml/presentationml/main';
const NS_STRICT_A = 'http://purl.oclc.org/ooxml/drawingml/main';
const NS_STRICT_R = 'http://purl.oclc.org/ooxml/officeDocument/relationships';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
});

interface ExpandedNode {
  uri: string;
  local: string;
  attrs: Record<string, string>;
  children: (ExpandedNode | string)[];
}

// Parse XML into its W3C Namespaces expanded (namespaceURI, localName) tree —
// including resolving Markup Compatibility prefix tokens to their bound URIs —
// so tests prove 100% namespace-semantic identity across canonicalization.
function parseExpandedTree(xml: string): ExpandedNode {
  const sax = new SaxesParser({ xmlns: true });
  const stack: { node: ExpandedNode; ns: Map<string, string> }[] = [];
  let root: ExpandedNode | undefined;
  sax.on('error', (err) => {
    throw err;
  });
  sax.on('opentag', (tag: SaxesTagNS) => {
    const parent = stack[stack.length - 1];
    const ns = new Map<string, string>(parent?.ns);
    for (const [prefix, uri] of Object.entries(tag.ns)) {
      if (uri) ns.set(prefix, uri);
      else ns.delete(prefix);
    }
    const attrs: Record<string, string> = {};
    for (const attr of Object.values(tag.attributes)) {
      if (attr.uri === 'http://www.w3.org/2000/xmlns/') continue;
      let val = attr.value;
      if (
        (attr.uri === NS_MC && (attr.local === 'Ignorable' || attr.local === 'MustUnderstand')) ||
        (tag.uri === NS_MC && tag.local === 'Choice' && attr.uri === '' && attr.local === 'Requires')
      ) {
        val = val.replace(/\S+/gu, (tok) => `{${ns.get(tok) ?? tok}}`);
      } else if (attr.uri === NS_MC && attr.local === 'ProcessContent') {
        val = val.replace(/\S+/gu, (tok) => {
          const i = tok.indexOf(':');
          if (i <= 0) return tok;
          const p = tok.slice(0, i);
          return `{${ns.get(p) ?? p}}${tok.slice(i + 1)}`;
        });
      }
      attrs[`{${attr.uri}}${attr.local}`] = val;
    }
    const node: ExpandedNode = { uri: tag.uri, local: tag.local, attrs, children: [] };
    if (parent) parent.node.children.push(node);
    else root = node;
    stack.push({ node, ns });
  });
  const pushText = (text: string) => {
    if (stack.length === 0 || text.length === 0) return;
    const kids = stack[stack.length - 1]!.node.children;
    if (typeof kids[kids.length - 1] === 'string') {
      kids[kids.length - 1] = `${kids[kids.length - 1] as string}${text}`;
    } else {
      kids.push(text);
    }
  };
  sax.on('text', pushText);
  sax.on('cdata', pushText);
  sax.on('closetag', () => {
    stack.pop();
  });
  sax.write(xml.startsWith('\uFEFF') ? xml.slice(1) : xml).close();
  assert.ok(root, 'expected root element');
  return root;
}

test('canonicalizes ElementTree-style ns0/ns1/ns2/ns3 prefixes across presentation, rels, content types, and slides', () => {
  const presXml =
    `<?xml version='1.0' encoding='utf-8'?>` +
    `<ns0:presentation xmlns:ns0="${NS_P}" xmlns:ns1="${NS_R}" xmlns:ns2="${NS_A}" saveSubsetFonts="1">` +
    `<ns0:sldIdLst><ns0:sldId id="256" ns1:id="rId2" /><ns0:sldId id="257" ns1:id="rId3" /></ns0:sldIdLst>` +
    `<ns0:sldSz cx="9144000" cy="6858000" />` +
    `</ns0:presentation>`;

  const canonPres = canonicalizePptxXml(presXml);
  assert.deepEqual(parseExpandedTree(canonPres), parseExpandedTree(presXml));
  assert.match(canonPres, /<p:sldId id="256" r:id="rId2"\/>/, 'empty sldId keeps self-closing syntax for sections scanner');
  const parsedPres = xmlParser.parse(canonPres) as Record<string, any>;
  assert.ok(parsedPres['p:presentation'], 'root must canonicalize to p:presentation');
  assert.equal(parsedPres['p:presentation']['p:sldSz']['@_cx'], '9144000');
  const sldIds = parsedPres['p:presentation']['p:sldIdLst']['p:sldId'];
  assert.equal(sldIds[0]['@_r:id'], 'rId2');
  assert.equal(sldIds[1]['@_r:id'], 'rId3');

  const relsXml =
    `<ns0:Relationships xmlns:ns0="${NS_OPC_REL}">` +
    `<ns0:Relationship Id="rId2" Type="${NS_R}/slide" Target="slides/slide1.xml" />` +
    `</ns0:Relationships>`;
  const canonRels = canonicalizePptxXml(relsXml);
  assert.deepEqual(parseExpandedTree(canonRels), parseExpandedTree(relsXml));
  const parsedRels = xmlParser.parse(canonRels) as Record<string, any>;
  assert.equal(parsedRels.Relationships.Relationship['@_Id'], 'rId2');
  assert.equal(parsedRels.Relationships.Relationship['@_Target'], 'slides/slide1.xml');

  const ctXml =
    `<ns0:Types xmlns:ns0="${NS_CT}">` +
    `<ns0:Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml" />` +
    `</ns0:Types>`;
  const canonCt = canonicalizePptxXml(ctXml);
  assert.deepEqual(parseExpandedTree(canonCt), parseExpandedTree(ctXml));
  const parsedCt = xmlParser.parse(canonCt) as Record<string, any>;
  assert.equal(parsedCt.Types.Override['@_PartName'], '/ppt/slides/slide1.xml');

  const slideXml =
    `<ns0:sld xmlns:ns0="${NS_P}" xmlns:ns1="${NS_A}" xmlns:ns2="${NS_C}" xmlns:ns3="${NS_R}">` +
    `<ns0:cSld><ns0:spTree>` +
    `<ns0:sp><ns0:txBody><ns1:p><ns1:r><ns1:t>  ns0:literal &lt;ns1:t&gt;  </ns1:t></ns1:r></ns1:p></ns0:txBody></ns0:sp>` +
    `<ns0:graphicFrame><ns1:graphic><ns1:graphicData uri="${NS_C}"><ns2:chart ns3:id="rId3"/></ns1:graphicData></ns1:graphic></ns0:graphicFrame>` +
    `</ns0:spTree></ns0:cSld></ns0:sld>`;
  const canonSlide = canonicalizePptxXml(slideXml);
  assert.deepEqual(parseExpandedTree(canonSlide), parseExpandedTree(slideXml));
  assert.match(canonSlide, /<p:spTree(?:\s|>)/, 'slide must expose canonical <p:spTree>');
  const parsedSlide = xmlParser.parse(canonSlide) as Record<string, any>;
  const spTree = parsedSlide['p:sld']['p:cSld']['p:spTree'];
  assert.equal(
    spTree['p:sp']['p:txBody']['a:p']['a:r']['a:t'],
    '  ns0:literal <ns1:t>  ',
    'literal text and leading/trailing spaces must never be altered by prefix replacement',
  );
  assert.equal(
    spTree['p:graphicFrame']['a:graphic']['a:graphicData']['c:chart']['@_r:id'],
    'rId3',
  );
});

test('canonicalizes default namespaces, nested namespace rebindings, and arbitrary custom prefixes', () => {
  const defaultNsSlide =
    `<sld xmlns="${NS_P}">` +
    `<cSld><spTree><sp><txBody>` +
    `<p xmlns="${NS_A}"><r><t>Nested default DrawingML</t></r></p>` +
    `</txBody></sp></spTree></cSld>` +
    `</sld>`;
  const canonDefault = canonicalizePptxXml(defaultNsSlide);
  assert.deepEqual(parseExpandedTree(canonDefault), parseExpandedTree(defaultNsSlide));
  const parsed = xmlParser.parse(canonDefault) as Record<string, any>;
  assert.equal(
    parsed['p:sld']['p:cSld']['p:spTree']['p:sp']['p:txBody']['a:p']['a:r']['a:t'],
    'Nested default DrawingML',
  );

  // Colliding custom prefix: author bound `p` to a custom URI and `myPres` to PresentationML.
  const colliding =
    `<myPres:sld xmlns:myPres="${NS_P}" xmlns:p="http://example.com/custom" p:tag="keep">` +
    `<p:note>custom</p:note><myPres:cSld><myPres:spTree/></myPres:cSld>` +
    `</myPres:sld>`;
  const out = canonicalizePptxXml(colliding);
  assert.deepEqual(parseExpandedTree(out), parseExpandedTree(colliding));
  assert.match(out, /<p:spTree><\/p:spTree>/, 'empty p:spTree must retain explicit closing tag for scanSlide');
  const reparsed = xmlParser.parse(out) as Record<string, any>;
  assert.ok(reparsed['p:sld']['p:cSld']['p:spTree'] !== undefined);
  assert.equal(reparsed['p:sld']['@_u0:tag'], 'keep');
  assert.equal(reparsed['p:sld']['u0:note'], 'custom');
});

test('preserves SmartArt self-closing color tags, first-attribute position, and empty p:spTree explicit close', () => {
  // Mirrors frozen pptx-engine parse.ts diagramCycleColors + diagramTextColors regexes
  const colorsXml =
    `<ns0:colorsDef xmlns:ns0="${NS_DGM}" xmlns:ns1="${NS_A}">` +
    `<ns0:styleLbl name="node1">` +
    `<ns0:fillClrLst><ns1:schemeClr val="accent2"/><ns1:srgbClr val="E63946"></ns1:srgbClr><ns1:srgbClr val="2A9D8F"/></ns0:fillClrLst>` +
    `<ns0:txFillClrLst><ns1:srgbClr val="FFFFFF"/></ns0:txFillClrLst>` +
    `</ns0:styleLbl>` +
    `</ns0:colorsDef>`;
  const canonColors = canonicalizePptxXml(colorsXml);
  assert.deepEqual(parseExpandedTree(canonColors), parseExpandedTree(colorsXml));

  const lbl = /<dgm:styleLbl name="node1">([\s\S]*?)<\/dgm:styleLbl>/.exec(canonColors)?.[1];
  assert.ok(lbl, 'dgm:styleLbl must keep name="node1" before any xmlns and keep explicit close');
  const fillLst = /<dgm:fillClrLst[^>]*>([\s\S]*?)<\/dgm:fillClrLst>/.exec(lbl)?.[1];
  assert.ok(fillLst);
  const matches = [...fillLst.matchAll(/<a:schemeClr val="([^"]+)"\s*\/>|<a:srgbClr val="([^"]+)"\s*\/>/g)].map(
    (m) => m[1] ?? m[2],
  );
  assert.deepEqual(matches, ['accent2', 'E63946', '2A9D8F']);

  // Local xmlns on an inner element must be placed AFTER original attributes
  const localNsStyleLbl =
    `<ns0:colorsDef xmlns:ns0="${NS_DGM}">` +
    `<ns0:styleLbl name="node0" xmlns:ns1="${NS_A}"><ns0:fillClrLst><ns1:srgbClr val="112233"/></ns0:fillClrLst></ns0:styleLbl>` +
    `</ns0:colorsDef>`;
  const canonLocal = canonicalizePptxXml(localNsStyleLbl);
  assert.deepEqual(parseExpandedTree(canonLocal), parseExpandedTree(localNsStyleLbl));
  assert.match(canonLocal, /<dgm:styleLbl name="node0" xmlns:a="/);
  assert.match(canonLocal, /<a:srgbClr val="112233"\/>/);

  // Empty p:spTree stays explicitly closed, while empty p:cmAuthor self-closes
  const emptySlide = `<ns0:sld xmlns:ns0="${NS_P}"><ns0:cSld><ns0:spTree/></ns0:cSld></ns0:sld>`;
  assert.match(canonicalizePptxXml(emptySlide), /<p:spTree><\/p:spTree>/);
  const cmAuthor = `<ns0:cmAuthorLst xmlns:ns0="${NS_P}"><ns0:cmAuthor id="0" name="A"></ns0:cmAuthor></ns0:cmAuthorLst>`;
  assert.match(canonicalizePptxXml(cmAuthor), /<p:cmAuthor id="0" name="A"\/>/);
});

test('canonicalizes Strict OOXML namespaces and Markup Compatibility Requires/Ignorable prefix lists', () => {
  const strictPres =
    `<x:presentation xmlns:x="${NS_STRICT_P}" xmlns:y="${NS_STRICT_R}" xmlns:z="${NS_STRICT_A}">` +
    `<x:sldIdLst><x:sldId id="256" y:id="rId1"/></x:sldIdLst>` +
    `</x:presentation>`;
  const canonStrict = canonicalizePptxXml(strictPres);
  assert.deepEqual(parseExpandedTree(canonStrict), parseExpandedTree(strictPres));
  const parsedStrict = xmlParser.parse(canonStrict) as Record<string, any>;
  assert.equal(parsedStrict['p:presentation']['p:sldIdLst']['p:sldId']['@_r:id'], 'rId1');

  const mcSlide =
    `<ns0:sld xmlns:ns0="${NS_P}" xmlns:ns1="${NS_MC}" xmlns:ns2="${NS_CX}" ns1:Ignorable="ns2">` +
    `<ns0:cSld><ns0:spTree>` +
    `<ns1:AlternateContent><ns1:Choice Requires="ns2"><ns2:chart/></ns1:Choice><ns1:Fallback/></ns1:AlternateContent>` +
    `</ns0:spTree></ns0:cSld></ns0:sld>`;
  const canonMc = canonicalizePptxXml(mcSlide);
  assert.deepEqual(parseExpandedTree(canonMc), parseExpandedTree(mcSlide));
  const parsedMc = xmlParser.parse(canonMc) as Record<string, any>;
  assert.equal(parsedMc['p:sld']['@_mc:Ignorable'], 'cx');
  const alt = parsedMc['p:sld']['p:cSld']['p:spTree']['mc:AlternateContent'];
  assert.equal(alt['mc:Choice']['@_Requires'], 'cx');
  assert.ok('cx:chart' in alt['mc:Choice']);
});

test('keeps p159 and p16 distinct and never clobbers xmlns URIs when Transitional and Strict coexist on one tag', () => {
  // Real PowerPoint 2016+/365 decks declare both p159 (2015/09/main) and p16 (2015/main) on p:sld.
  const p159AndP16 =
    `<x0:sld xmlns:x0="${NS_P}" xmlns:x1="${NS_A}" xmlns:x2="${NS_MC}" xmlns:x3="${NS_P14}" ` +
    `xmlns:x4="${NS_P159}" xmlns:x5="${NS_P16}" xmlns:x6="${NS_A16}" xmlns:x7="${NS_ASVG}" xmlns:x8="${NS_C15}" ` +
    `x2:Ignorable="x3 x4 x5" x2:ProcessContent="x5:ext" x5:creationId="1" x4:morphOpt="2">` +
    `<x0:cSld><x0:spTree><x0:sp><x0:txBody><x1:p><x1:r><x1:t xml:space="preserve">  keep  </x1:t></x1:r></x1:p></x0:txBody></x0:sp>` +
    `<x2:AlternateContent><x2:Choice Requires="x4"><x0:transition x3:dur="800"><x4:morph option="byObject"/></x0:transition></x2:Choice></x2:AlternateContent>` +
    `<x6:creationId id="{11111111-2222-3333-4444-555555555555}"/><x7:svgBlip/><x8:showDataLabelsRange val="1"/>` +
    `</x0:spTree></x0:cSld></x0:sld>`;
  const out = canonicalizePptxXml(p159AndP16);
  assert.doesNotMatch(out, /xmlns:xml=/, 'must never emit redundant xmlns:xml');
  assert.deepEqual(parseExpandedTree(out), parseExpandedTree(p159AndP16));
  const parsed = xmlParser.parse(out) as Record<string, any>;
  assert.equal(parsed['p:sld']['@_mc:Ignorable'], 'p14 p159 p16');
  assert.equal(parsed['p:sld']['@_mc:ProcessContent'], 'p16:ext');
  assert.equal(parsed['p:sld']['@_p16:creationId'], '1');
  assert.equal(parsed['p:sld']['@_p159:morphOpt'], '2');
  const spTree = parsed['p:sld']['p:cSld']['p:spTree'];
  assert.equal(spTree['p:sp']['p:txBody']['a:p']['a:r']['a:t']['#text'], '  keep  ');
  assert.equal(spTree['p:sp']['p:txBody']['a:p']['a:r']['a:t']['@_xml:space'], 'preserve');
  assert.equal(spTree['mc:AlternateContent']['mc:Choice']['@_Requires'], 'p159');
  assert.equal(spTree['mc:AlternateContent']['mc:Choice']['p:transition']['p159:morph']['@_option'], 'byObject');
  assert.ok('a16:creationId' in spTree);
  assert.ok('asvg:svgBlip' in spTree);
  assert.ok('c15:showDataLabelsRange' in spTree);

  // Transitional element + Strict attribute on the same start tag must keep BOTH URIs exact
  // whether the conflicting original prefix is non-reserved (`s`) or reserved (`p`).
  const mixedElementAttr = `<t:sld xmlns:t="${NS_P}" xmlns:s="${NS_STRICT_P}" xmlns:mc="${NS_MC}" s:extAttr="1" mc:Ignorable="s"/>`;
  const canonMixedElem = canonicalizePptxXml(mixedElementAttr);
  assert.deepEqual(parseExpandedTree(canonMixedElem), parseExpandedTree(mixedElementAttr));
  const mixedParsed = xmlParser.parse(canonMixedElem) as Record<string, any>;
  assert.equal(mixedParsed['p:sld']['@_mc:Ignorable'], 's');

  const mixedReservedAttr = `<t:sld xmlns:t="${NS_P}" xmlns:p="${NS_STRICT_P}" xmlns:mc="${NS_MC}" p:extAttr="1" mc:Ignorable="p"/>`;
  const canonMixedReserved = canonicalizePptxXml(mixedReservedAttr);
  assert.deepEqual(parseExpandedTree(canonMixedReserved), parseExpandedTree(mixedReservedAttr));
  const reservedParsed = xmlParser.parse(canonMixedReserved) as Record<string, any>;
  assert.equal(reservedParsed['p:sld']['@_mc:Ignorable'], 'u0');

  // Transitional + Strict attributes with DIFFERENT localNames on one element keep BOTH URIs exact.
  const mixedRels = `<a:blip xmlns:a="${NS_A}" xmlns:rt="${NS_R}" xmlns:rs="${NS_STRICT_R}" rt:embed="rId1" rs:link="rId2"/>`;
  const canonMixedRels = canonicalizePptxXml(mixedRels);
  assert.deepEqual(parseExpandedTree(canonMixedRels), parseExpandedTree(mixedRels));

  // Transitional + Strict attributes collapsing to the SAME canonical QName (r:id) must fail closed.
  const collision = `<x:sldId xmlns:x="${NS_P}" xmlns:t="${NS_R}" xmlns:s="${NS_STRICT_R}" t:id="rId1" s:id="rId2"/>`;
  assert.throws(() => canonicalizePptxXml(collision), { code: 'preview_file_damaged' });

  // Unbinding default OPC namespace on a nested unnamespaced element must remain semantically exact.
  const unbind = `<ns0:Relationships xmlns:ns0="${NS_OPC_REL}"><plain xmlns=""/><plainText xmlns="">ok</plainText></ns0:Relationships>`;
  const canonUnbind = canonicalizePptxXml(unbind);
  assert.deepEqual(parseExpandedTree(canonUnbind), parseExpandedTree(unbind));
  assert.match(canonUnbind, /<plain xmlns=""\/>/);
  assert.match(canonUnbind, /<plainText xmlns="">ok<\/plainText>/);
});

test('handles UTF-8 BOM, CDATA, and numeric entities without losing characters', () => {
  const withBomAndCdata =
    `\uFEFF<?xml version="1.0" encoding="UTF-8"?>` +
    `<ns0:sld xmlns:ns0="${NS_P}" xmlns:ns1="${NS_A}">` +
    `<ns0:cSld><ns0:spTree><ns0:sp><ns0:txBody><ns1:p><ns1:r>` +
    `<ns1:t><![CDATA[A & B < C]]>&#x20;&#65;</ns1:t>` +
    `</ns1:r></ns1:p></ns0:txBody></ns0:sp></ns0:spTree></ns0:cSld></ns0:sld>`;
  const canon = canonicalizePptxXml(withBomAndCdata);
  assert.deepEqual(parseExpandedTree(canon), parseExpandedTree(withBomAndCdata));
  const parsed = xmlParser.parse(canon) as Record<string, any>;
  assert.equal(
    parsed['p:sld']['p:cSld']['p:spTree']['p:sp']['p:txBody']['a:p']['a:r']['a:t'],
    'A & B < C A',
  );
});

test('rejects malformed XML, unbound prefixes, DOCTYPE declarations, and empty XML as damaged', () => {
  for (const bad of [
    '',
    '   ',
    '<ns0:sld xmlns:ns0="' + NS_P + '"><ns0:cSld></ns0:sld>',
    '<ns0:sld><ns0:cSld/></ns0:sld>',
    `<!DOCTYPE sld [<!ENTITY xxe "boom">]><p:sld xmlns:p="${NS_P}"/>`,
    `<ns0:sld xmlns:ns0="${NS_P}" xmlns:a="${NS_R}" xmlns:b="${NS_R}" a:id="1" b:id="2"/>`,
  ]) {
    assert.throws(() => canonicalizePptxXml(bad), { code: 'preview_file_damaged' });
  }
});

test('readCanonicalPptxText preserves original entry bytes, caches per archive, handles UTF-16, and rejects DOCTYPE in VML', () => {
  const rawXml = `<ns0:Relationships xmlns:ns0="${NS_OPC_REL}"><ns0:Relationship Id="rId1" Type="t" Target="s.xml"/></ns0:Relationships>`;
  const rawBytes = new TextEncoder().encode(rawXml);
  const rawSnapshot = new Uint8Array(rawBytes);
  const noteBytes = new TextEncoder().encode('plain text not xml');
  const utf16Le = new Uint8Array(2 + rawXml.length * 2);
  utf16Le[0] = 0xff;
  utf16Le[1] = 0xfe;
  for (let i = 0; i < rawXml.length; i += 1) {
    const code = rawXml.charCodeAt(i);
    utf16Le[2 + i * 2] = code & 0xff;
    utf16Le[2 + i * 2 + 1] = code >> 8;
  }

  const entries = new Map<string, Uint8Array>([
    ['ppt/_rels/presentation.xml.rels', rawBytes],
    ['ppt/slides/_rels/slide1.xml.rels', utf16Le],
    ['ppt/drawings/vmlDrawing1.vml', new TextEncoder().encode('<!DOCTYPE xml><xml/>')],
    ['ppt/notes.txt', noteBytes],
  ]);

  const first = readCanonicalPptxText(entries, 'ppt/_rels/presentation.xml.rels');
  const second = readCanonicalPptxText(entries, 'ppt/_rels/presentation.xml.rels');
  assert.ok(first && first.includes('<Relationships'));
  assert.equal(first, second);
  assert.deepEqual(entries.get('ppt/_rels/presentation.xml.rels'), rawSnapshot, 'original bytes must stay untouched');
  const decodedUtf16 = readCanonicalPptxText(entries, 'ppt/slides/_rels/slide1.xml.rels');
  assert.ok(decodedUtf16 && decodedUtf16.includes('<Relationships'));
  assert.throws(() => readCanonicalPptxText(entries, 'ppt/drawings/vmlDrawing1.vml'), { code: 'preview_file_damaged' });
  assert.equal(readCanonicalPptxText(entries, 'ppt/notes.txt'), 'plain text not xml');
  assert.equal(readCanonicalPptxText(entries, 'ppt/missing.xml'), null);
});

test('preview vite config wires readCanonicalPptxText into pptx-engine zip.ts without breaking archive limits', async () => {
  const viteConfig = await readFile(join(import.meta.dirname, 'vite.config.ts'), 'utf8');
  assert.match(viteConfig, /id === 'genoffice-pptx-xml'/);
  assert.match(viteConfig, /pptx-xml-canonicalize\.ts/);
  assert.match(viteConfig, /readPreviewArchive\(zip\.files\)/);
  assert.match(viteConfig, /readCanonicalPptxText\(this\.entries, path\)/);
});
