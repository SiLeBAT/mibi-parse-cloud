jest.mock('../../../../shared/use-cases/get-server-config', () => ({
    getServerConfig: { execute: jest.fn() }
}));

import { SampleDTO } from '../../../dto';
import { OrderDTOMapper } from '../../../mappers/order-dto.mapper';
import { SampleEntryDTOMapper } from '../../../mappers';
import { SubmissionAntiCorruptionLayer } from '../submission.anti-corruption-layer';

const FIELDS = [
    'sample_id',
    'sample_id_avv',
    'partial_sample_id',
    'pathogen_avv',
    'pathogen_text',
    'sequence_id',
    'sequence_status',
    'sampling_date',
    'isolation_date',
    'sampling_location_avv',
    'sampling_location_zip',
    'sampling_location_text',
    'animal_avv',
    'matrix_avv',
    'animal_matrix_text',
    'additional_marks_avv',
    'control_program_avv',
    'sampling_reason_avv',
    'program_reason_text',
    'operations_mode_avv',
    'operations_mode_text',
    'vvvo',
    'program_avv',
    'comment'
];

const sample = (sampleId: string, nrl: string): SampleDTO =>
    ({
        sampleData: Object.fromEntries(
            FIELDS.map(f => [f, { value: f === 'sample_id' ? sampleId : '' }])
        ),
        sampleMeta: {
            nrl,
            urgency: 'Normal',
            analysis: {
                species: true,
                other: '',
                compareHuman: { value: '', active: false }
            }
        }
    } as never);

const order = (samples: SampleDTO[], fileName = 'Einsendung.xlsx') =>
    OrderDTOMapper.fromDTO(
        {
            sampleSet: {
                samples,
                meta: {
                    sender: {
                        instituteName: 'Landeslabor',
                        department: '',
                        street: 'Strasse 1',
                        zipCity: '10115 Berlin',
                        contactPerson: 'Kontakt',
                        telephone: '030 123',
                        email: 'sender@example.com'
                    },
                    fileName,
                    customerRefNumber: 'REF-1',
                    signatureDate: '01.12.2026'
                }
            }
        },
        '',
        (dtos: SampleDTO[]) =>
            dtos.map(dto =>
                SampleEntryDTOMapper.fromDTO(dto, entry => ({
                    value: entry.value,
                    errors: [],
                    correctionOffer: []
                }))
            )
    );

const makeLayer = () => {
    const sheets: string[][] = [];
    const sampleSheetService = {
        fromSampleSetToSampleSheet: jest.fn(async sampleSet => sampleSet)
    };
    const pdfCreatorService = {
        createPDF: jest.fn(async sheet => {
            const ids = sheet.samples.map(
                (s: { getValueFor: (k: string) => string }) =>
                    s.getValueFor('sample_id')
            );
            sheets.push(ids);
            return {
                buffer: Buffer.from(ids.join(',')),
                mimeType: 'application/pdf',
                extension: '.pdf'
            };
        }),
        mergePDFs: jest.fn(async (buffers: Buffer[]) => ({
            buffer: Buffer.concat(buffers),
            mimeType: 'application/pdf',
            extension: '.pdf'
        }))
    };
    const layer = new SubmissionAntiCorruptionLayer(
        {} as never,
        {} as never,
        pdfCreatorService as never,
        {} as never,
        sampleSheetService as never,
        {} as never
    );
    return { layer, pdfCreatorService, sheets };
};

describe('SubmissionAntiCorruptionLayer.createSampleSheetPDF', () => {
    it('answers the single sheet of a one-NRL order as sent by e-mail', async () => {
        const { layer, pdfCreatorService } = makeLayer();

        const pdf = await layer.createSampleSheetPDF(
            await order([sample('P1', 'NRL-Salm'), sample('P2', 'NRL-Salm')])
        );

        expect(pdf.fileName).toBe('Einsendung.pdf');
        expect(pdf.mime).toBe('application/pdf');
        expect(pdf.buffer.toString()).toBe('P1,P2');
        expect(pdfCreatorService.mergePDFs).toHaveBeenCalledWith(
            [expect.any(Buffer)],
            'Einsendung.pdf'
        );
    });

    it('joins one sheet per NRL into a single PDF', async () => {
        const { layer, sheets, pdfCreatorService } = makeLayer();

        const pdf = await layer.createSampleSheetPDF(
            await order([
                sample('P1', 'NRL-Salm'),
                sample('P2', 'NRL-Campy'),
                sample('P3', 'NRL-Salm')
            ])
        );

        expect(sheets).toEqual([['P1', 'P3'], ['P2']]);
        expect(pdfCreatorService.mergePDFs).toHaveBeenCalledTimes(1);
        expect(pdf.buffer.toString()).toBe('P1,P3P2');
        expect(pdf.fileName).toBe('Einsendung.pdf');
    });

    it.each([
        ['Proben Labor V18.xlsx', 'Proben Labor V18.pdf'],
        ['Einsendung.XLSX', 'Einsendung.pdf'],
        ['Einsendung', 'Einsendung.pdf'],
        ['', 'Probenbegleitschein.pdf']
    ])('names the PDF after the order file %p', async (fileName, expected) => {
        const { layer } = makeLayer();

        const pdf = await layer.createSampleSheetPDF(
            await order([sample('P1', 'NRL-Salm')], fileName)
        );

        expect(pdf.fileName).toBe(expected);
    });
});
