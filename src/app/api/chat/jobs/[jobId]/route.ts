import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth";
import { cancelChatJob, getChatJob } from "@/lib/chat-jobs";

export async function GET(
  req: Request,
  context: { params: Promise<{ jobId: string }> }
) {
  const session = await getServerSession(req.headers);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please unlock with your passkey." },
      { status: 401 }
    );
  }

  const { jobId } = await context.params;
  const job = getChatJob(jobId);
  if (!job) {
    return NextResponse.json(
      { error: "Generation job not found or expired." },
      { status: 404 }
    );
  }

  return NextResponse.json({ job });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ jobId: string }> }
) {
  const session = await getServerSession(req.headers);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please unlock with your passkey." },
      { status: 401 }
    );
  }

  const { jobId } = await context.params;
  const job = cancelChatJob(jobId);
  if (!job) {
    return NextResponse.json(
      { error: "Generation job not found or expired." },
      { status: 404 }
    );
  }

  return NextResponse.json({ job });
}
