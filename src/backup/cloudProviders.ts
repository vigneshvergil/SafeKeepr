import { fetch as expoFetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';
import { utf8ToBytes } from '@noble/hashes/utils.js';

export type CloudBackupFile = {
  id: string;
  name: string;
  modifiedAt?: string;
};

const GOOGLE_DRIVE_REQUEST_TIMEOUT_MS = 120_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function concatenateBytes(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

async function assertResponse(response: Response, provider: string): Promise<void> {
  if (!response.ok) {
    throw new Error(`${provider} request failed (${response.status}).`);
  }
}

async function fetchGoogleDrive(
  url: string,
  options?: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    GOOGLE_DRIVE_REQUEST_TIMEOUT_MS,
  );
  try {
    return await expoFetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(
        'Google Drive request timed out. Check your connection and try again.',
      );
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function listGoogleDriveBackups(
  accessToken: string,
): Promise<CloudBackupFile[]> {
  const query = encodeURIComponent(
    "name contains 'safekeep-backup-' and trashed = false",
  );
  const response = await fetchGoogleDrive(
    `https://www.googleapis.com/drive/v3/files?q=${query}&spaces=drive&pageSize=1000&orderBy=createdTime%20desc&fields=files(id,name,modifiedTime)`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  await assertResponse(response, 'Google Drive');
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !Array.isArray(payload.files)) {
    throw new Error('Google Drive returned an invalid backup list.');
  }
  return payload.files.flatMap((item): CloudBackupFile[] => {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      !item.name.endsWith('.csv.enc')
    ) {
      return [];
    }
    return [{
      id: item.id,
      name: item.name,
      modifiedAt: typeof item.modifiedTime === 'string' ? item.modifiedTime : undefined,
    }];
  });
}

export async function uploadGoogleDriveBackup(
  accessToken: string,
  name: string,
  bytes: Uint8Array,
): Promise<void> {
  const boundary = `safekeep_${Date.now().toString(16)}`;
  const metadata = JSON.stringify({
    name,
    mimeType: 'application/octet-stream',
  });
  const header = utf8ToBytes(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
  );
  const footer = utf8ToBytes(`\r\n--${boundary}--`);
  const bodyFile = new File(Paths.cache, `${boundary}.multipart`);
  bodyFile.create({ overwrite: true });
  try {
    await bodyFile.write(concatenateBytes(header, bytes, footer));
    const response = await fetchGoogleDrive(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: bodyFile,
      },
    );
    await assertResponse(response, 'Google Drive');
  } finally {
    if (bodyFile.exists) bodyFile.delete();
  }
}

export async function downloadGoogleDriveBackup(
  accessToken: string,
  fileId: string,
): Promise<Uint8Array> {
  const response = await fetchGoogleDrive(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  await assertResponse(response, 'Google Drive');
  return new Uint8Array(await response.arrayBuffer());
}
