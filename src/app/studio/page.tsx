import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { CadStudio } from "@/components/CadStudio";
import { getServerSession } from "@/lib/auth";

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ prompt?: string }>;
}) {
  const params = await searchParams;
  const session = await getServerSession(await headers());

  if (!session) {
    const nextQs = new URLSearchParams();
    if (params.prompt) nextQs.set("prompt", params.prompt);
    const target = nextQs.toString() ? `/studio?${nextQs.toString()}` : "/studio";
    redirect(`/unlock?next=${encodeURIComponent(target)}`);
  }

  return <CadStudio initialPrompt={params.prompt} />;
}
