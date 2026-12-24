import { NextRequest, NextResponse } from "next/server";
import { readLocalUpload } from "@/lib/storage";
import { getCurrentUser } from "@/lib/session";

export const runtime = "nodejs";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ key: string[] }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { key } = await context.params;
  if (!key || key.length === 0) {
    return NextResponse.json({ error: "Missing file key" }, { status: 400 });
  }

  const file = await readLocalUpload(key);
  if (!file) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(file.buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=300",
    },
  });
}
