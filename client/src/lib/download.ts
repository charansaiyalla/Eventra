import { apiClient } from './api/api-client';

/**
 * Downloads an authenticated binary response (e.g. a ticket PDF) and hands it
 * to the browser as a file. The object URL is revoked right after the click.
 */
export async function downloadAuthenticated(url: string, filename: string): Promise<void> {
  const response = await apiClient.get<Blob>(url, { responseType: 'blob' });
  const href = URL.createObjectURL(response.data);
  try {
    const link = document.createElement('a');
    link.href = href;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(href), 1_000);
  }
}
