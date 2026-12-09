import { Email, EntityId } from '../../../shared/domain/valueObjects';
import { UseCase } from '../../../shared/use-cases';
import { AnnotatedSampleDataEntry, Order, SampleEntry } from '../../domain';
import { OrderDTO, SampleDataDTO, SampleDTO, SampleMetaDTO } from '../../dto';
import { SampleSetMetaDTO } from '../../dto/submission.dto';
import {
    orderRepository,
    OrderRepository,
    sampleRepository,
    SampleRepository,
    userRepository,
    UserRepository
} from '../../infrastructure/repository';
import { antiCorruptionLayers } from '../../legacy';
import { SampleSheetPDF } from '../../legacy/anti-corruption/submission.anti-corruption-layer';
import { SampleEntryDTOMapper } from '../../mappers';
import { OrderDTOMapper } from '../../mappers/order-dto.mapper';
import {
    OrderAccessForbiddenError,
    OrderNotFoundError
} from '../get-samples-with-results/get-samples-with-results.error';

type CreateSampleSheetPDFInput = {
    orderId: string;
    userEmail: string;
};

export type SampleSheetPDFCreator = (
    order: Order<SampleEntry<AnnotatedSampleDataEntry>[]>
) => Promise<SampleSheetPDF>;

/**
 * MPC-926: recreates the Probenbegleitschein of a stored order so the sender
 * can download it from the order list. Nothing of the original PDF is stored;
 * it is rebuilt from the saved order and samples through the same code path
 * that produced the e-mail copy.
 */
export class CreateSampleSheetPDFUseCase
    implements UseCase<CreateSampleSheetPDFInput, Promise<SampleSheetPDF>>
{
    constructor(
        private orderRepo: OrderRepository,
        private sampleRepo: SampleRepository,
        private userRepo: UserRepository,
        private createPDF: SampleSheetPDFCreator
    ) {}

    async execute({
        orderId,
        userEmail
    }: CreateSampleSheetPDFInput): Promise<SampleSheetPDF> {
        const email = await Email.create({ value: userEmail });
        const userId: EntityId = await this.userRepo.getIdForEmail(email);
        const id = EntityId.create({ value: orderId });

        const orderObject = await this.orderRepo.findById(id);
        if (!orderObject) {
            throw new OrderNotFoundError(
                `Order not found. id=${orderId}`,
                null
            );
        }
        if (orderObject.get('user')?.id !== userId.value) {
            throw new OrderAccessForbiddenError(
                `Order does not belong to the requesting user. id=${orderId}`,
                null
            );
        }

        const sampleObjects = await this.sampleRepo.findByOrder(id);

        const orderDTO: OrderDTO = {
            sampleSet: {
                meta: this.parseJSON<SampleSetMetaDTO>(orderObject.get('meta')),
                samples: sampleObjects.map(
                    (sample): SampleDTO => ({
                        sampleData: this.parseJSON<SampleDataDTO>(
                            sample.get('sampleData')
                        ),
                        sampleMeta: this.parseJSON<SampleMetaDTO>(
                            sample.get('sampleMeta')
                        )
                    })
                )
            }
        };

        const order = await OrderDTOMapper.fromDTO(
            orderDTO,
            '',
            (samples: SampleDTO[]) =>
                samples.map(sample =>
                    SampleEntryDTOMapper.fromDTO(sample, entry => ({
                        value: entry.value,
                        errors: [],
                        correctionOffer: [],
                        oldValue: entry.oldValue
                    }))
                )
        );

        return this.createPDF(order);
    }

    private parseJSON<T>(raw: unknown): T {
        if (typeof raw !== 'string' || raw.length === 0) {
            throw new Error('Stored order data is missing or not a string');
        }
        return JSON.parse(raw) as T;
    }
}

const createSampleSheetPDF = new CreateSampleSheetPDFUseCase(
    orderRepository,
    sampleRepository,
    userRepository,
    async order => {
        const { submissionAntiCorruptionLayer } = await antiCorruptionLayers;
        return submissionAntiCorruptionLayer.createSampleSheetPDF(order);
    }
);

export { createSampleSheetPDF };
