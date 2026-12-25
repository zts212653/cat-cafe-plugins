import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { XMLParser } from 'fast-xml-parser';

import { canonicalizePptxXml, readCanonicalPptxText } from './pptx-xml-canonicalize';

const NS_CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const NS_OPC_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const NS_CX = 'http://schemas.microsoft.com/office/drawing/2014/chartex';
const NS_STRICT_P = 'http://purl.oclc.org/ooxml/presentationml/main';
const NS_STRICT_A = 'http://purl.oclc.org/ooxml/drawingml/main';
const NS_STRICT_R = 'http://purl.oclc.org/ooxml/officeDocument/relationships';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
});

test('canonicalizes ElementTree-style ns0/ns1/ns2/ns3 prefixes across presentation, rels, content types, and slides', () => {
  const presXml =
    `<?xml version='1.0' encoding='utf-8'?>` +
    `<ns0:presentation xmlns:ns0="${NS_P}" xmlns:ns1="${NS_R}" xmlns:ns2="${NS_A}" saveSubsetFonts="1">` +
    `<ns0:sldIdLst><ns0:sldId id="256" ns1:id="rId2" /><ns0:sldId id="257" ns1:id="rId3" /></ns0:sldIdLst>` +
    `<ns0:sldSz cx="9144000" cy="6858000" />` +
    `</ns0:presentation>`;

  const canonPres = canonicalizePptxXml(presXml);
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
  const parsedRels = xmlParser.parse(canonicalizePptxXml(relsXml)) as Record<string, any>;
  assert.equal(parsedRels.Relationships.Relationship['@_Id'], 'rId2');
  assert.equal(parsedRels.Relationships.Relationship['@_Target'], 'slides/slide1.xml');

  const ctXml =
    `<ns0:Types xmlns:ns0="${NS_CT}">` +
    `<ns0:Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml" />` +
    `</ns0:Types>`;
  const parsedCt = xmlParser.parse(canonicalizePptxXml(ctXml)) as Record<string, any>;
  assert.equal(parsedCt.Types.Override['@_PartName'], '/ppt/slides/slide1.xml');

  const slideXml =
    `<ns0:sld xmlns:ns0="${NS_P}" xmlns:ns1="${NS_A}" xmlns:ns2="${NS_C}" xmlns:ns3="${NS_R}">` +
    `<ns0:cSld><ns0:spTree>` +
    `<ns0:sp><ns0:txBody><ns1:p><ns1:r><ns1:t>  ns0:literal &lt;ns1:t&gt;  </ns1:t></ns1:r></ns1:p></ns0:txBody></ns0:sp>` +
    `<ns0:graphicFrame><ns1:graphic><ns1:graphicData uri="${NS_C}"><ns2:chart ns3:id="rId3"/></ns1:graphicData></ns1:graphic></ns0:graphicFrame>` +
    `</ns0:spTree></ns0:cSld></ns0:sld>`;
  const canonSlide = canonicalizePptxXml(slideXml);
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
  const parsed = xmlParser.parse(canonicalizePptxXml(defaultNsSlide)) as Record<string, any>;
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
  const reparsed = xmlParser.parse(out) as Record<string, any>;
  assert.ok(reparsed['p:sld']['p:cSld']['p:spTree'] !== undefined);
  assert.equal(reparsed['p:sld']['@_u0:tag'], 'keep');
  assert.equal(reparsed['p:sld']['u0:note'], 'custom');
});

test('canonicalizes Strict OOXML namespaces and Markup Compatibility Requires/Ignorable prefix lists', () => {
  const strictPres =
    `<x:presentation xmlns:x="${NS_STRICT_P}" xmlns:y="${NS_STRICT_R}" xmlns:z="${NS_STRICT_A}">` +
    `<x:sldIdLst><x:sldId id="256" y:id="rId1"/></x:sldIdLst>` +
    `</x:presentation>`;
  const parsedStrict = xmlParser.parse(canonicalizePptxXml(strictPres)) as Record<string, any>;
  assert.equal(parsedStrict['p:presentation']['p:sldIdLst']['p:sldId']['@_r:id'], 'rId1');

  const mcSlide =
    `<ns0:sld xmlns:ns0="${NS_P}" xmlns:ns1="${NS_MC}" xmlns:ns2="${NS_CX}" ns1:Ignorable="ns2">` +
    `<ns0:cSld><ns0:spTree>` +
    `<ns1:AlternateContent><ns1:Choice Requires="ns2"><ns2:chart/></ns1:Choice><ns1:Fallback/></ns1:AlternateContent>` +
    `</ns0:spTree></ns0:cSld></ns0:sld>`;
  const canonMc = canonicalizePptxXml(mcSlide);
  const parsedMc = xmlParser.parse(canonMc) as Record<string, any>;
  assert.equal(parsedMc['p:sld']['@_mc:Ignorable'], 'cx');
  const alt = parsedMc['p:sld']['p:cSld']['p:spTree']['mc:AlternateContent'];
  assert.equal(alt['mc:Choice']['@_Requires'], 'cx');
  assert.ok('cx:chart' in alt['mc:Choice']);
});

