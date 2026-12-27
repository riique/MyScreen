import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { BCRYPT_MAX_BYTES, exceedsBcryptLimit, hashPassword } from "@/lib/auth";
import { generateRoomId } from "@/lib/utils";
import { enforceRateLimit } from "@/lib/rate-limit";
import { HttpError, readJsonObject, str, withErrorHandling } from "@/lib/validate";

const CUSTOM_ID_PATTERN = /^[a-zA-Z0-9-]+$/;

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  );
}

async function handleCreate(req: Request): Promise<NextResponse> {
  enforceRateLimit(req, "rooms-create", 20, 60 * 60_000);

  const body = await readJsonObject(req);

  const title = str(body, "title", { max: 120 });

  // `hashPassword` (bcrypt custo 12) roda por requisicao: um payload sem teto
  // de tamanho vira DoS de CPU, nao so de banda. Nao apara espacos da senha
  // para manter consistencia exata com `/api/livekit/token`, mas rejeita senha
  // composta apenas de espacos.
  const rawPassword = typeof body.password === "string" ? body.password : "";
  if (rawPassword.length > 0 && rawPassword.trim().length === 0) {
    throw new HttpError(400, "A senha não pode conter apenas espaços.", "password");
  }
  if (exceedsBcryptLimit(rawPassword)) {
    return NextResponse.json(
      { error: `A senha deve ter no máximo ${BCRYPT_MAX_BYTES} bytes.` },
      { status: 400 }
    );
  }
  const hasPassword = rawPassword.length > 0;

  const wantsCustomId = typeof body.customId === "string" && body.customId.trim().length > 0;
  const customId = wantsCustomId
    ? str(body, "customId", { max: 32, pattern: CUSTOM_ID_PATTERN }).toLowerCase()
    : undefined;

  if (customId) {
    const existing = await prisma.room.findUnique({ where: { id: customId } });
    if (existing) {
      return NextResponse.json(
        { error: "Este ID de sala já está em uso. Escolha outro." },
        { status: 409 }
      );
    }
  }

  const passwordHash = hasPassword ? await hashPassword(rawPassword) : null;

  if (customId) {
    try {
      const room = await prisma.room.create({
        data: {
          id: customId,
          title,
          passwordHash,
          isLocked: hasPassword,
        },
      });
      return NextResponse.json({
        success: true,
        room: {
          id: room.id,
          title: room.title,
          isLocked: room.isLocked,
          createdAt: room.createdAt,
        },
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return NextResponse.json(
          { error: "Este ID de sala já está em uso. Escolha outro." },
          { status: 409 }
        );
      }
      throw err;
    }
  }

  // Colisao em id gerado (mesmo concorrente) tenta novo sorteio em vez de 500.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const roomId = generateRoomId();
    try {
      const room = await prisma.room.create({
        data: {
          id: roomId,
          title,
          passwordHash,
          isLocked: hasPassword,
        },
      });
      return NextResponse.json({
        success: true,
        room: {
          id: room.id,
          title: room.title,
          isLocked: room.isLocked,
          createdAt: room.createdAt,
        },
      });
    } catch (err) {
      if (isUniqueConstraintError(err) && attempt < 4) continue;
      throw err;
    }
  }

  throw new HttpError(500, "Não foi possível gerar um ID único para a sala.");
}

export const POST = withErrorHandling(handleCreate);
