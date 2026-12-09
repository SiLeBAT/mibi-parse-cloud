import { PDFDocument } from 'pdf-lib';
import { PDFService } from '../pdf.service';

const pageCount = async (buffer: Buffer) =>
    (await PDFDocument.load(buffer)).getPageCount();

describe('PDFService.mergePDFs', () => {
    const service = new PDFService();
    const doc = (pages: number) => ({
        defaultStyle: { font: 'Helvetica' },
        content: Array.from({ length: pages }, (_, i) => ({
            text: `page ${i + 1}`,
            pageBreak: i < pages - 1 ? 'after' : undefined
        }))
    });

    it('gives the PDF the title shown in the browser tab', async () => {
        const single = await service.createPDF(doc(2), {});

        const merged = await service.mergePDFs([single], 'Einsendung.pdf');

        const loaded = await PDFDocument.load(merged);
        expect(loaded.getTitle()).toBe('Einsendung.pdf');
        expect(loaded.getPageCount()).toBe(2);
    });

    it('appends all pages of every PDF in order', async () => {
        const first = await service.createPDF(doc(2), {});
        const second = await service.createPDF(doc(3), {});

        const merged = await service.mergePDFs([first, second], 'x.pdf');

        expect(await pageCount(merged)).toBe(5);
    });
});
