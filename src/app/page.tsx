import { WorkspaceClient } from "@/components/WorkspaceClient";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return <WorkspaceClient initialRunId={null} />;
}
