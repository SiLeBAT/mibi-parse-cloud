import { WritableBufferStream } from '../model/writable-buffer-stream';

import { PDFDocument } from 'pdf-lib';
import PdfPrinter from 'pdfmake';

export class PDFService {
    private readonly standard14Fonts = {
        Courier: {
            normal: 'Courier',
            bold: 'Courier-Bold',
            italics: 'Courier-Oblique',
            bolditalics: 'Courier-BoldOblique'
        },
        Helvetica: {
            normal: 'Helvetica',
            bold: 'Helvetica-Bold',
            italics: 'Helvetica-Oblique',
            bolditalics: 'Helvetica-BoldOblique'
        },
        Times: {
            normal: 'Times-Roman',
            bold: 'Times-Bold',
            italics: 'Times-Italic',
            bolditalics: 'Times-BoldItalic'
        },
        Symbol: {
            normal: 'Symbol'
        },
        ZapfDingbats: {
            normal: 'ZapfDingbats'
        }
    };

    private readonly printer = new PdfPrinter(this.standard14Fonts);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async createPDF(docDefinition: any, tableLayouts: any): Promise<Buffer> {
        const pdfDoc = this.printer.createPdfKitDocument(docDefinition, {
            tableLayouts: tableLayouts
        });

        return this.printPDFToBuffer(pdfDoc);
    }

    // Appends the pages of the given PDFs into one document, in the order
    // given. pdfmake cannot do this itself: each sample sheet keeps its own
    // header, footer and "page x of y" numbering, so the sheets are rendered
    // separately and only joined afterwards.
    //
    // The title is shown by browsers in the tab of an opened PDF, in place of
    // the meaningless address the PDF is loaded from.
    async mergePDFs(buffers: Buffer[], title: string): Promise<Buffer> {
        const merged = await PDFDocument.create();
        merged.setTitle(title, { showInWindowTitleBar: true });
        merged.setAuthor('BfR');
        merged.setCreator('MiBi-Portal');
        for (const buffer of buffers) {
            const source = await PDFDocument.load(buffer);
            const pages = await merged.copyPages(
                source,
                source.getPageIndices()
            );
            pages.forEach(page => merged.addPage(page));
        }
        return Buffer.from(await merged.save());
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private async printPDFToBuffer(pdfDoc: any): Promise<Buffer> {
        return new Promise<Buffer>((resolve, reject) => {
            const bufferStream = new WritableBufferStream();
            bufferStream.on('finish', () => {
                resolve(bufferStream.toBuffer());
            });
            bufferStream.on('error', reject);

            pdfDoc.pipe(bufferStream);
            pdfDoc.end();
        });
    }
}
