import { HomeView } from "@/components/HomeView";
import { getViewer } from "@/server/viewer";

export default async function AllHome({ searchParams }: PageProps<"/">) {
  const viewer = await getViewer();
  return <HomeView viewer={viewer} category={null} searchParams={await searchParams} />;
}
