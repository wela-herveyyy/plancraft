import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { PasskeyGate } from "@/components/PasskeyGate";
import { getServerSession } from "@/lib/auth";

function sanitizeNext(raw: string | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/studio";
  return raw;
}

export default async function UnlockPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  const nextPath = sanitizeNext(params.next);
  const session = await getServerSession(await headers());
  if (session) {
    redirect(nextPath);
  }
  return <PasskeyGate nextPath={nextPath} />;
}
