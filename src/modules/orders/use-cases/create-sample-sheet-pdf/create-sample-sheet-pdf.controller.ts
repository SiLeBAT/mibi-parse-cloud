import { loggedController } from '../../../shared/core/controller';
import { EmailValidationError } from '../../../shared/domain/valueObjects/email-validation.error';
import { HTTPRequest } from '../../../shared/infrastructure/request';
import { SERVER_ERROR_CODE } from '../../domain/enums';
import {
    OrderAccessForbiddenError,
    OrderNotFoundError
} from '../get-samples-with-results/get-samples-with-results.error';
import { CreateSampleSheetPDFError } from './create-sample-sheet-pdf.error';
import { createSampleSheetPDF } from './create-sample-sheet-pdf.use-case';

type CreateSampleSheetPDFRequestParameters = {
    readonly orderId: string;
    readonly userEmail: string;
};

type CreateSampleSheetPDFRequest =
    HTTPRequest<CreateSampleSheetPDFRequestParameters>;

// Same shape as the marshallSampleData response: the file travels base64
// encoded inside the JSON answer of the cloud function.
export type SampleSheetPDFDTO = {
    fileName: string;
    type: string;
    data: string;
};

type ErrorDTO = {
    code: number;
    message: string;
};

const createSampleSheetPDFController = loggedController(
    async (
        request: CreateSampleSheetPDFRequest
    ): Promise<SampleSheetPDFDTO | ErrorDTO> => {
        try {
            const pdf = await createSampleSheetPDF.execute({
                orderId: request.params.orderId,
                userEmail: request.params.userEmail
            });
            return {
                fileName: pdf.fileName,
                type: pdf.mime,
                data: pdf.buffer.toString('base64')
            };
        } catch (error) {
            if (error instanceof EmailValidationError) {
                return {
                    code: SERVER_ERROR_CODE.INVALID_EMAIL,
                    message: error.message
                };
            }

            if (error instanceof OrderNotFoundError) {
                return {
                    code: SERVER_ERROR_CODE.ORDER_NOT_FOUND,
                    message: error.message
                };
            }

            if (error instanceof OrderAccessForbiddenError) {
                return {
                    code: SERVER_ERROR_CODE.ORDER_ACCESS_FORBIDDEN,
                    message: error.message
                };
            }

            throw new CreateSampleSheetPDFError(
                'Unable to create sample sheet PDF',
                error
            );
        }
    }
);

const CreateSampleSheetPDFRequestValidation = {
    fields: {
        orderId: {
            required: true,
            type: String,
            error: 'orderId is a required field'
        },
        userEmail: {
            required: true,
            type: String,
            error: 'userEmail is a required field'
        }
    }
};

export {
    createSampleSheetPDFController,
    CreateSampleSheetPDFRequestValidation
};
