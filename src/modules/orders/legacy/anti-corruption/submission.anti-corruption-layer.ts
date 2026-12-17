import { getLogger } from 'nodemailer/lib/shared';
import {
    NRL_ID_VALUE,
    NRLId
} from '../../../shared/domain/valueObjects/nrl-id.vo';
import { getServerConfig } from '../../../shared/use-cases/get-server-config';
import {
    AnnotatedSampleDataEntry,
    Order,
    SampleEntry,
    Submitter
} from '../../domain';
import { ReceiveAs } from '../../domain/enums';
import { CatalogService } from '../application/catalog.service';
import { JSONMarshalService } from '../application/json-marshal.service';
import { NotificationService } from '../application/notification.service';
import { NRLService } from '../application/nrl.service';
import { PDFCreatorService } from '../application/pdf-creator.service';
import { SampleSheetService } from '../application/sample-sheet.service';
import { Sample } from '../model/sample.entity';
import {
    ApplicantMetaData,
    Attachment,
    EmailNotificationMeta,
    FileBuffer,
    NewDatasetCopyNotificationPayload,
    NewDatasetNotificationPayload,
    Notification,
    NotificationType,
    NrlDataFeatures,
    NrlSampleData,
    OrderNotificationMetaData,
    Payload,
    SampleCountSummary,
    SampleSet,
    SampleSheet
} from './../model/legacy.model';
import {
    createSampleCountSummary,
    fromStateShortToName
} from './sample-count.mapper';
import { fromUrgencyStringToEnum } from './urgency.mapper';

export type SubmissionResult = {
    // False when the NRLs received the order but the sender's own copy could
    // not be delivered. The submission still counts as successful - the data is
    // at the BfR - but the sender has to be told a different story.
    customerCopySent: boolean;
};

export type SampleSheetPDF = {
    buffer: Buffer;
    fileName: string;
    mime: string;
};

export class SubmissionAntiCorruptionLayer {
    private logger = getLogger();
    private readonly DEFAULT_FILE_NAME = 'Einsendebogen';
    private readonly SAMPLE_SHEET_FILE_NAME = 'Probenbegleitschein';
    private readonly IMPORTED_FILE_EXTENSION = '.xlsx';
    constructor(
        private notificationService: NotificationService,
        private jsonMarshalService: JSONMarshalService,
        private pdfCreatorService: PDFCreatorService,
        private nrlService: NRLService,
        private sampleSheetService: SampleSheetService,
        private catalogService: CatalogService
    ) {}

    async sendSamples(
        order: Order<SampleEntry<AnnotatedSampleDataEntry>[]>,
        submitter: Submitter
    ): Promise<SubmissionResult> {
        const applicantMetaData: ApplicantMetaData =
            this.createLegacyApplicationMetaData(submitter, order.comment);

        const sampleSet: SampleSet = this.createLegacySampleSet(order);
        const splitSampleSets = this.splitSampleSet(sampleSet);

        const nrlSampleSets = splitSampleSets.map(sampleSet =>
            this.createNRLSampleSet(sampleSet)
        );

        const nrlPayloads = await this.createPayloads(
            nrlSampleSets,
            sampleSheet =>
                this.jsonMarshalService.createExcel(sampleSheet, true)
        );

        // MPC-918: the NRL mail states how many samples it carries. Counted on
        // the untouched split sets - the NRL copies have duplicate texts such
        // as program_reason_text blanked, which ZoMo detection relies on.
        nrlPayloads.forEach((payload, index) => {
            payload.sampleSummary = createSampleCountSummary(
                splitSampleSets[index].samples
            );
        });

        let userPayloads: Payload[];
        switch (applicantMetaData.receiveAs) {
            case ReceiveAs.PDF:
                userPayloads = await this.createPayloads(
                    splitSampleSets,
                    sampleSheet => this.pdfCreatorService.createPDF(sampleSheet)
                );
                break;
            case ReceiveAs.EXCEL:
            default:
                userPayloads = await this.createPayloads(
                    splitSampleSets,
                    sampleSheet =>
                        this.jsonMarshalService.createExcel(sampleSheet)
                );
                break;
        }

        // Awaited and allowed to throw: a failure to reach the BfR has to abort
        // the submission so the caller can tell the user their data did not
        // arrive. The NRLs go first because the copy the sender receives is the
        // Probenbegleitschein they print and attach to their isolates - sending
        // that out for an order the NRLs never got would be misleading.
        await this.sendToNRLs(nrlPayloads, applicantMetaData);

        // Reported rather than thrown - see sendToUser. By the time we get here
        // the NRLs have the data, so the submission stands even if the sender's
        // own copy could not be delivered.
        const customerCopySent = await this.sendToUser(
            userPayloads,
            applicantMetaData
        );

        return { customerCopySent };
    }

