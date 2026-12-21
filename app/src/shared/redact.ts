/** Tira segredos de uma linha antes de ela ir para o arquivo de log. */
export function redact(line: string): string {
  return line
    .replace(/eyJ[\w-]{8,}\.[\w-]+\.[\w-]*/g, "<token>")
    .replace(/((?:access_token|token|password|proof|authorization)["']?\s*[=:]\s*["']?(?:bearer\s+)?)[^\s&"',}]+/gi, "$1<oculto>");
}
