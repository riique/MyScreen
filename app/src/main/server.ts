import { app, net } from "electron";
import { createServerApi } from "../shared/serverApi";
import { getSettings } from "./settings";

/** O servidor MyScreen pela rede do Electron. A URL dele mora só nas configurações. */
export const {
  createRoom,
  getRoom,
  token,
  desktopInfo,
  listSounds,
  fetchSound,
  uploadSound,
  renameSound,
  deleteSound,
  chatHistory,
  chatUploadFile,
  chatAppend,
  chatDelete,
  chatArchive,
  chatArchives,
  chatArchiveMessages,
  chatFile,
} = createServerApi({
  fetch: (url, init) => net.fetch(url, init),
  serverUrl: () => getSettings().serverUrl,
  userAgent: () => `MyScreenDesktop/${app.getVersion()}`,
});
