import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { FloorplanStudio } from "@/components/FloorplanStudio";
import { getServerSession } from "@/lib/auth";

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ preset?: string; prompt?: string }>;
}) {
  const params = await searchParams;
  const session = await getServerSession(await headers());

  if (!session) {
    const nextQs = new URLSearchParams();
    if (params.preset) nextQs.set("preset", params.preset);
    if (params.prompt) nextQs.set("prompt", params.prompt);
    const target = nextQs.toString() ? `/studio?${nextQs.toString()}` : "/studio";
    redirect(`/unlock?next=${encodeURIComponent(target)}`);
  }

  return (
    <FloorplanStudio
      initialPreset={params.preset}
      initialPrompt={params.prompt}
    />
  );
}
