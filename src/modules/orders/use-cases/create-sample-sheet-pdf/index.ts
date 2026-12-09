import {
    CreateSampleSheetPDFRequestValidation,
    createSampleSheetPDFController
} from './create-sample-sheet-pdf.controller';
export { CreateSampleSheetPDFUseCase } from './create-sample-sheet-pdf.use-case';
export const FUNCTION_KEY = 'createSampleSheetPdf';
Parse.Cloud.define(
    FUNCTION_KEY,
    createSampleSheetPDFController,
    CreateSampleSheetPDFRequestValidation
);