    // MPC-926: the Probenbegleitschein offered for download in the order list.
    // Built exactly like the sender's e-mail copy - one sheet per NRL - but
    // joined into a single PDF so one click yields one file. Each NRL's sheet
    // keeps its own pages, so it can still be printed on its own. A one-NRL
    // order goes through the same step, which gives it its title.
    async createSampleSheetPDF(
        order: Order<SampleEntry<AnnotatedSampleDataEntry>[]>
    ): Promise<SampleSheetPDF> {
        const sampleSet = this.createLegacySampleSet(order);
        const payloads = await this.createPayloads(
            this.splitSampleSet(sampleSet),
            sampleSheet => this.pdfCreatorService.createPDF(sampleSheet)
        );

        // Named like the order in the portal's "Dateiname" column, so the user
        // recognises it: Einsendung.xlsx -> Einsendung.pdf. Also used as the
        // PDF's title, which the browser shows in the tab.
        const fileName = this.toSampleSheetFileName(sampleSet.meta.fileName);
        const merged = await this.pdfCreatorService.mergePDFs(
            payloads.map(payload => payload.buffer),
            fileName
        );
        return {
            buffer: merged.buffer,
            fileName,
            mime: merged.mimeType
        };
    }

    private toSampleSheetFileName(orderFileName: string | undefined): string {
        const baseName = (orderFileName ?? '')
            .trim()
            .replace(/\.(xlsx|xlsm|xls|json)$/i, '');
        return (baseName || this.SAMPLE_SHEET_FILE_NAME) + '.pdf';
    }

    private createLegacySampleSet(
        order: Order<SampleEntry<AnnotatedSampleDataEntry>[]>
    ): SampleSet {
        try {
            return {
                samples: order.sampleEntryCollection.map(entry => {
                    return Sample.create(
                        {
                            sample_id: entry.data.sample_id,
                            sample_id_avv: entry.data.sample_id_avv,
                            partial_sample_id: entry.data.partial_sample_id,
                            pathogen_avv: entry.data.pathogen_avv,
                            pathogen_text: entry.data.pathogen_text,
                            sequence_id: entry.data.sequence_id,
                            sequence_status: entry.data.sequence_status,
                            sampling_date: entry.data.sampling_date,
                            isolation_date: entry.data.isolation_date,
                            sampling_location_avv:
                                entry.data.sampling_location_avv,
                            sampling_location_zip:
                                entry.data.sampling_location_zip,
                            sampling_location_text:
                                entry.data.sampling_location_text,
                            animal_avv: entry.data.animal_avv,
                            matrix_avv: entry.data.matrix_avv,
                            animal_matrix_text: entry.data.animal_matrix_text,
                            additional_marks_avv:
                                entry.data.additional_marks_avv,
                            control_program_avv: entry.data.control_program_avv,
                            sampling_reason_avv: entry.data.sampling_reason_avv,
                            program_reason_text: entry.data.program_reason_text,
                            operations_mode_avv: entry.data.operations_mode_avv,
                            operations_mode_text:
                                entry.data.operations_mode_text,
                            vvvo: entry.data.vvvo,
                            program_avv: entry.data.program_avv,
                            comment: entry.data.comment
                        },
                        {
                            nrl: NRLId.create(entry.data.nrl).value,
                            urgency: fromUrgencyStringToEnum(
                                entry.data.urgency
                            ),
                            analysis: entry.data.analysis
                        },
                        entry.id.value
                    );
                }),
                meta: {
                    sender: {
                        instituteName: order.customer.contact.instituteName,
                        department: order.customer.contact.department || '',
                        street: order.customer.contact.street,
                        zipCity: order.customer.contact.zipCity,
                        contactPerson: order.customer.contact.contactPerson,
                        telephone: order.customer.contact.telephone,
                        email: order.customer.contact.email.value
                    },
                    fileName: order.submissionFormInfo?.fileName || '',
                    customerRefNumber: order.customer.customerRefNumber,
                    signatureDate: order.signatureDate,
                    version: order.submissionFormInfo?.version || ''
                }
            };
        } catch (error) {
            this.logger.error(
                'Unable to create legacy Sample Set: ' + error.msg
            );
            throw error;
        }
    }

