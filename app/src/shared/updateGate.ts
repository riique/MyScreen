import type { UpdateStatus } from "./ipc";
import { compareVersions } from "./room";

/**
 * O app exige estar na versão mais nova antes de entrar em qualquer sala:
 * tanto quando o servidor pede uma versão mínima quanto assim que uma
 * atualização é encontrada pelo atualizador.
 */
export function isUpdateRequired(
  status: UpdateStatus,
  version: string,
  minVersion: string | null,
): boolean {
  if (status.state === "available" || status.state === "downloading" || status.state === "ready") {
    return true;
  }
  return Boolean(minVersion && version && compareVersions(version, minVersion) < 0);
}
