import { ClipWorkspaceClient } from "@/components/workspace/clip-workspace-client";

interface WorkspacePageProps {
  params: Promise<{ id: string }>;
}

export default async function ProjectWorkspacePage({
  params,
}: WorkspacePageProps) {
  const { id } = await params;
  return <ClipWorkspaceClient projectId={id} />;
}
