import { apiFetch, apiRequest, apiUpload } from './http';
import type { UploadProgress } from './http';

export interface DatasetRecord {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  documentCount: number;
  workflowRefCount?: number;
  workflowReferences?: Array<{ id: string; name: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentRecord {
  id: string;
  datasetId: string;
  name: string;
  mimeType: string | null;
  fileSize: number;
  checksum: string | null;
  status: string;
  statusDescription: string;
  errorCode: string | null;
  errorMessage: string | null;
  indexStatus: string;
  latestIndex: DocumentIndexRecord | null;
  canStartIndex: boolean;
  createdAt: string;
  updatedAt: string;
  downloadable: boolean;
  canRetryUpload: boolean;
  canRetryDelete: boolean;
}

export interface DocumentIndexRecord {
  id: string;
  version: number;
  status: string;
  provider: string;
  model: string;
  dimension: number;
  embeddingVersion: string;
  chunkSize: number;
  chunkOverlap: number;
  chunkCount: number;
  extractedCharacters: number;
  pageCount: number | null;
  errorStage: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface DocumentChunkRecord {
  id: string;
  chunkIndex: number;
  text: string;
  charCount: number;
  pageNumber: number | null;
  sourceStart: number;
  sourceEnd: number;
  contentHash: string;
}

export interface DocumentChunkPage extends DatasetPage<DocumentChunkRecord> {
  index: DocumentIndexRecord;
}

export interface DatasetSearchResult {
  documentId: string;
  documentName: string;
  chunkId: string;
  chunkIndex: number;
  text: string;
  charCount: number;
  pageNumber: number | null;
  sourceStart: number;
  sourceEnd: number;
  indexVersionId: string;
  indexVersion: number;
  similarityScore: number;
}

export interface DatasetSearchResponse {
  provider: string;
  model: string;
  dimension: number;
  embeddingVersion: string;
  topK: number;
  notice: string;
  searchMode: string;
  items: DatasetSearchResult[];
}

export interface DatasetPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface UploadPolicy {
  maxFileSizeBytes: number;
  acceptedExtensions: string[];
  processingNote: string;
}

const root = (workspaceId: string) => `/workspaces/${encodeURIComponent(workspaceId)}`;

export function listDatasets(workspaceId: string, page = 1) {
  return apiRequest<DatasetPage<DatasetRecord>>(
    `${root(workspaceId)}/datasets?page=${page}&pageSize=50`,
  );
}

export function getDataset(workspaceId: string, datasetId: string) {
  return apiRequest<DatasetRecord>(
    `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}`,
  );
}

export function getUploadPolicy(workspaceId: string, datasetId: string) {
  return apiRequest<UploadPolicy>(
    `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}/upload-policy`,
  );
}

export function createDataset(workspaceId: string, name: string, description: string) {
  return apiRequest<DatasetRecord>(`${root(workspaceId)}/datasets`, {
    method: 'POST',
    body: JSON.stringify({ name, description }),
  });
}

export function listDocuments(workspaceId: string, datasetId: string, page = 1) {
  return apiRequest<DatasetPage<DocumentRecord>>(
    `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}/documents?page=${page}&pageSize=100`,
  );
}

export function startDocumentIndex(
  workspaceId: string,
  datasetId: string,
  documentId: string,
  options: { chunkSize?: number; chunkOverlap?: number } = {},
) {
  return apiRequest<DocumentIndexRecord>(
    `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}/documents/${encodeURIComponent(documentId)}/index`,
    { method: 'POST', body: JSON.stringify(options) },
  );
}

export function listDocumentChunks(
  workspaceId: string,
  datasetId: string,
  documentId: string,
  page = 1,
  indexVersionId?: string,
) {
  const version = indexVersionId ? `&indexVersionId=${encodeURIComponent(indexVersionId)}` : '';
  return apiRequest<DocumentChunkPage>(
    `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}/documents/${encodeURIComponent(documentId)}/chunks?page=${page}&pageSize=20${version}`,
  );
}

export function searchDataset(
  workspaceId: string,
  datasetId: string,
  query: string,
  topK = 5,
  documentIds?: string[],
) {
  return apiRequest<DatasetSearchResponse>(
    `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}/search`,
    {
      method: 'POST',
      body: JSON.stringify({ query, topK, ...(documentIds ? { documentIds } : {}) }),
    },
  );
}

export function uploadDocument(
  workspaceId: string,
  datasetId: string,
  file: File,
  key: string,
  progress: (state: UploadProgress) => void,
  retryDocumentId?: string,
) {
  const form = new FormData();
  form.append('file', file, file.name);
  const endpoint = retryDocumentId
    ? `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}/documents/${encodeURIComponent(retryDocumentId)}/retry`
    : `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}/documents`;
  return apiUpload<DocumentRecord>(endpoint, form, key, progress);
}

export async function downloadDocument(workspaceId: string, datasetId: string, documentId: string) {
  const response = await apiFetch(
    `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}/documents/${encodeURIComponent(documentId)}/download`,
    { headers: { Accept: '*/*' } },
  );
  return {
    blob: await response.blob(),
    filename: parseFilename(response.headers.get('Content-Disposition')),
  };
}

export function deleteDocument(workspaceId: string, datasetId: string, documentId: string) {
  return apiRequest<void>(
    `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}/documents/${encodeURIComponent(documentId)}`,
    { method: 'DELETE' },
  );
}

export function deleteDataset(workspaceId: string, datasetId: string) {
  return apiRequest<{ id: string; name: string; deletedAt: string }>(
    `${root(workspaceId)}/datasets/${encodeURIComponent(datasetId)}`,
    { method: 'DELETE' },
  );
}

function parseFilename(value: string | null): string {
  const encoded = value?.match(/filename\*=UTF-8''([^;]+)/iu)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      // Use the ASCII fallback.
    }
  }
  return value?.match(/filename="([^"]*)"/iu)?.[1] ?? 'download';
}
