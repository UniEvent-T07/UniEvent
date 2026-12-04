import { Workspace } from "../../_unievent/workspace";

export default async function WorkspacePage({ params, searchParams }: {
  params: Promise<{ section?: string[] }>;
  searchParams: Promise<{ club?: string | string[] }>;
}) {
  const [{ section }, { club }] = await Promise.all([params, searchParams]);
  return <Workspace path={section ?? []} club={typeof club === "string" ? club : undefined} />;
}