test('handles UTF-8 BOM, CDATA, and numeric entities without losing characters', () => {
  const withBomAndCdata =
    `\uFEFF<?xml version="1.0" encoding="UTF-8"?>` +
    `<ns0:sld xmlns:ns0="${NS_P}" xmlns:ns1="${NS_A}">` +
    `<ns0:cSld><ns0:spTree><ns0:sp><ns0:txBody><ns1:p><ns1:r>` +
    `<ns1:t><![CDATA[A & B < C]]>&#x20;&#65;</ns1:t>` +
    `</ns1:r></ns1:p></ns0:txBody></ns0:sp></ns0:spTree></ns0:cSld></ns0:sld>`;
  const parsed = xmlParser.parse(canonicalizePptxXml(withBomAndCdata)) as Record<string, any>;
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

test('readCanonicalPptxText preserves original entry bytes, caches per archive, and keeps binary/non-XML untouched', () => {
  const rawXml = `<ns0:Relationships xmlns:ns0="${NS_OPC_REL}"><ns0:Relationship Id="rId1" Type="t" Target="s.xml"/></ns0:Relationships>`;
  const rawBytes = new TextEncoder().encode(rawXml);
  const rawSnapshot = new Uint8Array(rawBytes);
  const noteBytes = new TextEncoder().encode('plain text not xml');
  const entries = new Map<string, Uint8Array>([
    ['ppt/_rels/presentation.xml.rels', rawBytes],
    ['ppt/notes.txt', noteBytes],
  ]);

  const first = readCanonicalPptxText(entries, 'ppt/_rels/presentation.xml.rels');
  const second = readCanonicalPptxText(entries, 'ppt/_rels/presentation.xml.rels');
  assert.ok(first && first.includes('<Relationships'));
  assert.equal(first, second);
  assert.deepEqual(entries.get('ppt/_rels/presentation.xml.rels'), rawSnapshot, 'original bytes must stay untouched');
  assert.equal(readCanonicalPptxText(entries, 'ppt/notes.txt'), 'plain text not xml');
  assert.equal(readCanonicalPptxText(entries, 'ppt/missing.xml'), null);
});

test('preserves xml:space, remaps mc:ProcessContent, canonicalizes Office extensions, and rejects cross-variant attr collisions', () => {
  const NS_P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
  const NS_P159 = 'http://schemas.microsoft.com/office/powerpoint/2015/main';
  const NS_C15 = 'http://schemas.microsoft.com/office/drawing/2012/chart';
  const NS_A16 = 'http://schemas.microsoft.com/office/drawing/2014/main';
  const NS_ASVG = 'http://schemas.microsoft.com/office/drawing/2016/SVG/main';
  const NS_DGM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';

  const extXml =
    `<x0:sld xmlns:x0="${NS_P}" xmlns:x1="${NS_A}" xmlns:x2="${NS_MC}" xmlns:x3="${NS_P14}" xmlns:x4="${NS_P159}" ` +
    `xmlns:x5="${NS_A16}" xmlns:x6="${NS_ASVG}" xmlns:x7="${NS_C15}" xmlns:x8="${NS_DGM}" ` +
    `x2:Ignorable="x3 x4" x2:ProcessContent="x4:morph">` +
    `<x0:cSld><x0:spTree><x0:sp><x0:txBody><x1:p><x1:r><x1:t xml:space="preserve">  keep  </x1:t></x1:r></x1:p></x0:txBody></x0:sp>` +
    `<x2:AlternateContent><x2:Choice Requires="x4"><x0:transition x3:dur="800"><x4:morph option="byObject"/></x0:transition></x2:Choice></x2:AlternateContent>` +
    `<x5:creationId id="{11111111-2222-3333-4444-555555555555}"/>` +
    `<x6:svgBlip/><x7:showDataLabelsRange val="1"/><x8:styleLbl name="accent1"/>` +
    `</x0:spTree></x0:cSld></x0:sld>`;
  const out = canonicalizePptxXml(extXml);
  assert.doesNotMatch(out, /xmlns:xml=/, 'must never emit redundant xmlns:xml');
  const parsed = xmlParser.parse(out) as Record<string, any>;
  assert.equal(parsed['p:sld']['@_mc:Ignorable'], 'p14 p159');
  assert.equal(parsed['p:sld']['@_mc:ProcessContent'], 'p159:morph');
  const spTree = parsed['p:sld']['p:cSld']['p:spTree'];
  assert.equal(spTree['p:sp']['p:txBody']['a:p']['a:r']['a:t']['#text'], '  keep  ');
  assert.equal(spTree['p:sp']['p:txBody']['a:p']['a:r']['a:t']['@_xml:space'], 'preserve');
  assert.equal(spTree['mc:AlternateContent']['mc:Choice']['@_Requires'], 'p159');
  assert.equal(spTree['mc:AlternateContent']['mc:Choice']['p:transition']['@_p14:dur'], '800');
  assert.equal(spTree['mc:AlternateContent']['mc:Choice']['p:transition']['p159:morph']['@_option'], 'byObject');
  assert.ok('a16:creationId' in spTree);
  assert.ok('asvg:svgBlip' in spTree);
  assert.ok('c15:showDataLabelsRange' in spTree);
  assert.ok('dgm:styleLbl' in spTree);

  // Transitional + Strict attributes collapsing to the same canonical r:id must fail closed.
  const collision = `<x:sldId xmlns:x="${NS_P}" xmlns:t="${NS_R}" xmlns:s="${NS_STRICT_R}" t:id="rId1" s:id="rId2"/>`;
  assert.throws(() => canonicalizePptxXml(collision), { code: 'preview_file_damaged' });

  // Unbinding default OPC namespace on a nested unnamespaced element must remain valid XML.
  const unbind = `<ns0:Relationships xmlns:ns0="${NS_OPC_REL}"><plain xmlns=""/></ns0:Relationships>`;
  const canonUnbind = canonicalizePptxXml(unbind);
  assert.match(canonUnbind, /<plain xmlns=""><\/plain>/);
});

test('readCanonicalPptxText handles UTF-16 XML and rejects DOCTYPE in VML parts', () => {
  const utf16Text = `<ns0:Relationships xmlns:ns0="${NS_OPC_REL}"><ns0:Relationship Id="rId1" Type="t" Target="s.xml"/></ns0:Relationships>`;
  const utf16Le = new Uint8Array(2 + utf16Text.length * 2);
  utf16Le[0] = 0xff;
  utf16Le[1] = 0xfe;
  for (let i = 0; i < utf16Text.length; i += 1) {
    const code = utf16Text.charCodeAt(i);
    utf16Le[2 + i * 2] = code & 0xff;
    utf16Le[2 + i * 2 + 1] = code >> 8;
  }
  const entries = new Map<string, Uint8Array>([
    ['ppt/_rels/presentation.xml.rels', utf16Le],
    ['ppt/drawings/vmlDrawing1.vml', new TextEncoder().encode('<!DOCTYPE xml><xml/>')],
  ]);
  const decoded = readCanonicalPptxText(entries, 'ppt/_rels/presentation.xml.rels');
  assert.ok(decoded && decoded.includes('<Relationships'));
  assert.throws(() => readCanonicalPptxText(entries, 'ppt/drawings/vmlDrawing1.vml'), { code: 'preview_file_damaged' });
});

test('preview vite config wires readCanonicalPptxText into pptx-engine zip.ts without breaking archive limits', async () => {
  const viteConfig = await readFile(join(import.meta.dirname, 'vite.config.ts'), 'utf8');
  assert.match(viteConfig, /id === 'genoffice-pptx-xml'/);
  assert.match(viteConfig, /pptx-xml-canonicalize\.ts/);
  assert.match(viteConfig, /readPreviewArchive\(zip\.files\)/);
  assert.match(viteConfig, /readCanonicalPptxText\(this\.entries, path\)/);
});