    private createLegacyApplicationMetaData(
        submitter: Submitter,
        comment: string
    ): ApplicantMetaData {
        try {
            return {
                user: {
                    firstName: submitter.firstName
                        ? submitter.firstName.value
                        : '',
                    lastName: submitter.lastName
                        ? submitter.lastName.value
                        : '',
                    email: submitter.institute.props.email.value,
                    institution: {
                        stateShort: submitter.institute.stateShort.toString(),
                        name: submitter.institute.instituteName,
                        city: submitter.institute.city,
                        zip: submitter.institute.zip
                    },
                    getFullName: function (): string {
                        return this.firstName + ' ' + this.lastName;
                    }
                },
                comment,
                receiveAs: ReceiveAs.PDF
            };
        } catch (error) {
            this.logger.error(
                'Unable to create legacy ApplicationMetaData: ' + error.msg
            );
            throw error;
        }
    }

    private splitSampleSet(sampleSet: SampleSet): SampleSet[] {
        try {
            const splittedSampleSetMap = new Map<string, SampleSet>();
            sampleSet.samples.forEach(sample => {
                const nrl = sample.getNRL();
                let splittedSampleSet = splittedSampleSetMap.get(nrl);
                if (!splittedSampleSet) {
                    splittedSampleSet = {
                        samples: [],
                        meta: { ...sampleSet.meta }
                    };
                    splittedSampleSetMap.set(nrl, splittedSampleSet);
                }
                splittedSampleSet.samples.push(sample);
            });
            return Array.from(splittedSampleSetMap.values());
        } catch (error) {
            this.logger.error('Unable to split sample set: ' + error.msg);
            throw error;
        }
    }

    private async createPayloads(
        sampleSets: SampleSet[],
        creatorFunc: (sampleSheet: SampleSheet) => Promise<FileBuffer>
    ): Promise<Payload[]> {
        return Promise.all(
            sampleSets.map(async sampleSet =>
                this.createPayload(sampleSet, creatorFunc)
            )
        );
    }

    private async createPayload(
        sampleSet: SampleSet,
        creatorFunc: (sampleSheet: SampleSheet) => Promise<FileBuffer>
    ): Promise<Payload> {
        try {
            const sampleSheet =
                await this.sampleSheetService.fromSampleSetToSampleSheet(
                    sampleSet
                );

            const fileBuffer = await creatorFunc(sampleSheet);

            const nrl = sampleSet.samples[0].getNRL();
            const fileName = this.amendFileName(
                sampleSet.meta.fileName || this.DEFAULT_FILE_NAME,
                '_' + nrl + '_validated',
                fileBuffer.extension
            );

            return {
                buffer: fileBuffer.buffer,
                fileName: fileName,
                mime: fileBuffer.mimeType,
                nrl: nrl
            };
        } catch (error) {
            this.logger.error('Unable to create payload: ' + error.msg);
            throw error;
        }
    }

