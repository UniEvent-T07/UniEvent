import PublicCatalogue from "@/components/public-catalogue";
import { Catalogue } from "./_unievent/public";
import { PublicEventSource } from "./_unievent/shell";

export default function Home() {
  return (
    <PublicEventSource sample={<Catalogue />}>
      <PublicCatalogue />
    </PublicEventSource>
  );
}
