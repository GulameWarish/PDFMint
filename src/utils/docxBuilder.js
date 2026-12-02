import JSZip from 'jszip';

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Create a valid .docx Blob from an array of pages/sections.
 * Each section can have { heading?: string, paragraphs?: string[], image?: { bytes: Uint8Array, widthPx: number, heightPx: number, name: string } }
 */
export async function buildDocxBlob(sections) {
  const zip = new JSZip();

  const mediaEntries = [];
  const bodyXmlParts = [];

  // EMU conversion: 1 px ≈ 9525 EMU (at 96 DPI). Max width on A4 with 1in margins ≈ 6.27in = 5,733,000 EMU
  const MAX_WIDTH_EMU = 5700000;
  const MAX_HEIGHT_EMU = 7800000;

  sections.forEach((sec, idx) => {
    if (sec.heading) {
      bodyXmlParts.push(`
        <w:p>
          <w:pPr><w:spacing w:before="200" w:after="120"/></w:pPr>
          <w:r>
            <w:rPr><w:b/><w:sz w:val="28"/><w:color w:val="2B579A"/></w:rPr>
            <w:t xml:space="preserve">${escapeXml(sec.heading)}</w:t>
          </w:r>
        </w:p>`);
    }

    if (sec.paragraphs && sec.paragraphs.length > 0) {
      for (const p of sec.paragraphs) {
        bodyXmlParts.push(`
        <w:p>
          <w:pPr><w:spacing w:after="100"/></w:pPr>
          <w:r>
            <w:rPr><w:sz w:val="22"/></w:rPr>
            <w:t xml:space="preserve">${escapeXml(p)}</w:t>
          </w:r>
        </w:p>`);
      }
    }

    if (sec.image) {
      const rId = `rIdImg${mediaEntries.length + 1}`;
      const fileName = `image${mediaEntries.length + 1}.png`;
      mediaEntries.push({ rId, fileName, bytes: sec.image.bytes });

      let cx = sec.image.widthPx * 9525;
      let cy = sec.image.heightPx * 9525;
      if (cx > MAX_WIDTH_EMU) {
        const ratio = MAX_WIDTH_EMU / cx;
        cx = Math.round(cx * ratio);
        cy = Math.round(cy * ratio);
      }
      if (cy > MAX_HEIGHT_EMU) {
        const ratio = MAX_HEIGHT_EMU / cy;
        cx = Math.round(cx * ratio);
        cy = Math.round(cy * ratio);
      }

      const docPrId = mediaEntries.length;
      bodyXmlParts.push(`
        <w:p>
          <w:pPr><w:jc w:val="center"/><w:spacing w:before="120" w:after="120"/></w:pPr>
          <w:r>
            <w:drawing>
              <wp:inline distT="0" distB="0" distL="0" distR="0"
                xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
                <wp:extent cx="${cx}" cy="${cy}"/>
                <wp:docPr id="${docPrId}" name="${escapeXml(sec.image.name || fileName)}"/>
                <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
                  <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                    <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                      <pic:nvPicPr>
                        <pic:cNvPr id="${docPrId}" name="${escapeXml(fileName)}"/>
                        <pic:cNvPicPr/>
                      </pic:nvPicPr>
                      <pic:blipFill>
                        <a:blip r:embed="${rId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>
                        <a:stretch><a:fillRect/></a:stretch>
                      </pic:blipFill>
                      <pic:spPr>
                        <a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
                        <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                      </pic:spPr>
                    </pic:pic>
                  </a:graphicData>
                </a:graphic>
              </wp:inline>
            </w:drawing>
          </w:r>
        </w:p>`);
    }

    if (idx < sections.length - 1) {
      bodyXmlParts.push(`<w:p><w:r><w:br w:type="page"/></w:r></w:p>`);
    }
  });

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${mediaEntries
    .map(
      (m) =>
        `<Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.fileName}"/>`
    )
    .join('\n  ')}
</Relationships>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyXmlParts.join('\n')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.folder('_rels').file('.rels', rootRelsXml);
  const wordFolder = zip.folder('word');
  wordFolder.file('document.xml', documentXml);
  wordFolder.folder('_rels').file('document.xml.rels', docRelsXml);

  if (mediaEntries.length > 0) {
    const mediaFolder = wordFolder.folder('media');
    for (const m of mediaEntries) {
      mediaFolder.file(m.fileName, m.bytes);
    }
  }

  return await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}
