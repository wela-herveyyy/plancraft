import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth";
import { parseChatRequestBody, startChatJob } from "@/lib/chat-jobs";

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

  const job = startChatJob(parsed.data);
  return NextResponse.json({ job }, { status: 202 });
}
