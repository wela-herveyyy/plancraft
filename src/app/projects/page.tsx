import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ProjectsExplorer } from "@/components/ProjectsExplorer";
import { getServerSession } from "@/lib/auth";

export default async function ProjectsPage() {
  const session = await getServerSession(await headers());

  if (!session) {
    redirect("/unlock?next=%2Fprojects");
  }

  return <ProjectsExplorer />;
}
