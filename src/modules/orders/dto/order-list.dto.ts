export interface OrderEntryDTO {
    id: string;
    createdAt: Date;
    sampleCount: number;
    version: string;
    fileName: string;
    nrls: string[];
    pathogens: string[];
    sampleIds: string[];
    sampleIdsAVV: string[];
    results: string;
    // When BfR results last arrived for a sample of this order; null while
    // no results have arrived yet.
    lastResultsReceived: Date | null;
}

export interface OrderCollectionDTO {
    orders: OrderEntryDTO[];
}

export interface OrderDeletionResultDTO {
    deletedOrderCount: number;
}
