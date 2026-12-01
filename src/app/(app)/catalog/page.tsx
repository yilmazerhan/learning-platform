import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page-header";
import { CatalogView } from "./catalog-view";

export const metadata: Metadata = { title: "Katalog" };

export default function CatalogPage() {
  return (
    <div>
      <PageHeader title="Katalog" breadcrumbs={[{ label: "Katalog" }]} />
      <CatalogView />
    </div>
  );
}
