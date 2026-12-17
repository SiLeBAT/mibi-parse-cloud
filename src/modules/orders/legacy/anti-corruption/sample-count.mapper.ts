import { Bundesland } from '../../domain/enums';
import { isZoMo } from '../model/custom-validator-functions';
import {
    SampleCountSummary,
    SampleDataValues,
    ZoMoProgramCount
} from '../model/legacy.model';
import { Sample } from '../model/sample.entity';

// MPC-918: label used for a ZoMo sample that names no programme at all.
export const UNKNOWN_ZOMO_PROGRAM = 'ohne Programmangabe';

const STATE_NAMES: Record<string, string> = {
    [Bundesland.BW]: 'Baden-Württemberg',
    [Bundesland.BY]: 'Bayern',
    [Bundesland.BE]: 'Berlin',
    [Bundesland.BB]: 'Brandenburg',
    [Bundesland.HB]: 'Bremen',
    [Bundesland.HH]: 'Hamburg',
    [Bundesland.HE]: 'Hessen',
    [Bundesland.MV]: 'Mecklenburg-Vorpommern',
    [Bundesland.NI]: 'Niedersachsen',
    [Bundesland.NW]: 'Nordrhein-Westfalen',
    [Bundesland.RP]: 'Rheinland-Pfalz',
    [Bundesland.SL]: 'Saarland',
    [Bundesland.ST]: 'Sachsen-Anhalt',
    [Bundesland.SH]: 'Schleswig-Holstein',
    [Bundesland.SN]: 'Sachsen',
    [Bundesland.TH]: 'Thüringen'
};

export function fromStateShortToName(stateShort: string): string {
    return STATE_NAMES[stateShort] || stateShort || 'unbekannt';
}

// Counts the samples one NRL receives. Every sample row carries exactly one
// pathogen, so the sample count is the pathogen count the NRL asked for.
// ZoMo samples are grouped by their programme (AVV catalogue 328): the
// catalogue text when the sample was expanded with NRL data, else the code.
export function createSampleCountSummary(
    samples: Sample[]
): SampleCountSummary {
    const programCounts = new Map<string, number>();
    let zomoTotal = 0;

    samples.forEach(sample => {
        if (!isZoMo(toValues(sample))) {
            return;
        }
        zomoTotal++;
        const program = getProgramLabel(sample);
        programCounts.set(program, (programCounts.get(program) || 0) + 1);
    });

    const zomoPrograms: ZoMoProgramCount[] = Array.from(programCounts.entries())
        .map(([program, count]) => ({ program, count }))
        .sort((a, b) => a.program.localeCompare(b.program, 'de'));

    return {
        total: samples.length,
        zomoTotal,
        zomoPrograms,
        otherTotal: samples.length - zomoTotal
    };
}

function toValues(sample: Sample): SampleDataValues {
    const entries = sample.getDataEntries();
    const values = Object.keys(entries).reduce((acc, property) => {
        acc[property] = entries[property].value || '';
        return acc;
    }, {} as SampleDataValues);
    // isZoMo reads both fields unguarded.
    values.control_program_avv = values.control_program_avv || '';
    values.program_reason_text = values.program_reason_text || '';
    return values;
}

function getProgramLabel(sample: Sample): string {
    const data = sample.getAnnotatedData();
    const code = (data.program_avv?.value || '').trim();
    const text = (data['program_text_avv']?.value || '').trim();

    if (text && code) {
        return `${text} (${code})`;
    }
    return text || code || UNKNOWN_ZOMO_PROGRAM;
}
