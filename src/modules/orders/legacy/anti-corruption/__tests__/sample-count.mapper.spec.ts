import { NRL_ID_VALUE } from '../../../../shared/domain/valueObjects';
import { Urgency } from '../../model/legacy.model';
import { Sample } from '../../model/sample.entity';
import {
    UNKNOWN_ZOMO_PROGRAM,
    createSampleCountSummary,
    fromStateShortToName
} from '../sample-count.mapper';

const ZOMO_CODE = '70564|53075|';

const entry = (value = '') => ({ value, errors: [], correctionOffer: [] });

function makeSample(fields: {
    control_program_avv?: string;
    program_reason_text?: string;
    program_avv?: string;
    program_text_avv?: string;
}): Sample {
    const data = {
        pathogen_avv: entry('Salmonella'),
        sampling_date: entry('01.03.2026'),
        control_program_avv: entry(fields.control_program_avv),
        program_reason_text: entry(fields.program_reason_text),
        program_avv: entry(fields.program_avv),
        ...(fields.program_text_avv !== undefined
            ? { program_text_avv: entry(fields.program_text_avv) }
            : {})
    };
    return Sample.create(data as never, {
        nrl: NRL_ID_VALUE.UNKNOWN,
        urgency: Urgency.NORMAL,
        analysis: {}
    });
}

describe('createSampleCountSummary', () => {
    it('counts all samples and groups ZoMo samples by programme', () => {
        const summary = createSampleCountSummary([
            makeSample({
                control_program_avv: ZOMO_CODE,
                program_avv: '1',
                program_text_avv: 'Mastkälber'
            }),
            makeSample({
                control_program_avv: ZOMO_CODE,
                program_avv: '1',
                program_text_avv: 'Mastkälber'
            }),
            makeSample({
                control_program_avv: ZOMO_CODE,
                program_avv: '2',
                program_text_avv: 'Broiler'
            }),
            makeSample({ control_program_avv: '12345|' })
        ]);

        expect(summary).toEqual({
            total: 4,
            zomoTotal: 3,
            zomoPrograms: [
                { program: 'Broiler (2)', count: 1 },
                { program: 'Mastkälber (1)', count: 2 }
            ],
            otherTotal: 1
        });
    });

    it('recognises ZoMo by the free text as the validation does', () => {
        const summary = createSampleCountSummary([
            makeSample({
                program_reason_text: 'Zoonose-Monitoring 2026',
                program_avv: '7'
            })
        ]);

        expect(summary.zomoTotal).toBe(1);
        expect(summary.zomoPrograms).toEqual([{ program: '7', count: 1 }]);
    });

    it('labels ZoMo samples without a programme', () => {
        const summary = createSampleCountSummary([
            makeSample({ control_program_avv: ZOMO_CODE })
        ]);

        expect(summary.zomoPrograms).toEqual([
            { program: UNKNOWN_ZOMO_PROGRAM, count: 1 }
        ]);
    });

    it('returns zeros for an empty set', () => {
        expect(createSampleCountSummary([])).toEqual({
            total: 0,
            zomoTotal: 0,
            zomoPrograms: [],
            otherTotal: 0
        });
    });
});

describe('fromStateShortToName', () => {
    it('maps the short form to the full name', () => {
        expect(fromStateShortToName('BY')).toBe('Bayern');
    });

    it('keeps an unknown value and falls back for an empty one', () => {
        expect(fromStateShortToName('XX')).toBe('XX');
        expect(fromStateShortToName('')).toBe('unbekannt');
    });
});
