import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { extractPdfText } from '../src/domain/pdf-text.ts';

function pdfWithStream(content: string, header = ''): Buffer {
  const stream = `<< /Length ${String(content.length)}${header} >>\nstream\n${content}\nendstream`;
  return Buffer.from(`%PDF-1.1\n1 0 obj\n${stream}\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
}

describe('PDF text extraction', () => {
  it('decodes escaped literals and FlateDecode streams', () => {
    const escaped = extractPdfText(pdfWithStream('BT (Cash\\nRow\\rTab\\tEnd\\(x\\)\\\\) Tj ET'));
    assert.equal(escaped, 'Cash\nRow\rTab\tEnd(x)\\');

    const plain = 'BT (Ending Balance 10.00) Tj ET';
    const compressed = deflateSync(Buffer.from(plain, 'latin1'));
    const flate = Buffer.concat([
      Buffer.from('%PDF-1.1\n1 0 obj\n<< /Length ' + String(compressed.length) + ' /Filter /FlateDecode >>\nstream\r\n', 'latin1'),
      compressed,
      Buffer.from('\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1'),
    ]);
    assert.equal(extractPdfText(flate), 'Ending Balance 10.00');
  });

  it('fails closed on empty, encrypted, truncated, and malformed PDFs', () => {
    assert.throws(() => extractPdfText(Buffer.alloc(0)), /empty/);
    assert.throws(
      () => extractPdfText(Buffer.from('%PDF-1.1\n/Encrypt 1 0 R\nBT (Hi) Tj\n%%EOF\n', 'latin1')),
      /Encrypted PDFs/,
    );
    assert.throws(
      () => extractPdfText(Buffer.from('%PDF-1.1\nstream\nBT (Hi) Tj\n', 'latin1')),
      /truncated/,
    );
    const badFlate = pdfWithStream('not-deflate', ' /Filter /FlateDecode');
    assert.throws(() => extractPdfText(badFlate), /malformed or too large/);
  });
});