    private async sendToNRLs(
        payloads: Payload[],
        applicantMetaData: ApplicantMetaData
    ): Promise<void> {
        try {
            // Promise.all, not forEach(async): forEach discards the promises it
            // creates, so every rejection here used to be an unhandled one and
            // the submission reported success regardless.
            await Promise.all(
                payloads.map(async payload => {
                    const orderNotificationMetaData =
                        this.resolveOrderNotificationMetaData(
                            applicantMetaData,
                            payload.nrl
                        );

                    const newOrderNotification =
                        await this.createNewOrderNotification(
                            this.createNotificationAttachment(payload),
                            orderNotificationMetaData,
                            payload.sampleSummary
                        );

                    await this.notificationService.sendNotification(
                        newOrderNotification
                    );
                })
            );
        } catch (error) {
            this.logger.error(
                'Unable to send notification to NRL ' + error.msg
            );
            throw error;
        }
    }

    // Resolves to true when the sender received their copy, false when it could
    // not be delivered.
    private async sendToUser(
        payloads: Payload[],
        applicantMetaData: ApplicantMetaData
    ): Promise<boolean> {
        try {
            const attachments = payloads.map(file =>
                this.createNotificationAttachment(file)
            );

            const newOrderCopyNotification =
                await this.createNewOrderCopyNotification(
                    attachments,
                    applicantMetaData
                );

            await this.notificationService.sendNotification(
                newOrderCopyNotification
            );

            return true;
        } catch (error) {
            // Deliberately not rethrown. The NRLs already have the order at
            // this point, so failing the submission would roll back an order
            // the BfR has actually received, and the user would be told their
            // data never arrived when it did. The caller is told the copy is
            // missing instead, so it can flag the order and word the message to
            // the sender accordingly.
            this.logger.error(
                'Unable to send notification to User ' + error.msg
            );

            return false;
        }
    }

    private createNotificationAttachment(payload: Payload): Attachment {
        return {
            filename: payload.fileName,
            content: payload.buffer,
            contentType: payload.mime
        };
    }

    private resolveOrderNotificationMetaData(
        applicantMetaData: ApplicantMetaData,
        nrl: NRL_ID_VALUE
    ): OrderNotificationMetaData {
        return {
            ...applicantMetaData,
            recipient: {
                email: this.nrlService.getEmailForNRL(nrl).value,
                name: nrl.toString()
            }
        };
    }

    private async createNewOrderCopyNotification(
        datasets: Attachment[],
        applicantMetaData: ApplicantMetaData
    ): Promise<
        Notification<NewDatasetCopyNotificationPayload, EmailNotificationMeta>
    > {
        const fullName = applicantMetaData.user.getFullName();
        const appName = (await this.getAppName()) || '';
        return {
            type: NotificationType.NOTIFICATION_SENT,
            payload: {
                appName,
                name: fullName,
                comment: applicantMetaData.comment
            },
            meta: this.notificationService.createEmailNotificationMetaData(
                applicantMetaData.user.email,
                `Neuer Auftrag an das BfR`,
                [],
                datasets
            )
        };
    }

    private async getOverrideRecipient(metaDataEmail: string) {
        const config = await getServerConfig.execute();
        const overrideRecipient = config.jobRecipient;
        return overrideRecipient ? overrideRecipient.value : metaDataEmail;
    }

    private async getAppName() {
        const config = await getServerConfig.execute();
        return config.appName;
    }

