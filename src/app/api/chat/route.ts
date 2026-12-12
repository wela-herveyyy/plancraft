import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth";
import { parseChatRequestBody, runFloorplanGeneration } from "@/lib/chat-jobs";

export async function POST(req: Request) {
  const session = await getServerSession(req.headers);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please unlock with your passkey." },
      { status: 401 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsed = parseChatRequestBody(rawBody);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const result = await runFloorplanGeneration(parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "OpenAI request failed";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
