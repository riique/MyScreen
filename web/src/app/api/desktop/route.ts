import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * O que o servidor exige do app de Windows. `minVersion` vem de
 * `DESKTOP_MIN_VERSION` (x.y.z) no `.env`; sem ela, nenhuma versao e barrada.
 * O app abaixo do minimo mostra o aviso na Inicio e nao entra em salas.
 */
export async function GET() {
  const raw = process.env.DESKTOP_MIN_VERSION?.trim() ?? "";
  return NextResponse.json({ minVersion: /^\d+\.\d+\.\d+$/.test(raw) ? raw : null });
}