    private async createNewOrderNotification(
        dataset: Attachment,
        orderNotificationMetaData: OrderNotificationMetaData,
        sampleSummary?: SampleCountSummary
    ): Promise<
        Notification<NewDatasetNotificationPayload, EmailNotificationMeta>
    > {
        const recipient = await this.getOverrideRecipient(
            orderNotificationMetaData.recipient.email
        );
        const appName = (await this.getAppName()) || '';
        return {
            type: NotificationType.REQUEST_JOB,

            payload: {
                appName,
                firstName: orderNotificationMetaData.user.firstName,
                lastName: orderNotificationMetaData.user.lastName,
                email: orderNotificationMetaData.user.email,
                institution: orderNotificationMetaData.user.institution,
                stateName: fromStateShortToName(
                    orderNotificationMetaData.user.institution.stateShort
                ),
                sampleSummary,
                comment: orderNotificationMetaData.comment
            },
            meta: this.notificationService.createEmailNotificationMetaData(
                recipient,
                `Neuer Auftrag von ${
                    orderNotificationMetaData.user.institution.city ||
                    '<unbekannt>'
                } an ${
                    orderNotificationMetaData.recipient.name || '<unbekannt>'
                }`,
                [],
                [dataset]
            )
        };
    }

    private amendFileName(
        originalFileName: string,
        fileNameAddon: string,
        fileExtension: string
    ): string {
        const entries: string[] = originalFileName.split(
            this.IMPORTED_FILE_EXTENSION
        );
        let fileName: string = '';
        if (entries.length > 0) {
            fileName += entries[0];
        }
        fileName += fileNameAddon + fileExtension;
        fileName = fileName.replace(' ', '_');
        return fileName;
    }

    private createNRLSampleSet(sampleSet: SampleSet): SampleSet {
        try {
            const nrlDataFeatures: NrlDataFeatures = {
                sampling_location_text_avv: {
                    catalog: 'avv313',
                    avvProperty: 'sampling_location_avv'
                },
                animal_text_avv: {
                    catalog: 'avv339',
                    avvProperty: 'animal_avv'
                },
                matrix_text_avv: {
                    catalog: 'avv319',
                    avvProperty: 'matrix_avv'
                },
                additional_marks_text_avv: {
                    catalog: 'avv337',
                    avvProperty: 'additional_marks_avv'
                },
                control_program_text_avv: {
                    catalog: 'avv322',
                    avvProperty: 'control_program_avv'
                },
                sampling_reason_text_avv: {
                    catalog: 'avv326',
                    avvProperty: 'sampling_reason_avv'
                },
                operations_mode_text_avv: {
                    catalog: 'avv303',
                    avvProperty: 'operations_mode_avv'
                },
                program_text_avv: {
                    catalog: 'avv328',
                    avvProperty: 'program_avv'
                }
            };

            sampleSet.samples.forEach(sample => {
                const nrlData: Partial<NrlSampleData> =
                    this.getNrlDataForSample(sample, nrlDataFeatures);

                this.expandSampleWithNrlData(sample, nrlData);
            });

            const nrlSampleSet: SampleSet = {
                meta: sampleSet.meta,
                samples: sampleSet.samples.map(sample => sample.clone())
            };

            nrlSampleSet.samples.forEach(sample => {
                this.replaceEmptySampleIDWithSampleIDAVV(sample);
                this.moveAVV313Data(sample);
                this.removeGeneratedTiereMatrixText(sample);
                this.removeSampleDataDuplicates(sample);
            });

            return nrlSampleSet;
        } catch (error) {
            this.logger.error('Unable to create NRL sample set: ' + error.msg);
            throw error;
        }
    }

    private getNrlDataForSample(
        sample: Sample,
        nrlDataFeatures: NrlDataFeatures
    ): Partial<NrlSampleData> {
        try {
            const nrlSampleData: Partial<NrlSampleData> = {};
            const samplingDateValue = sample
                .getEntryFor('sampling_date')
                .value.trim();

            for (const props in nrlDataFeatures) {
                const nrlDataFeatureProperties = nrlDataFeatures[props];

                const catalog = this.catalogService.getAVVCatalog(
                    nrlDataFeatureProperties.catalog,
                    samplingDateValue
                );

                const avvProperty = nrlDataFeatureProperties.avvProperty;
                const textValue = catalog.getTextWithAVVKode(
                    sample.getAnnotatedData()[avvProperty].value
                );

                nrlSampleData[props] = {
                    value: textValue,
                    errors: [],
                    correctionOffer: []
                };
            }
            return nrlSampleData as NrlSampleData;
        } catch (error) {
            this.logger.error('Unable to get NRL data for Sample ' + error.msg);
            throw error;
        }
    }

