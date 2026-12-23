/**
 * Este build é o do app de Android? Decidido na compilação (`vite.mobile`), para
 * o app de Windows não carregar o que é só do celular, e vice-versa.
 */
export const MOBILE = import.meta.env.MODE === "mobile";

/** Como a interface chama a máquina da pessoa. */
export const THIS_DEVICE = MOBILE ? "aparelho" : "computador";
/** O sistema, nas mensagens de permissão. */
export const SYSTEM_NAME = MOBILE ? "Android" : "Windows";
/** De onde sai o som que vai junto da tela. */
export const SYSTEM_SOUND = MOBILE ? "som do aparelho" : "som do PC";
/** Quem instala é o Android, com a confirmação dele; no Windows o app se reabre sozinho. */
export const INSTALL_LABEL = MOBILE ? "Instalar" : "Reiniciar e atualizar";
