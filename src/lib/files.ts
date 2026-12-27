import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

/** The folder the person chose for AXON's files. Android asks once, then remembers. */
const FOLDER_KEY = 'axon.files.folder.v1';

export interface FileData {
  name: string;
  mime: 'application/pdf' | 'application/json';
  data: string;
  encoding: 'utf8' | 'base64';
}

export async function hasFolder(): Promise<boolean> {
  return !!(await AsyncStorage.getItem(FOLDER_KEY).catch(() => null));
}

/** Android's own folder chooser. Returns false when the person backs out. */
export async function chooseFolder(): Promise<boolean> {
  const res = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!res.granted) return false;
  await AsyncStorage.setItem(FOLDER_KEY, res.directoryUri);
  return true;
}

/** Writes into the chosen folder. False when there is none, or it can no longer be written to. */
export async function writeToFolder(f: FileData): Promise<boolean> {
  const dir = await AsyncStorage.getItem(FOLDER_KEY).catch(() => null);
  if (!dir) return false;
  try {
    const uri = await FileSystem.StorageAccessFramework.createFileAsync(dir, f.name.replace(/\.(pdf|json)$/, ''), f.mime);
    await FileSystem.writeAsStringAsync(uri, f.data, { encoding: f.encoding });
    return true;
  } catch {
    // the folder was deleted or the permission taken away: ask again next time
    await AsyncStorage.removeItem(FOLDER_KEY).catch(() => undefined);
    return false;
  }
}

/** Keeps a copy inside AXON itself, which needs no permission. Returns where it is. */
export async function keepInApp(f: FileData): Promise<string> {
  const uri = `${FileSystem.documentDirectory}${f.name}`;
  await FileSystem.writeAsStringAsync(uri, f.data, { encoding: f.encoding });
  return uri;
}

/**
 * Puts a file where the person can find it. On Android that is the folder they choose (asked the
 * first time); if they will not choose one, the share sheet opens so they can still keep it.
 */
export async function saveToPhone(f: FileData): Promise<'folder' | 'shared'> {
  if (Platform.OS === 'android') {
    if (await writeToFolder(f)) return 'folder';
    if ((await chooseFolder()) && (await writeToFolder(f))) return 'folder';
  }
  const uri = await keepInApp(f);
  await Sharing.shareAsync(uri, { mimeType: f.mime, dialogTitle: f.name });
  return 'shared';
}

export async function htmlToPdf(html: string, size?: { width: number; height: number }): Promise<string> {
  const { uri } = await Print.printToFileAsync({ html, ...size });
  return FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
}

export const print = (html: string): Promise<void> => Print.printAsync({ html });
