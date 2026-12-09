jest.mock('../../../legacy', () => ({
    antiCorruptionLayers: Promise.resolve({})
}));

import { EntityId } from '../../../../shared/domain/valueObjects';
import {
    OrderAccessForbiddenError,
    OrderNotFoundError
} from '../../get-samples-with-results/get-samples-with-results.error';
import { CreateSampleSheetPDFUseCase } from '../create-sample-sheet-pdf.use-case';

const OWNER_ID = 'owner1';
const ORDER_ID = 'order1';
const USER_EMAIL = 'owner@example.com';

const META = {
    sender: {
        instituteName: 'Landeslabor',
        department: 'Abt. 1',
        street: 'Strasse 1',
        zipCity: '10115 Berlin',
        contactPerson: 'Kontakt',
        telephone: '030 123',
        email: 'sender@example.com'
    },
    fileName: 'Einsendung.xlsx',
    customerRefNumber: 'REF-1',
    signatureDate: '01.12.2026',
    version: '18'
};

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

const sampleData = (sampleId: string) =>
    Object.fromEntries(
        FIELDS.map(f => [
            f,
            { value: f === 'sample_id' ? sampleId : '', errors: [] }
        ])
    );

const sampleMeta = (nrl: string) => ({
    nrl,
    urgency: 'Normal',
    analysis: {
        species: true,
        other: '',
        compareHuman: { value: '', active: false }
    }
});

const fakeObject = (fields: Record<string, unknown>) => ({
    get: (key: string) => fields[key]
});

const makeUseCase = (overrides: { order?: unknown; ownerId?: string } = {}) => {
    const userRepo = {
        getIdForEmail: jest
            .fn()
            .mockResolvedValue(
                EntityId.create({ value: overrides.ownerId ?? OWNER_ID })
            )
    };
    const orderRepo = {
        findById: jest.fn().mockResolvedValue(
            'order' in overrides
                ? overrides.order
                : fakeObject({
                      user: { id: OWNER_ID },
                      meta: JSON.stringify(META)
                  })
        )
    };
    const sampleRepo = {
        findByOrder: jest.fn().mockResolvedValue([
            fakeObject({
                sampleData: JSON.stringify(sampleData('P1')),
                sampleMeta: JSON.stringify(sampleMeta('NRL-Salm'))
            }),
            fakeObject({
                sampleData: JSON.stringify(sampleData('P2')),
                sampleMeta: JSON.stringify(sampleMeta('NRL-Campy'))
            })
        ])
    };
    const pdf = {
        buffer: Buffer.from('%PDF'),
        fileName: 'x.pdf',
        mime: 'application/pdf'
    };
    const createPDF = jest.fn().mockResolvedValue(pdf);
    const useCase = new CreateSampleSheetPDFUseCase(
        orderRepo as never,
        sampleRepo as never,
        userRepo as never,
        createPDF
    );
    return { useCase, createPDF, pdf, sampleRepo };
};

describe('CreateSampleSheetPDFUseCase', () => {
    it('rebuilds the stored order and hands it to the PDF creator', async () => {
        const { useCase, createPDF, pdf, sampleRepo } = makeUseCase();

        const result = await useCase.execute({
            orderId: ORDER_ID,
            userEmail: USER_EMAIL
        });

        expect(result).toBe(pdf);
        expect(sampleRepo.findByOrder).toHaveBeenCalledWith(
            EntityId.create({ value: ORDER_ID })
        );
        const order = createPDF.mock.calls[0][0];
        expect(order.customer.customerRefNumber).toBe('REF-1');
        expect(order.customer.contact.instituteName).toBe('Landeslabor');
        expect(order.signatureDate).toBe('01.12.2026');
        expect(order.submissionFormInfo.fileName).toBe('Einsendung.xlsx');
        expect(
            order.sampleEntryCollection.map(
                (e: {
                    data: { sample_id: { value: string }; nrl: string };
                }) => [e.data.sample_id.value, e.data.nrl]
            )
        ).toEqual([
            ['P1', 'NRL-Salm'],
            ['P2', 'NRL-Campy']
        ]);
    });

    it('throws OrderNotFoundError when the order does not exist', async () => {
        const { useCase, createPDF } = makeUseCase({ order: undefined });
        await expect(
            useCase.execute({ orderId: ORDER_ID, userEmail: USER_EMAIL })
        ).rejects.toBeInstanceOf(OrderNotFoundError);
        expect(createPDF).not.toHaveBeenCalled();
    });

    it('throws OrderAccessForbiddenError for an order of another user', async () => {
        const { useCase, createPDF } = makeUseCase({ ownerId: 'someoneElse' });
        await expect(
            useCase.execute({ orderId: ORDER_ID, userEmail: USER_EMAIL })
        ).rejects.toBeInstanceOf(OrderAccessForbiddenError);
        expect(createPDF).not.toHaveBeenCalled();
    });
});
