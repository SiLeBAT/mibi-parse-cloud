import { readFileSync } from 'fs';
import handlebars from 'handlebars';
import { join } from 'path';

// MPC-918: the NRL mail states how many samples it carries.
const render = (data: object): string =>
    handlebars.compile(
        readFileSync(
            join(__dirname, '..', 'views', 'de', 'jobnotification.html'),
            'utf-8'
        )
    )(data);

const base = {
    appName: 'MiBi-Portal',
    firstName: 'Erika',
    lastName: 'Mustermann',
    email: 'erika@example.com',
    institution: { name: 'LGL', zip: '80000', city: 'München' },
    stateName: 'Bayern'
};

describe('jobnotification.html', () => {
    it('shows the sample count, sender, state and ZoMo programmes', () => {
        const html = render({
            ...base,
            sampleSummary: {
                total: 5,
                zomoTotal: 3,
                zomoPrograms: [
                    { program: 'Broiler (2)', count: 1 },
                    { program: 'Mastkälber (1)', count: 2 }
                ],
                otherTotal: 2
            }
        });

        expect(html).toContain('Anzahl der eingesandten Proben');
        expect(html).toMatch(/<b>5<\/b>/);
        expect(html).toContain('Bundesland: Bayern');
        expect(html).toMatch(/Zoonosen-Monitorings \(ZoMo\):\s*<b>3<\/b>/);
        expect(html).toMatch(/Broiler \(2\): <b>1<\/b>/);
        expect(html).toMatch(/Mastkälber \(1\): <b>2<\/b>/);
        expect(html).toMatch(/Sonstige Proben \(nicht ZoMo\):\s*<b>2<\/b>/);
    });

    it('leaves out the ZoMo block for an order without ZoMo samples', () => {
        const html = render({
            ...base,
            sampleSummary: {
                total: 2,
                zomoTotal: 0,
                zomoPrograms: [],
                otherTotal: 2
            }
        });

        expect(html).toContain('Anzahl der eingesandten Proben');
        expect(html).not.toContain('ZoMo');
    });

    it('renders as before when no summary is given', () => {
        const html = render(base);

        expect(html).not.toContain('Anzahl der eingesandten Proben');
        expect(html).toContain('Bitte bearbeiten Sie den Auftrag');
    });
});
