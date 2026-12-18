import { redirect } from "next/navigation";
import { getViewer } from "@/server/viewer";

export default async function MePage({ searchParams }: PageProps<"/me">) {
  const viewer = await getViewer();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") query.set(key, value);
  }
  const suffix = query.size ? `?${query}` : "";
  redirect(`/people/${viewer.user.id}${suffix}`);
}
