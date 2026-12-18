import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HomeView } from "@/components/HomeView";
import { getCategoryBySlug } from "@/lib/categories";
import { getViewer } from "@/server/viewer";

export async function generateMetadata({ params }: PageProps<"/[category]">): Promise<Metadata> {
  const category = getCategoryBySlug((await params).category);
  return { title: category?.label };
}

export default async function CategoryHome({ params, searchParams }: PageProps<"/[category]">) {
  const category = getCategoryBySlug((await params).category);
  if (!category) notFound();
  const viewer = await getViewer();
  return <HomeView viewer={viewer} category={category} searchParams={await searchParams} />;
}
