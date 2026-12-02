import type { FileKind } from "./types";

const DOC_EXT = /\.(pdf|docx?|xlsx?|pptx?|txt|rtf|odt|ods|odp|csv|epub|md)$/i;
const VIDEO_EXT = /\.(mp4|mkv|mov|avi|webm|m4v|wmv|flv|mpg|mpeg|3gp)$/i;
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|tiff?|heic|svg|raw|cr2|nef|psd)$/i;
const AUDIO_EXT = /\.(mp3|wav|flac|aac|m4a|ogg|opus|wma)$/i;

export function fileKind(mimeType: string, name: string): FileKind {
  if (mimeType.startsWith("video/") || VIDEO_EXT.test(name)) return "video";
  if (mimeType.startsWith("image/") || IMAGE_EXT.test(name)) return "image";
  if (mimeType.startsWith("audio/") || AUDIO_EXT.test(name)) return "audio";
  if (
    mimeType === "application/pdf" ||
    mimeType.startsWith("text/") ||
    mimeType.includes("officedocument") ||
    mimeType.includes("msword") ||
    mimeType.includes("ms-excel") ||
    mimeType.includes("ms-powerpoint") ||
    mimeType.startsWith("application/vnd.google-apps.") ||
    DOC_EXT.test(name)
  ) {
    return "doc";
  }
  return "other";
}