    private expandSampleWithNrlData(
        sample: Sample,
        nrlData: Partial<NrlSampleData>
    ) {
        const errorSampleDataEntry: AnnotatedSampleDataEntry = {
            value: '',
            errors: [],
            correctionOffer: []
        };
        const annotatedData: Partial<NrlSampleData> = sample.getAnnotatedData();
        for (const props in nrlData) {
            annotatedData[props] = nrlData[props]
                ? nrlData[props]
                : errorSampleDataEntry;
        }
    }

    private replaceEmptySampleIDWithSampleIDAVV(sample: Sample) {
        const sampleData = sample.getAnnotatedData();
        const sampleID = sampleData.sample_id.value;
        const sampleIDAVV = sampleData.sample_id_avv.value;
        if (!sampleID && sampleIDAVV) {
            sampleData.sample_id.value = sampleIDAVV;
            sampleData.sample_id.oldValue = '';
        }
    }

    private moveAVV313Data(sample: Sample) {
        const sampleData = sample.getAnnotatedData();
        const sampleZip = sampleData.sampling_location_zip.nrlData;
        const sampleCity = sampleData.sampling_location_text.nrlData;

        if (sampleZip !== undefined && sampleCity !== undefined) {
            sampleData.sampling_location_zip.value = sampleZip;
            sampleData.sampling_location_text.value = sampleCity;
            delete sampleData.sampling_location_zip.nrlData;
            delete sampleData.sampling_location_text.nrlData;
        }
    }

    private removeGeneratedTiereMatrixText(sample: Sample) {
        const sampleData = sample.getAnnotatedData();
        const tierMatrixTextOldValue = sampleData.animal_matrix_text.oldValue;

        if (tierMatrixTextOldValue === '') {
            sampleData.animal_matrix_text.value = '';
        }
    }

    private removeSampleDataDuplicates(sample: Sample) {
        const sampleData = sample.getAnnotatedData() as NrlSampleData;

        this.removeSimpleDuplicates(
            sampleData.pathogen_avv,
            sampleData.pathogen_text
        );
        this.removeSimpleDuplicates(
            sampleData.sampling_location_text_avv,
            sampleData.sampling_location_text
        );
        this.removeSimpleDuplicates(
            sampleData.operations_mode_text_avv,
            sampleData.operations_mode_text
        );
        this.removeComplexDuplicates(
            sampleData.animal_text_avv,
            sampleData.matrix_text_avv,
            sampleData.animal_matrix_text
        );
        this.removeComplexDuplicates(
            sampleData.control_program_text_avv,
            sampleData.sampling_reason_text_avv,
            sampleData.program_reason_text
        );
    }

    private removeSimpleDuplicates(
        sampleDataEntry1: AnnotatedSampleDataEntry,
        sampleDataEntryToRemove: AnnotatedSampleDataEntry
    ) {
        if (
            sampleDataEntry1.value.trim() ===
            sampleDataEntryToRemove.value.trim()
        ) {
            sampleDataEntryToRemove.value = '';
        }
    }

    private removeComplexDuplicates(
        sampleDataEntry1: AnnotatedSampleDataEntry,
        sampleDataEntry2: AnnotatedSampleDataEntry,
        sampleDataEntryToRemove: AnnotatedSampleDataEntry
    ) {
        const entry1Text = sampleDataEntry1.value.trim();
        const entry2Text = sampleDataEntry2.value.trim();
        const entryToRemoveText = sampleDataEntryToRemove.value.trim();

        const newText = entryToRemoveText
            .replace(entry1Text, '')
            .replace(entry2Text, '')
            .trim();

        sampleDataEntryToRemove.value = newText;
    }
}
