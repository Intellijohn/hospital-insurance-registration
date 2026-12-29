import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob'

/** Where accepted PDFs wait until submission, when the patient's MEDISEP ID (their folder) is known. */
export const PENDING_PDF_PREFIX = 'pending-intake/'

let container: ContainerClient | null = null

// Uses the existing storage account and container from .env; the app never creates or changes containers.
function getContainer(): ContainerClient {
  if (!container) {
    const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING
    const containerName = process.env.AZURE_STORAGE_CONTAINER
    if (!connectionString) throw new Error('AZURE_STORAGE_CONNECTION_STRING is not set')
    if (!containerName) throw new Error('AZURE_STORAGE_CONTAINER is not set')
    container = BlobServiceClient.fromConnectionString(connectionString).getContainerClient(containerName)
  }
  return container
}

/** Uploads (or replaces) a PDF and returns where it was stored. */
export async function uploadPdf(blobName: string, pdf: Buffer): Promise<{ container: string; blobName: string }> {
  const target = getContainer()
  await target.getBlockBlobClient(blobName).uploadData(pdf, {
    blobHTTPHeaders: { blobContentType: 'application/pdf' },
  })
  return { container: target.containerName, blobName }
}

/** Copies a stored PDF to a new name (PDFs are capped at 25MB, so it simply passes through memory). */
export async function copyPdf(fromBlobName: string, toBlobName: string): Promise<void> {
  const pdf = await getContainer().getBlockBlobClient(fromBlobName).downloadToBuffer()
  await uploadPdf(toBlobName, pdf)
}

/** Opens a stored PDF for reading, or null when there is no such blob. */
export async function openPdf(blobName: string): Promise<{ content: NodeJS.ReadableStream; byteSize?: number } | null> {
  try {
    const response = await getContainer().getBlockBlobClient(blobName).download()
    if (!response.readableStreamBody) throw new Error('storage returned no content')
    return { content: response.readableStreamBody, byteSize: response.contentLength }
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 404) return null
    throw error
  }
}

export async function deletePdf(blobName: string): Promise<void> {
  await getContainer().getBlockBlobClient(blobName).deleteIfExists()
}
