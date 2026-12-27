/** Stand-ins for the camera, the file system, the printer and the share sheet. */
export const phone = {
  files: new Map<string, string>(),
  folderAllowed: true,
  printed: [] as string[],
  shared: [] as string[],
  camera: true,
  /** how many camera views are on screen or behind it right now */
  cameras: 0,
  scan: null as null | ((e: { data: string }) => void),
};

export function resetFiles() {
  phone.files.clear();
  phone.folderAllowed = true;
  phone.printed = [];
  phone.shared = [];
  phone.camera = true;
  phone.cameras = 0;
  phone.scan = null;
}

export const fileSystemModule = {
  documentDirectory: 'file:///app/',
  EncodingType: { UTF8: 'utf8', Base64: 'base64' },
  writeAsStringAsync: async (uri: string, data: string) => void phone.files.set(uri, data),
  readAsStringAsync: async (uri: string) => phone.files.get(uri) ?? '',
  StorageAccessFramework: {
    requestDirectoryPermissionsAsync: async () =>
      phone.folderAllowed ? { granted: true, directoryUri: 'content://folder' } : { granted: false },
    createFileAsync: async (dir: string, name: string) => `${dir}/${name}`,
  },
};

export const printModule = {
  printToFileAsync: async ({ html }: { html: string }) => {
    phone.files.set('file:///print.pdf', html);
    return { uri: 'file:///print.pdf' };
  },
  printAsync: async ({ html }: { html: string }) => void phone.printed.push(html),
};

export const sharingModule = { shareAsync: async (uri: string) => void phone.shared.push(uri) };

export const cameraModule = {
  CameraView: (props: { onBarcodeScanned: (e: { data: string }) => void }) => {
    phone.scan = props.onBarcodeScanned;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('react') as typeof import('react')).useEffect(() => {
      phone.cameras += 1;
      return () => void (phone.cameras -= 1);
    }, []);
    return null;
  },
  useCameraPermissions: () => [{ granted: phone.camera }, async () => ({ granted: true })],
};
